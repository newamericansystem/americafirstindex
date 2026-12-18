import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import ICAL from 'ical.js';
import { auditLog, electionDeadlines, elections } from '@afi/db';
import { buildApp } from '../src/app.ts';
import { icsFold } from '../src/services/elections.ts';
import { adminJwks, adminTestConfig, adminToken, bearer } from './helpers.ts';

let app: FastifyInstance;
let editor: Record<string, string>;

beforeAll(async () => {
  app = await buildApp({ config: adminTestConfig(), logger: false, congressClient: null, openStatesClient: null, adminJwks });
  editor = bearer(await adminToken());
});
afterAll(() => app.close());

beforeEach(async () => {
  await app.db.execute(sql`TRUNCATE elections, audit_log CASCADE`);
});

const admin = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url: `/v1/admin${url}`, headers: editor, payload });

const draft = {
  state: 'tx',
  name: 'TEST Primary, "March"',
  kind: 'primary',
  electionDate: '2099-03-03',
  deadlines: [
    { kind: 'registration', date: '2099-02-02', timeNote: 'Postmarked by; see rules' },
    { kind: 'early_voting_start', date: '2099-02-17' },
  ],
};

describe('admin elections', () => {
  it('requires Editor', async () => {
    const mailer = bearer(await adminToken({ roles: ['Mailer'] }));
    expect((await app.inject({ url: '/v1/admin/elections', headers: mailer })).statusCode).toBe(403);
  });

  it('creates a draft, refuses to publish without a source, auto-adds Election Day, and audits', async () => {
    const created = await admin('POST', '/elections', draft);
    expect(created.statusCode).toBe(201);
    const e = created.json();
    expect(e).toMatchObject({ state: 'TX', cycle: 2099, status: 'draft', scope: 'statewide' });
    expect(e.deadlines.map((d: { kind: string }) => d.kind)).toEqual(['registration', 'early_voting_start']);

    expect((await admin('POST', `/elections/${e.id}/publish`)).statusCode).toBe(400);
    const patched = await admin('PATCH', `/elections/${e.id}`, { sourceUrl: 'https://www.sos.state.tx.us/', updatedAt: e.updatedAt });
    expect(patched.statusCode).toBe(200);
    // A stale updatedAt is a conflict.
    expect((await admin('PATCH', `/elections/${e.id}`, { name: 'x', updatedAt: e.updatedAt })).statusCode).toBe(409);

    const published = (await admin('POST', `/elections/${e.id}/publish`)).json();
    expect(published.status).toBe('published');
    expect(published.deadlines.at(-1)).toMatchObject({ kind: 'election_day', date: '2099-03-03' });

    // Replacing deadlines on a published election keeps Election Day.
    const replaced = (await admin('PATCH', `/elections/${e.id}`, { deadlines: [{ kind: 'registration', date: '2099-02-03' }], updatedAt: published.updatedAt })).json();
    expect(replaced.deadlines.map((d: { kind: string }) => d.kind)).toEqual(['registration', 'election_day']);

    const actions = (await app.db.select({ action: auditLog.action }).from(auditLog)).map((r) => r.action);
    expect(actions).toEqual(expect.arrayContaining(['election.create', 'election.update', 'election.publish']));
  });

  it('keeps Election Day on the election date', async () => {
    const e = (await admin('POST', '/elections', { ...draft, sourceUrl: 'https://www.sos.state.tx.us/' })).json();
    let cur = (await admin('POST', `/elections/${e.id}/publish`)).json();
    // Moving the election moves its Election Day deadline.
    cur = (await admin('PATCH', `/elections/${e.id}`, { electionDate: '2099-03-10', updatedAt: cur.updatedAt })).json();
    expect(cur.deadlines.find((d: { kind: string }) => d.kind === 'election_day')).toMatchObject({ date: '2099-03-10' });
    // An Election Day deadline on another date is refused.
    const bad = await admin('PATCH', `/elections/${e.id}`, {
      deadlines: [{ kind: 'election_day', date: '2099-03-11' }],
      updatedAt: cur.updatedAt,
    });
    expect(bad.statusCode).toBe(400);
    // A draft created with a mismatched Election Day cannot be published.
    const off = (await admin('POST', '/elections', {
      ...draft,
      sourceUrl: 'https://www.sos.state.tx.us/',
      deadlines: [{ kind: 'election_day', date: '2099-03-04' }],
    })).json();
    expect((await admin('POST', `/elections/${off.id}/publish`)).statusCode).toBe(400);
  });

  it('validates input: real dates, unique deadline kinds, districts need keys', async () => {
    expect((await admin('POST', '/elections', { ...draft, electionDate: '2099-02-30' })).statusCode).toBe(400);
    expect((await admin('POST', '/elections', { ...draft, deadlines: [draft.deadlines[0], draft.deadlines[0]] })).statusCode).toBe(400);
    expect((await admin('POST', '/elections', { ...draft, scope: 'districts' })).statusCode).toBe(400);
    expect((await admin('POST', '/elections', { ...draft, scope: 'districts', boundaryKeys: ['tx-l-49'] })).json().boundaryKeys).toEqual(['TX-L-49']);
  });

  it('bulk-creates one draft per state and reports coverage', async () => {
    const res = await admin('POST', '/elections/bulk-create', { name: 'General Election', kind: 'general', electionDate: '2099-11-03', states: ['TX', 'WY', 'TX'] });
    expect(res.statusCode).toBe(201);
    expect(res.json().created).toBe(2);
    const coverage = (await admin('GET', '/elections/coverage?days=730')).json();
    expect(coverage.missing).toContain('TX'); // drafts don't count
    expect((await admin('GET', '/elections?state=WY')).json().items).toHaveLength(1);
  });

  it('previews and imports a CSV, grouping rows by election', async () => {
    const csv = [
      'state,election_name,kind,election_date,cycle,deadline_kind,deadline_date,time_note,info_url,source_url',
      'TX,TEST Runoff,primary_runoff,2099-05-26,,registration,2099-04-27,,https://www.votetexas.gov/,https://example.org/tx',
      'TX,TEST Runoff,primary_runoff,2099-05-26,,early_voting_start,2099-05-18,"Mon, 7 a.m.",https://www.votetexas.gov/,https://example.org/tx',
      'WY,TEST Primary,primary,2099-08-18,,,,,,https://example.org/wy',
      'WY,Bad,primary,2099-08-18,,registration,2099-13-01,,,https://example.org/wy',
    ].join('\n');
    const preview = (await admin('POST', '/elections/import', { csv })).json();
    expect(preview.elections).toHaveLength(3);
    expect(preview.elections[0].deadlines).toHaveLength(2);
    expect(preview.errors).toEqual([{ line: 5, message: expect.stringContaining('date') }]);
    expect((await admin('POST', '/elections/import', { csv, commit: true })).statusCode).toBe(400);
    const ok = await admin('POST', '/elections/import', { csv: csv.split('\n').slice(0, 4).join('\n'), commit: true });
    expect(ok.statusCode).toBe(201);
    expect(ok.json().created).toBe(2);
  });
});

describe('public elections', () => {
  async function seedPublished() {
    const [e] = await app.db
      .insert(elections)
      .values({ state: 'TX', name: draft.name, kind: 'primary', electionDate: '2099-03-03', cycle: 2099, status: 'published', sourceUrl: 'https://example.org', description: 'x'.repeat(200) })
      .returning();
    await app.db.insert(electionDeadlines).values([
      { electionId: e!.id, kind: 'election_day', date: '2099-03-03' },
      { electionId: e!.id, kind: 'registration', date: '2099-02-02', timeNote: 'Postmarked by; see rules, really' },
    ]);
    await app.db.insert(elections).values({ state: 'TX', name: 'Draft', kind: 'primary', electionDate: '2099-03-03', cycle: 2099 });
    return e!;
  }

  it('lists published upcoming elections without staff fields', async () => {
    await seedPublished();
    const res = await app.inject('/v1/elections?state=tx');
    expect(res.headers['cache-control']).toBe('public, max-age=600');
    const [e, ...rest] = res.json().items;
    expect(rest).toHaveLength(0);
    expect(e.deadlines.map((d: { kind: string }) => d.kind)).toEqual(['registration', 'election_day']);
    expect(e.sourceUrl).toBeUndefined();
    expect(e.voterInfoUrl).toBe('https://vote.gov/');
    expect((await app.inject('/v1/elections?state=TX&from=2100-01-01')).json().items).toEqual([]);
    expect((await app.inject('/v1/elections?state=ZZ')).statusCode).toBe(400);
  });

  it('serves a valid iCalendar file with one all-day event per deadline', async () => {
    const e = await seedPublished();
    const res = await app.inject(`/v1/elections/${e.id}.ics`);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain('text/calendar');
    expect(res.body.split('\r\n').every((l) => Buffer.byteLength(l) <= 75)).toBe(true);
    const cal = new ICAL.Component(ICAL.parse(res.body));
    const events = cal.getAllSubcomponents('vevent').map((v) => new ICAL.Event(v));
    expect(events).toHaveLength(2);
    expect(events[0]!.summary).toBe('Voter registration deadline (TEST Primary, "March")');
    expect(events[0]!.description).toContain('Postmarked by; see rules, really');
    expect(events[0]!.startDate.isDate).toBe(true);
    expect(events[0]!.startDate.toString()).toBe('2099-02-02');
    expect(events[0]!.endDate.toString()).toBe('2099-02-03');
    expect((await app.inject('/v1/elections/00000000-0000-0000-0000-000000000000.ics')).statusCode).toBe(404);
  });

  it('folds long lines without splitting multi-byte characters', () => {
    const folded = icsFold(`SUMMARY:${'é'.repeat(80)}`);
    for (const line of folded.split('\r\n')) expect(Buffer.byteLength(line)).toBeLessThanOrEqual(75);
    expect(folded.replace(/\r\n /g, '')).toBe(`SUMMARY:${'é'.repeat(80)}`);
  });
});

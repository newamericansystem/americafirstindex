import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq, sql } from 'drizzle-orm';
import { auditLog, ldaContributions, ldaRegistrants, members } from '@afi/db';
import { buildApp } from '../src/app.ts';
import { adminJwks, adminTestConfig, adminToken, bearer } from './helpers.ts';

let app: FastifyInstance;
let editor: Record<string, string>;

beforeAll(async () => {
  app = await buildApp({ config: adminTestConfig(), logger: false, congressClient: null, adminJwks });
  editor = bearer(await adminToken());
});
afterAll(() => app.close());

let ids: Record<string, string>;
beforeEach(async () => {
  await app.db.execute(sql`TRUNCATE members, lda_contributions, lda_registrants, audit_log CASCADE`);
  await app.db.insert(members).values([
    { bioguideId: 'D000001', fullName: 'Jane Doe', state: 'TX', chamber: 'house', district: 1, distKey: 'TX-1' },
    { bioguideId: 'R000001', fullName: 'Robert Roe', state: 'WY', chamber: 'senate' },
  ]);
  await app.db.insert(ldaRegistrants).values({ id: 1, name: 'ACME STRATEGIES' });
  const base = { itemIndex: 0, registrantId: 1, contributorName: 'SELF', amount: '100.00', filingUrl: 'https://lda.gov/x' };
  const rows = await app.db
    .insert(ldaContributions)
    .values([
      { ...base, filingUuid: 's1', honoreeName: 'Robert Roe', bioguideId: 'R000001', matchMethod: 'honoree_exact', matchStatus: 'suggested', date: '2026-03-01' },
      { ...base, filingUuid: 's2', honoreeName: 'Jane Doe', bioguideId: 'D000001', matchMethod: 'honoree_exact', matchStatus: 'suggested', date: '2026-02-01' },
      { ...base, filingUuid: 'u1', payeeName: 'Victory Fund', honoreeName: 'Doe', date: '2026-01-01' },
      { ...base, filingUuid: 'old', honoreeName: 'Jane Doe', bioguideId: 'D000001', matchMethod: 'honoree_exact', matchStatus: 'suggested', superseded: true },
    ])
    .returning({ id: ldaContributions.id, filingUuid: ldaContributions.filingUuid });
  ids = Object.fromEntries(rows.map((r) => [r.filingUuid, r.id]));
});

const list = (q: string) => app.inject({ url: `/v1/admin/lda/matches${q}`, headers: editor }).then((r) => r.json());
const act = (id: string, payload: object) => app.inject({ method: 'POST', url: `/v1/admin/lda/matches/${id}`, headers: editor, payload });

describe('LDA match review', () => {
  it('lists the queue by status, newest first, without superseded reports', async () => {
    const suggested = await list('');
    expect(suggested.total).toBe(2);
    expect(suggested.items.map((i: { filingUuid: string }) => i.filingUuid)).toEqual(['s1', 's2']);
    expect(suggested.items[0]).toMatchObject({ registrantName: 'ACME STRATEGIES', member: { bioguideId: 'R000001', name: 'Robert Roe' } });
    const page = await list('?limit=1');
    expect((await list(`?limit=1&cursor=${page.nextCursor}`)).items[0].filingUuid).toBe('s2');
    expect((await list('?status=unmatched&q=victory')).items).toHaveLength(1);
    expect((await app.inject({ url: '/v1/admin/lda/matches', headers: bearer(await adminToken({ roles: ['Mailer'] })) })).statusCode).toBe(403);
  });

  it('approves, rejects, assigns and resets with an audit trail and a stale-status guard', async () => {
    expect((await act(ids.s1!, { action: 'approve', expectedStatus: 'suggested' })).json()).toMatchObject({
      matchStatus: 'approved',
      matchMethod: 'honoree_exact',
      reviewedBy: 'editor@example.org',
    });
    expect((await act(ids.s1!, { action: 'reject', expectedStatus: 'suggested' })).statusCode).toBe(409);
    expect((await act(ids.s2!, { action: 'reject', expectedStatus: 'suggested' })).json()).toMatchObject({ matchStatus: 'rejected', matchMethod: 'staff' });

    expect((await act(ids.u1!, { action: 'approve', expectedStatus: 'unmatched' })).statusCode).toBe(400);
    expect((await act(ids.u1!, { action: 'assign', bioguideId: 'Q000001', expectedStatus: 'unmatched' })).statusCode).toBe(400);
    expect((await act(ids.u1!, { action: 'assign', bioguideId: 'd000001', expectedStatus: 'unmatched' })).json()).toMatchObject({
      bioguideId: 'D000001',
      matchStatus: 'approved',
      matchMethod: 'staff',
    });
    expect((await act(ids.u1!, { action: 'reset', expectedStatus: 'approved' })).json()).toMatchObject({ bioguideId: null, matchStatus: 'unmatched', matchMethod: null });

    const audit = await app.db.select().from(auditLog).where(eq(auditLog.entityId, ids.u1!));
    expect(audit.map((a) => a.action).sort()).toEqual(['lda_match.assign', 'lda_match.reset']);

    // Approved matches appear publicly; rejected ones never do.
    const pub = (await app.inject({ url: '/v1/members/R000001/lobbying?years=4' })).json();
    expect(pub.totals.amount).toBe(100);
    expect((await app.inject({ url: '/v1/members/D000001/lobbying?years=4' })).json().totals.amount).toBe(0);
  });
});

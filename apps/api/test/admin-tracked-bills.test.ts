import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { auditLog, bills } from '@afi/db';
import type { CongressSource } from '@afi/congress';
import { buildApp } from '../src/app.ts';
import { normalizeStateIdentifier } from '../src/routes/admin/tracked-bills.ts';
import { adminJwks, adminTestConfig, adminToken, bearer } from './helpers.ts';

let app: FastifyInstance;
let editor: Record<string, string>;

const congress = {
  listCurrentMembers: vi.fn(),
  getMember: vi.fn(),
  getSponsoredLegislation: vi.fn(),
  getCosponsoredLegislation: vi.fn(),
  getBill: vi.fn(async (c: number, type: string, number: string) =>
    number === '4321'
      ? { congress: c, type: type.toUpperCase(), number, title: 'Fetched Act', latestAction: { actionDate: '2026-11-01', text: 'Introduced' }, sponsors: [] }
      : null,
  ),
} satisfies Record<keyof CongressSource, unknown>;

beforeAll(async () => {
  app = await buildApp({ config: adminTestConfig(), logger: false, congressClient: congress as unknown as CongressSource, openStatesClient: null, adminJwks });
  editor = bearer(await adminToken());
});
afterAll(() => app.close());

beforeEach(async () => {
  await app.db.execute(sql`TRUNCATE bills, audit_log CASCADE`);
  await app.db.insert(bills).values([
    { id: 'us-119-hr-1', jurisdiction: 'us', session: '119', identifier: 'H.R. 1', title: 'One Big Act', source: 'congress', syncedAt: new Date() },
    { id: 'tx-89R-HB 5', jurisdiction: 'tx', session: '89R', identifier: 'HB 5', title: 'Texas budget', source: 'openstates', syncedAt: new Date() },
  ]);
});

const req = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object) =>
  app.inject({ method, url: `/v1/admin${url}`, headers: editor, payload });

describe('tracked bills admin', () => {
  it('requires the Editor role', async () => {
    const mailer = bearer(await adminToken({ roles: ['Mailer'] }));
    expect((await app.inject({ url: '/v1/admin/tracked-bills', headers: mailer })).statusCode).toBe(403);
    expect((await app.inject({ url: '/v1/admin/bills/search?q=1&jurisdiction=us' })).statusCode).toBe(401);
  });

  it('searches stored bills and fetches a missing federal bill', async () => {
    const found = (await req('GET', '/bills/search?q=H.R.%201&jurisdiction=us')).json();
    expect(found).toMatchObject({ fetched: false, items: [{ id: 'us-119-hr-1', trackedId: null }] });
    expect((await req('GET', '/bills/search?q=budget&jurisdiction=TX')).json().items.map((b: { id: string }) => b.id)).toEqual(['tx-89R-HB 5']);

    const fetched = (await req('GET', '/bills/search?q=HR%204321&jurisdiction=us&session=119')).json();
    expect(fetched).toMatchObject({ fetched: true, items: [{ id: 'us-119-hr-4321', identifier: 'H.R. 4321', title: 'Fetched Act' }] });
    expect(congress.getBill).toHaveBeenCalledWith(119, 'HR', '4321', expect.anything());

    expect((await req('GET', '/bills/search?q=HR%209999&jurisdiction=us')).json()).toEqual({ items: [], fetched: false });
  });

  it('creates drafts, edits with optimistic concurrency, requires a summary to publish, and audits', async () => {
    expect((await req('POST', '/tracked-bills', { billId: 'us-119-hr-404' })).statusCode).toBe(400); // not stored
    const created = await req('POST', '/tracked-bills', { billId: 'us-119-hr-1', issueTags: ['economy'] });
    expect(created.statusCode).toBe(201);
    const t = created.json();
    expect(t).toMatchObject({ status: 'draft', summary: '', position: null, issueTags: ['economy'], bill: { identifier: 'H.R. 1' } });
    expect((await req('POST', '/tracked-bills', { billId: 'us-119-hr-1' })).statusCode).toBe(409);

    const publishEmpty = await req('POST', `/tracked-bills/${t.id}/publish`);
    expect(publishEmpty.statusCode).toBe(400);
    expect(publishEmpty.json().error.message).toBe('Write a summary before publishing');

    const patched = await req('PATCH', `/tracked-bills/${t.id}`, { summary: 'Cuts taxes for families.', position: 'support', updatedAt: t.updatedAt });
    expect(patched.statusCode).toBe(200);
    const stale = await req('PATCH', `/tracked-bills/${t.id}`, { summary: 'Overwrite', updatedAt: t.updatedAt });
    expect(stale.statusCode).toBe(409);

    const published = await req('POST', `/tracked-bills/${t.id}/publish`);
    expect(published.json()).toMatchObject({ status: 'published', summary: 'Cuts taxes for families.' });
    const blank = await req('PATCH', `/tracked-bills/${t.id}`, { summary: '  ', updatedAt: published.json().updatedAt });
    expect(blank.statusCode).toBe(400);

    const pub = (await app.inject({ url: '/v1/legislation?state=TX' })).json();
    expect(pub.tracked.federal).toHaveLength(1);

    await req('POST', `/tracked-bills/${t.id}/archive`);
    expect((await app.inject({ url: '/v1/legislation?state=WY' })).json().tracked.federal).toHaveLength(0);

    const list = (await req('GET', '/tracked-bills?status=archived')).json();
    expect(list.items.map((i: { bill: { id: string } }) => i.bill.id)).toEqual(['us-119-hr-1']);
    const actions = (await app.db.select({ action: auditLog.action }).from(auditLog)).map((a) => a.action).sort();
    expect(actions).toEqual(['tracked_bill.archive', 'tracked_bill.create', 'tracked_bill.publish', 'tracked_bill.update']);
  });

  it('normalizes state identifiers', () => {
    expect(normalizeStateIdentifier('hb5')).toBe('HB 5');
    expect(normalizeStateIdentifier('H.B. 12')).toBe('HB 12');
    expect(normalizeStateIdentifier('SJR 3')).toBe('SJR 3');
    expect(normalizeStateIdentifier('budget')).toBeNull();
  });
});


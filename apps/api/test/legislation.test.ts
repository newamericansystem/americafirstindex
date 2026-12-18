import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { billSponsors, bills, trackedBills } from '@afi/db';
import { testApp } from './helpers.ts';

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});
afterAll(() => app.close());

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000).toISOString().slice(0, 10);
const LEG = 'ocd-person/11111111-1111-1111-1111-111111111111';
const LEG2 = 'ocd-person/22222222-2222-2222-2222-222222222222';

function bill(id: string, jurisdiction: string, actionDaysAgo: number | null) {
  return {
    id,
    jurisdiction,
    session: jurisdiction === 'us' ? '119' : '89R',
    identifier: id.split('-').slice(2).join(' ').toUpperCase(),
    title: `Bill ${id}`,
    latestActionText: 'Referred to committee',
    latestActionDate: actionDaysAgo == null ? null : daysAgo(actionDaysAgo),
    source: jurisdiction === 'us' ? 'congress' : 'openstates',
    syncedAt: new Date(),
  };
}

beforeEach(async () => {
  await app.db.execute(sql`TRUNCATE bills CASCADE`);
});

const get = (q: string) => app.inject({ url: `/v1/legislation${q}` });

describe('GET /v1/legislation', () => {
  it('returns published tracked bills for Congress and the state, in sort order', async () => {
    await app.db.insert(bills).values([bill('us-119-hr-1', 'us', 5), bill('us-119-s-2', 'us', 1), bill('tx-89R-HB 5', 'tx', 3), bill('ca-2025-AB 1', 'ca', 1)]);
    await app.db.insert(trackedBills).values([
      { billId: 'us-119-hr-1', summary: 'Secures the border.', position: 'support', status: 'published', sortOrder: 1, issueTags: ['immigration'] },
      { billId: 'us-119-s-2', summary: 'Draft only.', status: 'draft' },
      { billId: 'tx-89R-HB 5', summary: 'State budget.', position: 'watching', status: 'published' },
      { billId: 'ca-2025-AB 1', summary: 'Other state.', status: 'published' },
    ]);
    const res = await get('?state=tx');
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=600');
    const body = res.json();
    expect(body.tracked.federal).toEqual([
      expect.objectContaining({
        summary: 'Secures the border.',
        position: 'support',
        issueTags: ['immigration'],
        bill: expect.objectContaining({ id: 'us-119-hr-1', latestAction: { text: 'Referred to committee', date: daysAgo(5) } }),
      }),
    ]);
    expect(body.tracked.state.map((t: { bill: { id: string } }) => t.bill.id)).toEqual(['tx-89R-HB 5']);
    expect(body.sponsored).toEqual({ federal: [], state: [] });
  });

  it('lists recent sponsored bills per person, newest first, at most ten each', async () => {
    const rows = [
      ...Array.from({ length: 12 }, (_, i) => bill(`us-119-hr-${100 + i}`, 'us', i + 1)),
      bill('us-119-hr-1', 'us', 200), // too old
      bill('us-119-hr-2', 'us', null), // no action date
      bill('tx-89R-HB 1', 'tx', 10),
      bill('tx-89R-HB 2', 'tx', 2),
    ];
    await app.db.insert(bills).values(rows);
    await app.db.insert(billSponsors).values([
      ...Array.from({ length: 12 }, (_, i) => ({ billId: `us-119-hr-${100 + i}`, personKind: 'member', personId: 'A000001', role: 'sponsor' })),
      { billId: 'us-119-hr-100', personKind: 'member', personId: 'B000002', role: 'cosponsor' },
      { billId: 'us-119-hr-1', personKind: 'member', personId: 'A000001', role: 'sponsor' },
      { billId: 'us-119-hr-2', personKind: 'member', personId: 'A000001', role: 'sponsor' },
      { billId: 'tx-89R-HB 1', personKind: 'state_legislator', personId: LEG, role: 'sponsor' },
      { billId: 'tx-89R-HB 2', personKind: 'state_legislator', personId: LEG2, role: 'cosponsor' },
      { billId: 'us-119-hr-111', personKind: 'member', personId: 'Z000009', role: 'sponsor' }, // not asked for
    ]);
    const body = (await get(`?state=TX&members=A000001,B000002&legislators=${LEG},${LEG2}`)).json();
    const federal = body.sponsored.federal.map((s: { bill: { id: string } }) => s.bill.id);
    expect(federal).toEqual(Array.from({ length: 10 }, (_, i) => `us-119-hr-${100 + i}`));
    expect(body.sponsored.federal[0].sponsors).toEqual([
      { personKind: 'member', personId: 'A000001', role: 'sponsor' },
      { personKind: 'member', personId: 'B000002', role: 'cosponsor' },
    ]);
    expect(body.sponsored.state.map((s: { bill: { id: string } }) => s.bill.id)).toEqual(['tx-89R-HB 2', 'tx-89R-HB 1']);
  });

  it('validates its parameters', async () => {
    expect((await get('')).statusCode).toBe(400);
    expect((await get('?state=ZZ')).statusCode).toBe(400);
    expect((await get('?state=TX&members=nope')).statusCode).toBe(400);
    expect((await get('?state=TX&members=A000001,A000002,A000003,A000004,A000005')).statusCode).toBe(400);
    expect((await get('?state=TX&legislators=ocd-person/x')).statusCode).toBe(400);
  });
});

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { bills, ldaActivities, ldaClients, ldaContributions, ldaRegistrants, members } from '@afi/db';
import { testApp } from './helpers.ts';

let app: FastifyInstance;
beforeAll(async () => {
  app = await testApp();
});
afterAll(() => app.close());

const recent = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
const year = new Date().getUTCFullYear();

beforeEach(async () => {
  await app.db.execute(sql`TRUNCATE members, bills, lda_contributions, lda_activities, lda_registrants, lda_clients CASCADE`);
  await app.db.insert(members).values({ bioguideId: 'D000001', fullName: 'Jane Doe', state: 'TX', chamber: 'house', district: 1, distKey: 'TX-1' });
  await app.db.insert(ldaRegistrants).values([
    { id: 1, name: 'ACME STRATEGIES' },
    { id: 2, name: 'BIG FIRM LLP' },
  ]);
  await app.db.insert(ldaClients).values({ id: 9, name: 'WIDGET CORP' });
  await app.db.insert(bills).values({ id: 'us-119-hr-2', jurisdiction: 'us', session: '119', identifier: 'H.R. 2', title: 'Secure the Border Act', url: 'https://www.congress.gov/bill/119th-congress/house-bill/2', source: 'congress', syncedAt: new Date() });
  const c = (i: number, registrantId: number, amount: string, status: string, extra: object = {}) => ({
    filingUuid: `c${i}`,
    itemIndex: 0,
    registrantId,
    contributorName: 'SELF',
    payeeName: 'Jane Doe for Congress',
    honoreeName: 'Jane Doe',
    contributionType: 'feca',
    amount,
    date: recent(30 + i),
    filingUrl: `https://lda.gov/filings/public/contribution/c${i}/print/`,
    bioguideId: 'D000001',
    matchMethod: 'committee_exact',
    matchStatus: status,
    ...extra,
  });
  await app.db.insert(ldaContributions).values([
    c(1, 1, '1000.00', 'approved'),
    c(2, 1, '500.50', 'approved'),
    c(3, 2, '2500.00', 'approved'),
    c(4, 2, '9999.00', 'suggested', { matchMethod: 'honoree_exact' }),
    c(5, 2, '7777.00', 'rejected', { matchMethod: 'staff' }),
    c(6, 1, '3333.00', 'approved', { superseded: true }),
    c(7, 1, '4444.00', 'approved', { date: recent(1200) }),
  ]);
  const a = (i: number, registrantId: number, issueCode: string, description: string | null, billIds: string[] | null) => ({
    filingUuid: `f${i}`,
    itemIndex: 0,
    registrantId,
    clientId: 9,
    year,
    period: 'first_quarter',
    issueCode,
    description,
    billIds,
    filingUrl: `https://lda.gov/filings/public/filing/f${i}/print/`,
  });
  await app.db.insert(ldaActivities).values([
    a(1, 1, 'IMM', 'H.R. 2, border security', ['us-119-hr-2']),
    a(2, 1, 'TAX', 'Tax extenders; S. 99', ['us-119-s-99']),
    a(3, 2, 'IMM', null, null),
  ]);
});

describe('GET /v1/members/:bioguideId/lobbying', () => {
  it('shows only approved, current matches grouped by registrant with lobbied-on issues', async () => {
    const res = await app.inject({ url: '/v1/members/D000001/lobbying' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=3600');
    const body = res.json();
    expect(body.totals).toEqual({ amount: 4000.5, filings: 3 });
    expect(body.byRegistrant.map((r: { registrant: { name: string }; amount: number }) => [r.registrant.name, r.amount])).toEqual([
      ['BIG FIRM LLP', 2500],
      ['ACME STRATEGIES', 1500.5],
    ]);
    const acme = body.byRegistrant[1];
    expect(acme.clients).toEqual(['WIDGET CORP']);
    expect(acme.contributions).toHaveLength(2);
    expect(acme.contributions[0]).toMatchObject({ amount: 1000, filingUrl: 'https://lda.gov/filings/public/contribution/c1/print/' });
    expect(acme.issues).toEqual([
      {
        code: 'IMM',
        label: 'Immigration',
        descriptions: ['H.R. 2, border security'],
        bills: [{ id: 'us-119-hr-2', identifier: 'H.R. 2', title: 'Secure the Border Act', url: 'https://www.congress.gov/bill/119th-congress/house-bill/2' }],
        filings: ['https://lda.gov/filings/public/filing/f1/print/'],
      },
      expect.objectContaining({
        code: 'TAX',
        bills: [{ id: 'us-119-s-99', identifier: 'S. 99', title: null, url: 'https://www.congress.gov/bill/119th-congress/senate-bill/99' }],
      }),
    ]);
    expect(body.sources).toHaveLength(3);
    expect(body.disclaimer).toContain('do not state whether an organization supports or opposes');
    const text = JSON.stringify(body);
    for (const hidden of ['9999', '7777', '3333', '4444']) expect(text).not.toContain(hidden);
  });

  it('returns empty totals for a member without matches and 404 for unknown members', async () => {
    await app.db.insert(members).values({ bioguideId: 'E000002', fullName: 'Ed Empty', state: 'WY', chamber: 'senate' });
    expect((await app.inject({ url: '/v1/members/E000002/lobbying' })).json()).toMatchObject({ totals: { amount: 0, filings: 0 }, byRegistrant: [] });
    expect((await app.inject({ url: '/v1/members/Q000001/lobbying' })).statusCode).toBe(404);
    expect((await app.inject({ url: '/v1/members/D000001/lobbying?years=9' })).statusCode).toBe(400);
  });
});

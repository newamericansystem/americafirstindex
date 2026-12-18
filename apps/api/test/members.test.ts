import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq, sql } from 'drizzle-orm';
import { members } from '@afi/db';
import type { CongressSource } from '@afi/congress';
import { testConfig } from './helpers.ts';
import { buildApp } from '../src/app.ts';

const bill = (number: string, introducedDate: string) => ({
  congress: 119,
  type: 'HR',
  number,
  title: `Bill ${number}`,
  introducedDate,
  latestAction: { actionDate: introducedDate, text: 'Introduced in House' },
  url: `https://api.congress.gov/v3/bill/119/hr/${number}?format=json`,
});

const formerMember = {
  member: {
    bioguideId: 'G000594',
    currentMember: false,
    directOrderName: 'Tony Gonzales',
    firstName: 'Tony',
    lastName: 'Gonzales',
    state: 'Texas',
    partyHistory: [{ partyName: 'Republican' }],
    depiction: { imageUrl: 'https://www.congress.gov/img/member/g000594_200.jpg' },
    terms: [{ chamber: 'House of Representatives', district: 23, startYear: 2025, endYear: 2026, stateCode: 'TX' }],
  },
};

const congress = {
  listCurrentMembers: vi.fn(),
  getMember: vi.fn(),
  getSponsoredLegislation: vi.fn(),
  getCosponsoredLegislation: vi.fn(async () => []),
  getBill: vi.fn(),
} satisfies Record<keyof CongressSource, unknown>;

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp({ config: testConfig(), logger: false, congressClient: congress as unknown as CongressSource });
  await app.db.execute(sql`TRUNCATE members CASCADE`);
  await app.db.insert(members).values([
    {
      bioguideId: 'L000595',
      fullName: 'Julia Letlow',
      lastName: 'Letlow',
      party: 'Republican',
      state: 'LA',
      district: 5,
      distKey: 'LA-5',
      chamber: 'house',
      imageUrl: 'https://www.congress.gov/img/member/l000595_200.jpg',
      congressGovUrl: 'https://www.congress.gov/member/julia-letlow/L000595',
      officialUrl: 'https://letlow.house.gov',
      phone: '(202) 225-8490',
    },
    { bioguideId: 'C000567', fullName: 'Bill Cassidy', lastName: 'Cassidy', state: 'LA', chamber: 'senate' },
    { bioguideId: 'K000393', fullName: 'John Kennedy', lastName: 'Kennedy', state: 'LA', chamber: 'senate' },
    { bioguideId: 'X000001', fullName: 'Former Member', state: 'LA', district: 2, distKey: 'LA-2', chamber: 'house', isCurrent: false },
  ]);
});
afterAll(() => app.close());
beforeEach(() => {
  vi.resetAllMocks();
});

describe('GET /v1/members/:bioguideId', () => {
  it('returns a stored member (case-insensitive ID) with a cache header', async () => {
    const res = await app.inject({ url: '/v1/members/l000595' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=300');
    expect(res.json()).toMatchObject({
      bioguideId: 'L000595',
      name: 'Julia Letlow',
      state: 'LA',
      district: 5,
      distKey: 'LA-5',
      party: 'Republican',
      chamber: 'house',
      isCurrent: true,
      url: 'https://www.congress.gov/member/julia-letlow/L000595',
      officialUrl: 'https://letlow.house.gov',
      phone: '(202) 225-8490',
    });
    expect(congress.getMember).not.toHaveBeenCalled();
  });

  it('returns former members', async () => {
    const res = await app.inject({ url: '/v1/members/X000001' });
    expect(res.json()).toMatchObject({ isCurrent: false });
  });

  it('rejects malformed IDs', async () => {
    const res = await app.inject({ url: '/v1/members/not-an-id' });
    expect(res.statusCode).toBe(400);
  });

  it('fetches and stores an unknown member as not current', async () => {
    congress.getMember.mockResolvedValueOnce(formerMember);
    const res = await app.inject({ url: '/v1/members/G000594' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ name: 'Tony Gonzales', distKey: 'TX-23', isCurrent: false });

    const again = await app.inject({ url: '/v1/members/G000594' });
    expect(again.statusCode).toBe(200);
    expect(congress.getMember).toHaveBeenCalledTimes(1);
    // A former member must not claim the seat.
    const seat = await app.inject({ url: '/v1/members/by-district/TX-23' });
    expect(seat.statusCode).toBe(404);
  });

  it('404s for IDs Congress.gov does not know, and remembers that', async () => {
    congress.getMember.mockResolvedValue(null);
    expect((await app.inject({ url: '/v1/members/Z999999' })).statusCode).toBe(404);
    expect((await app.inject({ url: '/v1/members/Z999999' })).statusCode).toBe(404);
    expect(congress.getMember).toHaveBeenCalledTimes(1);
  });

  it('503s when the upstream lookup fails', async () => {
    congress.getMember.mockRejectedValueOnce(new Error('timeout'));
    const res = await app.inject({ url: '/v1/members/Y000001' });
    expect(res.statusCode).toBe(503);
    expect(res.json().error.code).toBe('upstream_unavailable');
  });
});

describe('GET /v1/members/by-district/:distKey', () => {
  it.each(['LA-5', 'LA-05', 'la-5'])('finds the current member for %s', async (key) => {
    const res = await app.inject({ url: `/v1/members/by-district/${key}` });
    expect(res.statusCode).toBe(200);
    expect(res.json().bioguideId).toBe('L000595');
  });

  it('reports vacant seats', async () => {
    const res = await app.inject({ url: '/v1/members/by-district/LA-2' });
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('vacant');
  });

  it('rejects invalid keys', async () => {
    expect((await app.inject({ url: '/v1/members/by-district/ZZ-1' })).statusCode).toBe(400);
  });
});

describe('GET /v1/members', () => {
  it('filters current members by state and chamber', async () => {
    const res = await app.inject({ url: '/v1/members?state=la&chamber=senate' });
    expect(res.statusCode).toBe(200);
    expect(res.json().members.map((m: { bioguideId: string }) => m.bioguideId)).toEqual(['C000567', 'K000393']);

    const all = await app.inject({ url: '/v1/members?state=LA' });
    expect(all.json().members).toHaveLength(3);
  });

  it('requires a valid state', async () => {
    expect((await app.inject({ url: '/v1/members' })).statusCode).toBe(400);
    expect((await app.inject({ url: '/v1/members?state=LA&chamber=both' })).statusCode).toBe(400);
  });
});

describe('GET /v1/members/:bioguideId/legislation', () => {
  beforeEach(async () => {
    await app.db.execute(sql`TRUNCATE bills CASCADE`);
    await app.db.update(members).set({ billsSyncedAt: null }).where(eq(members.bioguideId, 'L000595'));
  });

  it('refreshes from Congress.gov when never synced, then serves from the database', async () => {
    congress.getSponsoredLegislation.mockResolvedValue([bill('1', '2026-01-02'), bill('2', '2026-03-04'), bill('3', '2025-05-06')]);
    const res = await app.inject({ url: '/v1/members/L000595/legislation?limit=2' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=900');
    expect(res.headers['x-afi-stale']).toBeUndefined();
    expect(res.json()).toEqual({
      bills: [
        {
          congress: 119,
          type: 'HR',
          number: '2',
          title: 'Bill 2',
          introducedDate: '2026-03-04',
          latestAction: { text: 'Introduced in House', date: '2026-03-04' },
          url: 'https://www.congress.gov/bill/119th-congress/house-bill/2',
        },
        expect.objectContaining({ number: '1' }),
      ],
    });

    const again = await app.inject({ url: '/v1/members/L000595/legislation' });
    expect(again.json().bills).toHaveLength(3);
    expect(congress.getSponsoredLegislation).toHaveBeenCalledTimes(1);
    expect(congress.getSponsoredLegislation).toHaveBeenCalledWith('L000595', expect.objectContaining({ limit: 20 }));
  });

  it('serves cached rows with x-afi-stale when the refresh fails', async () => {
    congress.getSponsoredLegislation.mockResolvedValueOnce([bill('9', '2026-01-01')]);
    await app.inject({ url: '/v1/members/L000595/legislation' });
    await app.db
      .update(members)
      .set({ billsSyncedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) })
      .where(eq(members.bioguideId, 'L000595'));

    congress.getSponsoredLegislation.mockRejectedValueOnce(new Error('Congress.gov returned 503'));
    const res = await app.inject({ url: '/v1/members/L000595/legislation' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-afi-stale']).toBe('1');
    expect(res.json().bills.map((b: { number: string }) => b.number)).toEqual(['9']);
  });

  it('shares one upstream fetch between concurrent requests', async () => {
    let release!: (v: unknown[]) => void;
    congress.getSponsoredLegislation.mockReturnValue(new Promise((r) => (release = r)));
    const pending = Promise.all([1, 2, 3].map(() => app.inject({ url: '/v1/members/L000595/legislation' })));
    await vi.waitFor(() => expect(congress.getSponsoredLegislation).toHaveBeenCalled());
    release([bill('5', '2026-02-02')]);
    const results = await pending;
    expect(results.map((r) => r.statusCode)).toEqual([200, 200, 200]);
    expect(congress.getSponsoredLegislation).toHaveBeenCalledTimes(1);
  });

  it('404s for unknown members and validates limit', async () => {
    expect((await app.inject({ url: '/v1/members/Q000001/legislation' })).statusCode).toBe(404);
    expect((await app.inject({ url: '/v1/members/L000595/legislation?limit=500' })).statusCode).toBe(400);
  });

  it('rate limits to 60 requests per minute per IP', async () => {
    const limited = await buildApp({ config: testConfig(), logger: false, congressClient: null });
    try {
      const codes: number[] = [];
      for (let i = 0; i < 61; i++) {
        codes.push((await limited.inject({ url: '/v1/members/L000595/legislation', remoteAddress: '10.9.9.9' })).statusCode);
      }
      expect(codes.slice(0, 60).every((c) => c === 200)).toBe(true);
      expect(codes[60]).toBe(429);
    } finally {
      await limited.close();
    }
  });
});

describe('config', () => {
  it('requires CONGRESS_API_KEY outside local development', () => {
    expect(() => testConfig({ APP_ENV: 'dev' })).toThrow(/CONGRESS_API_KEY/);
    expect(() => testConfig({ APP_ENV: 'dev', CONGRESS_API_KEY: 'k' })).not.toThrow();
  });
});

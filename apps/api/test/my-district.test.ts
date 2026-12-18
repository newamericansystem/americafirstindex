import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { elections, endorsements, localOfficials, members, ratingPeriods, ratings, stateLegislators, users } from '@afi/db';
import { buildApp } from '../src/app.ts';
import { createSession } from '../src/services/accounts.ts';
import { storageTestConfig } from './helpers.ts';
import { seed } from './fixtures/boundaries.ts';

let app: FastifyInstance;

const ANON = '/v1/my-district?state=TX&cd=TX-1&sldu=TX-U-1&sldl=TX-L-1&county=48001&vtd=TX-V-48001-1&zip=11111&precision=address';

const get = (url: string, cookie?: string) =>
  app.inject({ method: 'GET', url, headers: cookie ? { cookie: `afi_sid=${cookie}` } : {} });

async function publishPeriod(chamber: 'house' | 'senate', label: string, publishedAt: Date, rows: { distKey: string; bioguideId?: string; final: string }[]) {
  const [p] = await app.db.insert(ratingPeriods).values({ chamber, label, status: 'published', publishedAt }).returning();
  await app.db.insert(ratings).values(rows.map((r) => ({ periodId: p!.id, distKey: r.distKey, bioguideId: r.bioguideId ?? null, final: r.final })));
}

beforeAll(async () => {
  app = await buildApp({ config: storageTestConfig(), logger: false, congressClient: null });
});
afterAll(async () => {
  // Other files assert the exact public settings.
  await app.db.execute(sql`DELETE FROM site_settings WHERE key = 'boundaries.version'`);
  await app.close();
});

beforeEach(async () => {
  await app.db.execute(sql`TRUNCATE rating_periods, endorsements, state_legislators, local_officials, users, elections CASCADE`);
  await seed(app);
  await app.db.insert(members).values([
    { bioguideId: 'S000001', fullName: 'Sen Alpha', lastName: 'Alpha', state: 'TX', chamber: 'senate', party: 'Republican' },
    { bioguideId: 'S000002', fullName: 'Sen Beta', lastName: 'Beta', state: 'TX', chamber: 'senate', party: 'Republican' },
    { bioguideId: 'S000003', fullName: 'Sen Wyo', lastName: 'Wyo', state: 'WY', chamber: 'senate', party: 'Republican' },
  ]);
  await app.db.insert(stateLegislators).values([
    { id: 'ocd-person/u1', state: 'TX', chamber: 'upper', district: '1', boundaryKey: 'TX-U-1', name: 'Upper One', party: 'Republican', imageUrl: 'https://legis.example/u1.jpg' },
    {
      id: 'ocd-person/l1', state: 'TX', chamber: 'lower', district: '1', boundaryKey: 'TX-L-1', name: 'Lower One', party: 'Democratic',
      imageUrl: 'https://legis.example/l1.jpg', photoPath: 'legislators/abc.jpg', photoSource: 'https://legis.example/l1.jpg',
    },
    { id: 'ocd-person/old', state: 'TX', chamber: 'lower', district: '1', boundaryKey: 'TX-L-1', name: 'Gone Member', isCurrent: false },
  ]);
});

describe('GET /v1/my-district (anonymous)', () => {
  it('returns districts, members, legislators and local officials for valid keys', async () => {
    await publishPeriod('house', '2025 Year-End', new Date('2026-01-01'), [{ distKey: 'TX-1', bioguideId: 'T000001', final: '0.3' }]);
    await publishPeriod('house', '2026 Mid-Year', new Date('2026-07-01'), [{ distKey: 'TX-1', bioguideId: 'T000001', final: '0.85' }]);
    await app.db.insert(localOfficials).values([
      { state: 'TX', countyKey: '48001', officeTitle: 'Sheriff', name: 'County Sheriff', status: 'published' },
      { state: 'TX', countyKey: null, officeTitle: 'Governor', officeCategory: 'statewide', name: 'State Gov', status: 'published' },
      { state: 'TX', countyKey: '48003', officeTitle: 'Sheriff', name: 'Other County', status: 'published' },
      { state: 'TX', countyKey: '48001', officeTitle: 'Judge', name: 'Draft Judge', status: 'draft' },
    ]);

    const res = await get(ANON);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=600');
    const body = res.json();
    expect(body.location).toMatchObject({
      zip: '11111',
      state: 'TX',
      stateName: 'Texas',
      precision: 'address',
      districts: {
        cd: { key: 'TX-1', name: "Texas's 1st Congressional District", vintage: 'Fixture 2026' },
        sldu: { key: 'TX-U-1' },
        sldl: { key: 'TX-L-1' },
        county: { key: '48001', name: 'Anderson County' },
        vtd: { key: 'TX-V-48001-1', name: 'Precinct 1' },
      },
    });
    expect(body.federal.house.member).toMatchObject({ bioguideId: 'T000001', name: 'Tex One' });
    expect(body.federal.house.rating).toMatchObject({ final: 0.85, bucket: 'green', periodLabel: '2026 Mid-Year' });
    expect(body.federal.house.rating.history.map((h: { final: number }) => h.final)).toEqual([0.3, 0.85]);
    expect(body.federal.house.endorsement).toBeNull();
    expect(body.federal.senate.map((s: { member: { name: string } }) => s.member.name)).toEqual(['Sen Alpha', 'Sen Beta']);
    expect(body.federal.senate.every((s: { rating: unknown }) => s.rating === null)).toBe(true);
    expect(body.state.upper.legislator).toMatchObject({ name: 'Upper One', boundaryKey: 'TX-U-1' });
    expect(body.state.lower.legislators.map((l: { name: string }) => l.name)).toEqual(['Lower One']);
    expect(body.local.officials.map((o: { name: string }) => o.name)).toEqual(['County Sheriff', 'State Gov']);
    expect(body.elections).toEqual([]);
    expect(body.notices).toEqual([]);
  });

  it('lists upcoming published statewide elections and district elections covering these districts', async () => {
    const base = { state: 'TX', kind: 'special' as const, electionDate: '2099-05-01', cycle: 2099, status: 'published' as const, sourceUrl: 'https://example.org' };
    await app.db.insert(elections).values([
      { ...base, name: 'Statewide', kind: 'general' },
      { ...base, name: 'Here', scope: 'districts', boundaryKeys: ['TX-L-1'] },
      { ...base, name: 'Elsewhere', scope: 'districts', boundaryKeys: ['TX-L-2'] },
      { ...base, name: 'Draft', status: 'draft' },
      { ...base, name: 'Past', electionDate: '2001-01-01' },
    ]);
    const body = (await get(ANON)).json();
    expect(body.elections.map((e: { name: string }) => e.name).sort()).toEqual(['Here', 'Statewide']);
    expect(body.elections[0]).toMatchObject({ voterInfoUrl: 'https://vote.gov/', deadlines: [] });
    expect(body.elections[0].sourceUrl).toBeUndefined();
  });

  it('works with only a state and congressional district', async () => {
    const res = await get('/v1/my-district?state=wy&cd=WY-1');
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.location.districts).toMatchObject({ cd: { key: 'WY-1' }, sldu: null, vtd: null });
    expect(body.federal.house.member).toBeNull(); // no WY House member in the fixture
    expect(body.federal.senate).toHaveLength(1); // one senator plus a vacancy
    expect(body.state.upper).toEqual({ legislator: null, legislators: [] });
  });

  it('returns null legislators when no state legislator matches the district', async () => {
    await app.db.execute(sql`TRUNCATE state_legislators`);
    const body = (await get(ANON)).json();
    expect(body.state.upper.legislator).toBeNull();
    expect(body.state.lower.legislator).toBeNull();
  });

  it('rejects unknown keys, keys of the wrong type, and keys in another state', async () => {
    for (const url of [
      '/v1/my-district?state=TX&cd=TX-99',
      '/v1/my-district?state=TX&sldu=TX-L-1',
      '/v1/my-district?state=TX&cd=WY-1',
      '/v1/my-district?state=TX&county=48003&vtd=TX-V-48001-1',
    ]) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(400);
      expect(res.json().error.code, url).toBe('unknown_boundary');
    }
    expect((await get('/v1/my-district')).statusCode).toBe(400);
    expect((await get('/v1/my-district?state=ZZ')).statusCode).toBe(400);
  });

  it('includes published endorsements for the House seat and the state offices that match the districts', async () => {
    const base = { electionCycle: 2026, status: 'published' as const, party: 'Republican' };
    await app.db.insert(endorsements).values([
      { ...base, officeLevel: 'us_house', state: 'TX', district: '1', distKey: 'TX-1', candidateName: 'House Challenger' },
      { ...base, officeLevel: 'state_senate', state: 'TX', district: '1', candidateName: 'Senate Hopeful' },
      { ...base, officeLevel: 'state_house', state: 'TX', district: 'TX-L-2', candidateName: 'Other District' },
      { ...base, officeLevel: 'governor', state: 'TX', candidateName: 'Gov Hopeful' },
      { ...base, officeLevel: 'us_senate', state: 'TX', candidateName: 'Senate Challenger' },
      { ...base, officeLevel: 'us_house', state: 'TX', district: '2', distKey: 'TX-2', candidateName: 'Elsewhere' },
      { ...base, officeLevel: 'state_house', state: 'TX', district: '1', candidateName: 'Draft', status: 'draft' },
    ]);
    const body = (await get(ANON)).json();
    expect(body.federal.house.endorsement).toMatchObject({ name: 'House Challenger', bioguideId: 'T000001' });
    expect(body.federal.senateEndorsements.map((e: { name: string }) => e.name)).toEqual(['Senate Challenger']);
    const state = body.state.endorsements;
    expect(state.map((e: { name: string }) => e.name).sort()).toEqual(['Gov Hopeful', 'Senate Hopeful']);
    expect(state.find((e: { name: string }) => e.name === 'Senate Hopeful').incumbents[0].name).toBe('Upper One');
  });

  it('returns Senate ratings by bioguide id', async () => {
    await publishPeriod('senate', '2026 Senate', new Date('2026-07-01'), [{ distKey: 'TX-S-sen-alpha', bioguideId: 'S000001', final: '0.4' }]);
    const body = (await get('/v1/my-district?state=TX&cd=TX-1')).json();
    expect(body.federal.senate[0].rating).toMatchObject({ final: 0.4, bucket: 'red', periodLabel: '2026 Senate' });
    expect(body.federal.senate[1].rating).toBeNull();
  });
});

describe('GET /v1/state-legislators', () => {
  it('lists current legislators for a district key', async () => {
    const res = await get('/v1/state-legislators?district=TX-L-1');
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ district: 'TX-L-1', legislators: [{ name: 'Lower One', party: 'Democratic' }] });
    // Photos come from our thumbnail copy; the legislature's own URL is never sent to browsers.
    expect(res.json().legislators[0].imageUrl).toMatch(/\/media\/legislators\/abc\.jpg$/);
    const upper = (await get('/v1/state-legislators?district=TX-U-1')).json().legislators[0];
    expect(upper.imageUrl).toBeNull();
    expect((await get('/v1/state-legislators?district=TX-1')).statusCode).toBe(400);
  });
});

describe('GET /v1/my-district (signed in)', () => {
  it("uses the user's stored keys and ignores the query", async () => {
    const [user] = await app.db
      .insert(users)
      .values({
        email: 'voter@example.org',
        status: 'active',
        zip: '22222',
        state: 'TX',
        cdKey: 'TX-2',
        slduKey: 'TX-U-1',
        sldlKey: 'TX-L-2',
        countyKey: '48003',
        locationPrecision: 'zip',
      })
      .returning();
    const sid = await createSession(app.db, user!.id, 'test');
    const res = await get('/v1/my-district?state=WY&cd=WY-1', sid);
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('private, no-store');
    const body = res.json();
    expect(body.location).toMatchObject({ zip: '22222', state: 'TX', precision: 'zip', districts: { cd: { key: 'TX-2' }, vtd: null } });
    expect(body.federal.house.member.name).toBe('Tex Two');
    expect(body.state.lower.legislator).toBeNull();
    expect(body.location.needsReconfirm).toBe(false);
  });

  it('drops stored keys that no longer exist and asks the user to reconfirm, instead of a 400', async () => {
    const [user] = await app.db
      .insert(users)
      .values({ email: 'moved@example.org', status: 'active', zip: '22222', state: 'TX', cdKey: 'TX-2', sldlKey: 'TX-L-999', locationPrecision: 'address' })
      .returning();
    const sid = await createSession(app.db, user!.id, 'test');
    const res = await get('/v1/my-district', sid);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.location).toMatchObject({ needsReconfirm: true, districts: { cd: { key: 'TX-2' }, sldl: null } });
    expect(body.federal.house.member.name).toBe('Tex Two');
    expect(body.state.lower.legislator).toBeNull();
  });
});

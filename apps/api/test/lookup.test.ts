import { Writable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { members } from '@afi/db';
import { buildApp } from '../src/app.ts';
import { testConfig } from './helpers.ts';

/** Axis-aligned square as a MultiPolygon in EWKT. */
const box = (x0: number, y0: number, x1: number, y1: number) =>
  `SRID=4326;MULTIPOLYGON(((${x0} ${y0}, ${x1} ${y0}, ${x1} ${y1}, ${x0} ${y1}, ${x0} ${y0})))`;

// Synthetic fixture: "TX" is the square lon -100..-98, lat 30..32, split at lon -99 into two districts and two
// counties; "WY" is one at-large square. Zip 11111 lies inside TX-1; zip 22222 straddles lon -99 (60/40).
const BOUNDARIES: [type: string, state: string, key: string, code: string, name: string, county: string | null, wkt: string][] = [
  ['state', 'TX', 'TX', 'TX', 'Texas', null, box(-100, 30, -98, 32)],
  ['state', 'WY', 'WY', 'WY', 'Wyoming', null, box(-108, 42, -106, 44)],
  ['cd', 'TX', 'TX-1', '1', "Texas's 1st Congressional District", null, box(-100, 30, -99, 32)],
  ['cd', 'TX', 'TX-2', '2', "Texas's 2nd Congressional District", null, box(-99, 30, -98, 32)],
  ['cd', 'WY', 'WY-1', '1', "Wyoming's At-Large Congressional District", null, box(-108, 42, -106, 44)],
  ['sldu', 'TX', 'TX-U-1', '1', 'State Senate District 1', null, box(-100, 30, -98, 32)],
  ['sldu', 'WY', 'WY-U-1', '1', 'State Senate District 1', null, box(-108, 42, -106, 44)],
  ['sldl', 'TX', 'TX-L-1', '1', 'State House District 1', null, box(-100, 30, -99, 32)],
  ['sldl', 'TX', 'TX-L-2', '2', 'State House District 2', null, box(-99, 30, -98, 32)],
  ['sldl', 'WY', 'WY-L-1', '1', 'State House District 1', null, box(-108, 42, -106, 44)],
  ['county', 'TX', '48001', '48001', 'Anderson County', null, box(-100, 30, -99, 32)],
  ['county', 'TX', '48003', '48003', 'Andrews County', null, box(-99, 30, -98, 32)],
  ['county', 'WY', '56001', '56001', 'Albany County', null, box(-108, 42, -106, 44)],
  ['vtd', 'TX', 'TX-V-48001-1', '1', 'Precinct 1', '48001', box(-100, 30, -99.5, 32)],
  ['vtd', 'TX', 'TX-V-48001-2', '2', 'Precinct 2', '48001', box(-99.5, 30, -99, 32)],
  ['vtd', 'TX', 'TX-V-48003-1', '1', 'Precinct 1', '48003', box(-99, 30, -98, 32)],
  ['vtd', 'WY', 'WY-V-56001-1', '1', 'Precinct 1', '56001', box(-108, 42, -106, 44)],
];

const ZIPS: [zip: string, state: string, wkt: string, shares: [type: string, key: string, share: number][]][] = [
  ['11111', 'TX', box(-99.9, 30.1, -99.6, 30.4), [['state', 'TX', 1], ['cd', 'TX-1', 1], ['sldu', 'TX-U-1', 1], ['sldl', 'TX-L-1', 1], ['county', '48001', 1]]],
  [
    '22222',
    'TX',
    box(-99.6, 31, -98.6, 31.5),
    [
      ['state', 'TX', 1],
      ['cd', 'TX-1', 0.6],
      ['cd', 'TX-2', 0.4],
      ['sldu', 'TX-U-1', 1],
      ['sldl', 'TX-L-1', 0.6],
      ['sldl', 'TX-L-2', 0.4],
      ['county', '48001', 0.6],
      ['county', '48003', 0.4],
    ],
  ],
];

const INSIDE_11111 = { lon: -99.75, lat: 30.25 };
const ADDRESS = { line1: '1100 Congress Ave', city: 'Austin', state: 'TX', zip: '11111' };

async function seed(app: FastifyInstance, version = 'v1') {
  await app.db.execute(sql`TRUNCATE boundaries, zip_boundaries, zip_codes, members CASCADE`);
  for (const [type, state, key, code, name, county, wkt] of BOUNDARIES) {
    await app.db.execute(sql`
      INSERT INTO boundaries (type, state, key, code, name, county, source, vintage, geom)
      VALUES (${type}::boundary_type, ${state}, ${key}, ${code}, ${name}, ${county}, 'fixture', 'Fixture 2026', ST_GeomFromEWKT(${wkt}))`);
  }
  for (const [zip, state, wkt, shares] of ZIPS) {
    await app.db.execute(sql`
      INSERT INTO zip_codes (zip, state, centroid, geom)
      VALUES (${zip}, ${state}, ST_PointOnSurface(ST_GeomFromEWKT(${wkt})), ST_GeomFromEWKT(${wkt}))`);
    for (const [type, key, share] of shares) {
      await app.db.execute(sql`INSERT INTO zip_boundaries (zip, type, boundary_key, share) VALUES (${zip}, ${type}::boundary_type, ${key}, ${share})`);
    }
  }
  await app.db.insert(members).values([
    { bioguideId: 'T000001', fullName: 'Tex One', state: 'TX', district: 1, distKey: 'TX-1', chamber: 'house', party: 'Republican' },
    { bioguideId: 'T000002', fullName: 'Tex Two', state: 'TX', district: 2, distKey: 'TX-2', chamber: 'house', party: 'Democratic' },
  ]);
  await setVersion(app, version);
}

async function setVersion(app: FastifyInstance, version: string) {
  await app.db.execute(sql`
    INSERT INTO site_settings (key, value, is_public) VALUES ('boundaries.version', ${JSON.stringify(version)}::jsonb, true)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
}

type FetchCall = { url: string; init?: RequestInit };
type Responder = (url: string) => Response | Promise<Response>;

/** A fetch stub that routes Azure Maps and Census Geocoder calls to per-test responders. */
function geocoderStub() {
  const calls: FetchCall[] = [];
  const stub = {
    calls,
    azure: (() => new Response('{}', { status: 500 })) as Responder,
    census: (() => new Response('{}', { status: 500 })) as Responder,
    fetch: (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      if (url.startsWith('https://atlas.microsoft.com/')) return stub.azure(url);
      if (url.startsWith('https://geocoding.geo.census.gov/')) return stub.census(url);
      throw new Error(`unexpected fetch ${url}`);
    }) as typeof fetch,
  };
  return stub;
}

const azureMatch = (lon: number, lat: number, confidence = 'High') =>
  Response.json({
    features: [{ geometry: { coordinates: [lon, lat] }, properties: { confidence, type: 'Address', geocodePoints: [{ calculationMethod: 'Rooftop' }] } }],
  });
const censusMatch = (lon: number, lat: number) => Response.json({ result: { addressMatches: [{ coordinates: { x: lon, y: lat } }] } });
const censusNoMatch = () => Response.json({ result: { addressMatches: [] } });

let app: FastifyInstance;
let geo: ReturnType<typeof geocoderStub>;
const logLines: string[] = [];

beforeAll(async () => {
  geo = geocoderStub();
  const logStream = new Writable({
    write(chunk, _enc, cb) {
      logLines.push(String(chunk));
      cb();
    },
  });
  app = await buildApp({
    config: testConfig({ AZURE_MAPS_KEY: 'test-maps-key', LOCATION_TOKEN_SECRET: 'k'.repeat(40) }),
    congressClient: null,
    logStream,
    lookupFetch: geo.fetch,
  });
  await seed(app);
});
afterAll(async () => {
  // Other files assert the exact public settings.
  await app.db.execute(sql`DELETE FROM site_settings WHERE key = 'boundaries.version'`);
  await app.close();
});

describe('lookupByPoint', () => {
  it('returns each boundary for a point on its own surface', async () => {
    const { rows } = await app.db.execute<{ type: string; key: string; lon: number; lat: number }>(sql`
      SELECT type, key, ST_X(ST_PointOnSurface(geom))::float8 AS lon, ST_Y(ST_PointOnSurface(geom))::float8 AS lat FROM boundaries`);
    expect(rows).toHaveLength(BOUNDARIES.length);
    for (const r of rows) {
      const result = await app.lookup.lookupByPoint(r.lon, r.lat, 'device');
      expect(result?.districts[r.type as 'cd']?.key, `${r.type} ${r.key}`).toBe(r.key);
    }
  });

  it('returns all six levels, the containing zip, and the House member', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/lookup', payload: { point: INSIDE_11111 } });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    const body = res.json();
    expect(body.precision).toBe('device');
    expect(body.zip).toBe('11111');
    expect(body.state).toBe('TX');
    expect(Object.fromEntries(Object.entries(body.districts).map(([t, b]) => [t, (b as { key: string }).key]))).toEqual({
      state: 'TX',
      cd: 'TX-1',
      sldu: 'TX-U-1',
      sldl: 'TX-L-1',
      county: '48001',
      vtd: 'TX-V-48001-1',
    });
    expect(body.districts.cd).toMatchObject({
      name: "Texas's 1st Congressional District",
      vintage: 'Fixture 2026',
      bbox: [-100, 30, -99, 32],
      member: { bioguideId: 'T000001', name: 'Tex One', party: 'Republican', rating: null },
    });
    expect(body.version).toBe('v1');
    expect(typeof body.locationToken).toBe('string');
  });

  it('rejects a point outside every state with 422 outside_us', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/lookup', payload: { point: { lon: 0, lat: 0 } } });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('outside_us');
  });
});

describe('lookupByZip', () => {
  it('resolves a zip inside one district with zip precision and no precinct', async () => {
    const res = await app.inject({ url: '/v1/lookup/zip/11111' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
    const body = res.json();
    expect(body).toMatchObject({ precision: 'zip', zip: '11111', state: 'TX', needsAddress: false });
    expect(body.districts.cd.key).toBe('TX-1');
    expect(body.districts.cd.member.name).toBe('Tex One');
    expect(body.districts.sldl.key).toBe('TX-L-1');
    expect(body.districts.vtd).toBeNull();
    expect(body.candidates).toEqual({ cd: [], sldu: [], sldl: [] });
  });

  it('returns candidates and needsAddress for a split zip', async () => {
    const body = (await app.inject({ url: '/v1/lookup/zip/22222' })).json();
    expect(body.needsAddress).toBe(true);
    expect(body.districts.cd).toBeNull();
    expect(body.districts.sldu.key).toBe('TX-U-1');
    expect(body.districts.county).toBeNull();
    expect(body.candidates.cd).toEqual([
      { key: 'TX-1', name: "Texas's 1st Congressional District", share: 0.6, member: expect.objectContaining({ name: 'Tex One' }) },
      { key: 'TX-2', name: "Texas's 2nd Congressional District", share: 0.4, member: expect.objectContaining({ name: 'Tex Two' }) },
    ]);
    expect(body.candidates.sldl.map((c: { key: string }) => c.key)).toEqual(['TX-L-1', 'TX-L-2']);
  });

  it('returns needsAddress and no districts for an unknown zip', async () => {
    const body = (await app.inject({ url: '/v1/lookup/zip/99999' })).json();
    expect(body).toMatchObject({ precision: 'zip', zip: '99999', state: null, needsAddress: true });
    expect(Object.values(body.districts).every((d) => d === null)).toBe(true);
  });

  it('accepts a chosen House district among the candidates', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/lookup', payload: { zip: '22222', selectedCdKey: 'TX-2' } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ precision: 'user_selected', needsAddress: false, districts: { cd: { key: 'TX-2' } } });

    const bad = await app.inject({ method: 'POST', url: '/v1/lookup', payload: { zip: '22222', selectedCdKey: 'WY-1' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('invalid_selection');
  });

  it('validates the zip format', async () => {
    expect((await app.inject({ url: '/v1/lookup/zip/1234' })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/v1/lookup', payload: { zip: 'abcde' } })).statusCode).toBe(400);
  });
});

describe('address lookup', () => {
  it('uses Azure Maps when it returns a confident address match', async () => {
    geo.calls.length = 0;
    geo.azure = () => azureMatch(INSIDE_11111.lon, INSIDE_11111.lat);
    const res = await app.inject({ method: 'POST', url: '/v1/lookup', payload: { address: ADDRESS } });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ precision: 'address', zip: '11111', warnings: [], districts: { vtd: { key: 'TX-V-48001-1' } } });
    expect(geo.calls).toHaveLength(1);
    const url = new URL(geo.calls[0]!.url);
    expect(url.searchParams.get('addressLine')).toBe(ADDRESS.line1);
    expect(url.searchParams.get('countryRegion')).toBe('US');
    expect((geo.calls[0]!.init?.headers as Record<string, string>)['subscription-key']).toBe('test-maps-key');
  });

  it('falls back to the Census Geocoder on a low-confidence match and flags a zip mismatch', async () => {
    geo.calls.length = 0;
    geo.azure = () => azureMatch(INSIDE_11111.lon, INSIDE_11111.lat, 'Low');
    geo.census = () => censusMatch(-98.5, 31.75);
    const res = await app.inject({ method: 'POST', url: '/v1/lookup', payload: { address: ADDRESS } });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.districts.cd.key).toBe('TX-2');
    expect(body.zip).toBe('11111'); // outside every ZCTA: falls back to the zip entered
    expect(geo.calls.map((c) => new URL(c.url).host)).toEqual(['atlas.microsoft.com', 'geocoding.geo.census.gov']);

    geo.census = () => censusMatch(-99.1, 31.2); // inside 22222
    const mismatch = (await app.inject({ method: 'POST', url: '/v1/lookup', payload: { address: ADDRESS } })).json();
    expect(mismatch.zip).toBe('22222');
    expect(mismatch.warnings).toEqual(['zip_mismatch']);
  });

  it('returns 502 geocoding_unavailable when both geocoders fail', async () => {
    geo.azure = () => new Response('oops', { status: 503 });
    geo.census = () => {
      throw new TypeError('fetch failed');
    };
    const res = await app.inject({ method: 'POST', url: '/v1/lookup', payload: { address: ADDRESS } });
    expect(res.statusCode).toBe(502);
    expect(res.json().error.code).toBe('geocoding_unavailable');
  });

  it('returns 422 address_not_found when neither geocoder matches', async () => {
    geo.azure = () => Response.json({ features: [] });
    geo.census = censusNoMatch;
    const res = await app.inject({ method: 'POST', url: '/v1/lookup', payload: { address: ADDRESS } });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('address_not_found');
  });

  it('rejects over-long address fields', async () => {
    const res = await app.inject({ method: 'POST', url: '/v1/lookup', payload: { address: { ...ADDRESS, line1: 'x'.repeat(101) } } });
    expect(res.statusCode).toBe(400);
  });
});

describe('locationToken', () => {
  it('round-trips, rejects tampering, and expires with the boundaries version', async () => {
    const { locationToken } = (await app.inject({ url: '/v1/lookup/zip/11111' })).json();
    expect(await app.lookup.verifyLocationToken(locationToken)).toEqual({
      k: { state: 'TX', cd: 'TX-1', sldu: 'TX-U-1', sldl: 'TX-L-1', county: '48001' },
      p: 'zip',
      z: '11111',
      v: 'v1',
    });

    const [body, sig] = locationToken.split('.');
    const forged = Buffer.from(JSON.stringify({ k: { cd: 'TX-2' }, p: 'zip', z: '11111', v: 'v1' })).toString('base64url');
    expect(await app.lookup.verifyLocationToken(`${forged}.${sig}`)).toBeNull();
    expect(await app.lookup.verifyLocationToken(`${body}.${sig!.slice(0, -2)}AA`)).toBeNull();
    expect(await app.lookup.verifyLocationToken('garbage')).toBeNull();

    await setVersion(app, 'v2');
    const later = await buildApp({ config: testConfig({ LOCATION_TOKEN_SECRET: 'k'.repeat(40) }), logger: false, congressClient: null });
    try {
      expect(await later.lookup.verifyLocationToken(locationToken)).toBeNull();
    } finally {
      await later.close();
      await setVersion(app, 'v1');
    }
  });
});

describe('boundaries routes', () => {
  it('lists boundaries of a type without geometry', async () => {
    const res = await app.inject({ url: '/v1/boundaries?type=cd' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=86400');
    expect(res.json().boundaries).toEqual([
      { type: 'cd', key: 'TX-1', code: '1', name: "Texas's 1st Congressional District", state: 'TX' },
      { type: 'cd', key: 'TX-2', code: '2', name: "Texas's 2nd Congressional District", state: 'TX' },
      { type: 'cd', key: 'WY-1', code: '1', name: "Wyoming's At-Large Congressional District", state: 'WY' },
    ]);
    expect((await app.inject({ url: '/v1/boundaries?type=sldl&state=WY' })).json().boundaries.map((b: { key: string }) => b.key)).toEqual(['WY-L-1']);
  });

  it('requires a county for precincts', async () => {
    expect((await app.inject({ url: '/v1/boundaries?type=vtd' })).statusCode).toBe(400);
    const res = await app.inject({ url: '/v1/boundaries?type=vtd&county=48001' });
    expect(res.json().boundaries.map((b: { key: string }) => b.key)).toEqual(['TX-V-48001-1', 'TX-V-48001-2']);
  });

  it('serves one simplified boundary, immutable when the version matches', async () => {
    const res = await app.inject({ url: '/v1/boundaries/cd/TX-1?v=v1' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(res.json()).toMatchObject({ type: 'cd', key: 'TX-1', state: 'TX', vintage: 'Fixture 2026', bbox: [-100, 30, -99, 32] });
    expect(res.json().geometry.type).toBe('MultiPolygon');

    const stale = await app.inject({ url: '/v1/boundaries/cd/TX-1?v=old' });
    expect(stale.headers['cache-control']).toBe('public, max-age=86400');
    expect((await app.inject({ url: '/v1/boundaries/cd/TX-99' })).statusCode).toBe(404);
    expect((await app.inject({ url: '/v1/boundaries/nope/TX-1' })).statusCode).toBe(400);
  });
});

describe('privacy and limits', () => {
  it('never logs addresses or coordinates', () => {
    const logs = logLines.join('');
    expect(logs).toContain('geocode'); // provider outcomes are logged
    for (const secret of ['Congress Ave', 'Austin', '-99.75', '30.25', '-98.5', '31.75', '-99.1', '31.2']) {
      expect(logs, secret).not.toContain(secret);
    }
  });

  it('limits address and point lookups to 20 a minute per IP, but not zip lookups', async () => {
    const limited = await buildApp({ config: testConfig(), logger: false, congressClient: null });
    try {
      for (let i = 0; i < 20; i++) {
        const res = await limited.inject({ method: 'POST', url: '/v1/lookup', payload: { point: INSIDE_11111 } });
        expect(res.statusCode).toBe(200);
      }
      expect((await limited.inject({ method: 'POST', url: '/v1/lookup', payload: { point: INSIDE_11111 } })).statusCode).toBe(429);
      expect((await limited.inject({ method: 'POST', url: '/v1/lookup', payload: { zip: '11111' } })).statusCode).toBe(200);
    } finally {
      await limited.close();
    }
  });
});

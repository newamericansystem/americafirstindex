import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import { members } from '@afi/db';

/** Axis-aligned square as a MultiPolygon in EWKT. */
export const box = (x0: number, y0: number, x1: number, y1: number) =>
  `SRID=4326;MULTIPOLYGON(((${x0} ${y0}, ${x1} ${y0}, ${x1} ${y1}, ${x0} ${y1}, ${x0} ${y0})))`;

// Synthetic fixture: "TX" is the square lon -100..-98, lat 30..32, split at lon -99 into two districts and two
// counties; "WY" is one at-large square. Zip 11111 lies inside TX-1; zip 22222 straddles lon -99 (60/40).
export const BOUNDARIES: [type: string, state: string, key: string, code: string, name: string, county: string | null, wkt: string][] = [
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

export const ZIPS: [zip: string, state: string, wkt: string, shares: [type: string, key: string, share: number][]][] = [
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

export const INSIDE_11111 = { lon: -99.75, lat: 30.25 };
export const ADDRESS = { line1: '1100 Congress Ave', city: 'Austin', state: 'TX', zip: '11111' };

export async function seed(app: FastifyInstance, version = 'v1') {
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

export async function setVersion(app: FastifyInstance, version: string) {
  await app.db.execute(sql`
    INSERT INTO site_settings (key, value, is_public) VALUES ('boundaries.version', ${JSON.stringify(version)}::jsonb, true)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
}


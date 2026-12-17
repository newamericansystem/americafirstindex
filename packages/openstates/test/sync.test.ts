import { readFileSync } from 'node:fs';
import { afterAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { createDb, stateLegislators } from '@afi/db';
import { matchDistrict, parseCsv, parseLegislatorsCsv, syncStateLegislators, type Logger } from '../src/index.ts';

const fixture = (state: string) => readFileSync(new URL(`./fixtures/${state}.csv`, import.meta.url), 'utf8');

const box = 'SRID=4326;MULTIPOLYGON(((0 0, 1 0, 1 1, 0 1, 0 0)))';
const silent: Logger = { info() {}, warn() {}, error() {} };

/** A fetch that serves fixture CSVs by state, and fails for any state in `failing`. */
function stubFetch(files: Record<string, string>, failing: string[] = []) {
  const calls: string[] = [];
  const impl = (async (url: string | URL) => {
    const u = String(url);
    calls.push(u);
    const st = u.match(/current\/([a-z]{2})\.csv$/)?.[1];
    if (!st || failing.includes(st) || !(st in files)) return new Response('nope', { status: 404 });
    return new Response(files[st]);
  }) as typeof fetch;
  return { impl, calls };
}

describe('parsing', () => {
  it('parses quoted fields with commas, quotes and line breaks', () => {
    expect(parseCsv('a,b\n"x, y","say ""hi""\nthere"\r\n\n1,2')).toEqual([
      ['a', 'b'],
      ['x, y', 'say "hi"\nthere'],
      ['1', '2'],
    ]);
  });

  it('maps the bulk file columns', () => {
    const { legislators, skipped } = parseLegislatorsCsv(fixture('tx'), 'TX');
    expect(skipped).toBe(0);
    expect(legislators).toHaveLength(6);
    const hinojosa = legislators.find((l) => l.name === 'Adam Hinojosa')!;
    expect(hinojosa).toMatchObject({
      id: 'ocd-person/7f748f58-e6f2-4c86-ad01-52c7ca3435ca',
      state: 'TX',
      chamber: 'upper',
      district: '27',
      party: 'Republican',
      email: 'adam.hinojosa@senate.texas.gov',
      websiteUrl: 'https://senate.texas.gov/member.php?d=27',
    });
    expect(hinojosa.imageUrl).toMatch(/^https:\/\/senate\.texas\.gov\//);
    expect(hinojosa.districtPhone).toBe('956-542-2211');
  });

  it('skips rows without a chamber or district', () => {
    const text = 'id,name,current_party,current_district,current_chamber\nocd-person/1,A,,,upper\nocd-person/2,B,,3,executive\n';
    expect(parseLegislatorsCsv(text, 'TX')).toEqual({ legislators: [], skipped: 2 });
  });
});

describe('matchDistrict', () => {
  const nh = [
    { key: 'NH-L-1037', code: '1037', name: 'State House District Hillsborough 37' },
    { key: 'NH-L-1003', code: '1003', name: 'State House District Hillsborough 03' },
    { key: 'NH-L-1012', code: '1012', name: 'State House District Hillsborough 12' },
  ];

  it('matches named districts by TIGER name first', () => {
    expect(matchDistrict('NH', 'lower', 'Hillsborough 3', nh)).toEqual({ key: 'NH-L-1003', how: 'name' });
    expect(matchDistrict('NH', 'lower', 'Hillsborough 12', nh)).toEqual({ key: 'NH-L-1012', how: 'name' });
  });

  it('falls back to the code, and computes keys when no boundaries are loaded', () => {
    const tx = [{ key: 'TX-U-8', code: '008', name: 'Senate District 8 (weird)' }];
    expect(matchDistrict('TX', 'upper', '8', tx)).toEqual({ key: 'TX-U-8', how: 'code' });
    expect(matchDistrict('TX', 'lower', '121', [])).toEqual({ key: 'TX-L-121', how: 'computed' });
    expect(matchDistrict('NE', 'legislature', '13', [])).toEqual({ key: 'NE-U-13', how: 'computed' });
    expect(matchDistrict('VT', 'lower', 'Chittenden-17', [])).toEqual({ key: null, how: 'unmatched' });
  });

  it('applies overrides before anything else', () => {
    expect(matchDistrict('NH', 'lower', 'Coos 9', nh, { 'NH-L-Coos 9': 'NH-L-709' })).toEqual({ key: 'NH-L-709', how: 'override' });
    expect(matchDistrict('NH', 'lower', 'Coos 9', nh)).toEqual({ key: null, how: 'unmatched' });
  });
});

describe('syncStateLegislators', () => {
  const { pool, db } = createDb(inject('databaseUrl'));
  afterAll(() => pool.end());

  beforeEach(async () => {
    await db.execute(sql`TRUNCATE state_legislators, boundaries`);
    const rows: [string, string, string, string, string][] = [
      ['sldu', 'TX', 'TX-U-27', '27', 'State Senate District 27'],
      ['sldu', 'TX', 'TX-U-8', '8', 'State Senate District 8'],
      ['sldu', 'TX', 'TX-U-2', '2', 'State Senate District 2'],
      ['sldl', 'TX', 'TX-L-30', '30', 'State House District 30'],
      ['sldl', 'TX', 'TX-L-109', '109', 'State House District 109'],
      ['sldu', 'NE', 'NE-U-13', '13', 'State Senate District 13'],
      ['sldu', 'NE', 'NE-U-40', '40', 'State Senate District 40'],
    ];
    for (const [type, state, key, code, name] of rows) {
      await db.execute(sql`
        INSERT INTO boundaries (type, state, key, code, name, source, vintage, geom)
        VALUES (${type}::boundary_type, ${state}, ${key}, ${code}, ${name}, 'fixture', 'Fixture', ST_GeomFromEWKT(${box}))`);
    }
  });

  it('upserts legislators with boundary keys and reports unmatched districts', async () => {
    const { impl, calls } = stubFetch({ tx: fixture('tx'), ne: fixture('ne') });
    const result = await syncStateLegislators(db, { log: silent, states: ['TX', 'NE'], fetch: impl });
    expect(calls).toEqual([
      'https://data.openstates.org/people/current/tx.csv',
      'https://data.openstates.org/people/current/ne.csv',
    ]);
    expect(result).toMatchObject({ states: 2, upserted: 8, retired: 0, failedStates: [] });
    // TX-L-44 has no boundary in this fixture.
    expect(result.unmatched).toEqual([{ state: 'TX', chamber: 'lower', district: '44', reason: 'unmatched' }]);

    const rows = await db.select().from(stateLegislators);
    const byName = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(byName['Adam Hinojosa']!.boundaryKey).toBe('TX-U-27');
    expect(byName['Aicha Davis']!.boundaryKey).toBe('TX-L-109');
    expect(byName['Alan Schoolcraft']!.boundaryKey).toBeNull();
    expect(byName['Ashlei Spivey']).toMatchObject({ chamber: 'legislature', boundaryKey: 'NE-U-13' });
  });

  it('retires people no longer listed, but not when the file shrank by half', async () => {
    const tx = fixture('tx');
    await syncStateLegislators(db, { log: silent, states: ['TX'], fetch: stubFetch({ tx }).impl });

    // One row dropped (5 of 6 ≥ 50%): that person is retired.
    const lines = tx.trimEnd().split('\n');
    const fewer = lines.filter((l) => !l.includes('Bob Hall')).join('\n');
    let r = await syncStateLegislators(db, { log: silent, states: ['TX'], fetch: stubFetch({ tx: fewer }).impl });
    expect(r.retired).toBe(1);
    const [bob] = await db.select().from(stateLegislators).where(eq(stateLegislators.name, 'Bob Hall'));
    expect(bob!.isCurrent).toBe(false);

    // Two of five current rows left: under half, so nobody is retired.
    const tiny = [lines[0], ...lines.slice(1, 3)].join('\n');
    r = await syncStateLegislators(db, { log: silent, states: ['TX'], fetch: stubFetch({ tx: tiny }).impl });
    expect(r).toMatchObject({ retired: 0, retirementSkipped: ['TX'] });
    const current = await db.select().from(stateLegislators).where(eq(stateLegislators.isCurrent, true));
    expect(current).toHaveLength(5);
  });

  it('skips a state whose file cannot be downloaded, without a key, and leaves its rows alone', async () => {
    await syncStateLegislators(db, { log: silent, states: ['TX'], fetch: stubFetch({ tx: fixture('tx') }).impl });
    const warnings: string[] = [];
    const log: Logger = { ...silent, warn: (m) => warnings.push(m) };
    const r = await syncStateLegislators(db, { log, states: ['TX'], fetch: stubFetch({}, ['tx']).impl });
    expect(r).toMatchObject({ states: 0, failedStates: ['TX'], retired: 0 });
    expect(warnings[0]).toMatch(/no OPENSTATES_API_KEY/);
    const current = await db.select().from(stateLegislators).where(eq(stateLegislators.isCurrent, true));
    expect(current).toHaveLength(6);
  });

  it('falls back to the API v3 when a key is set', async () => {
    const seen: { url: string; key: string | null }[] = [];
    const impl = (async (url: string | URL, init?: RequestInit) => {
      const u = String(url);
      if (u.includes('data.openstates.org')) return new Response('down', { status: 503 });
      seen.push({ url: u, key: new Headers(init?.headers).get('x-api-key') });
      const org = new URL(u).searchParams.get('org_classification');
      const results =
        org === 'upper'
          ? [{ id: 'ocd-person/api-1', name: 'Api Senator', party: 'Republican', current_role: { district: '8' },
               links: [{ url: 'https://example.org/s8' }], offices: [{ classification: 'capitol', voice: '512-555-0100' }] }]
          : [];
      return Response.json({ results, pagination: { max_page: 1 } });
    }) as typeof fetch;
    const r = await syncStateLegislators(db, { log: silent, states: ['TX'], fetch: impl, apiKey: 'test-key' });
    expect(r).toMatchObject({ states: 1, upserted: 1 });
    expect(seen.every((s) => s.key === 'test-key')).toBe(true);
    const [row] = await db.select().from(stateLegislators);
    expect(row).toMatchObject({ name: 'Api Senator', boundaryKey: 'TX-U-8', phone: '512-555-0100', websiteUrl: 'https://example.org/s8' });
  });
});

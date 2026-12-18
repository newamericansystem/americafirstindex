import { execFileSync } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import pg from 'pg';
import { PMTiles } from 'pmtiles';
import { afterAll, beforeAll, describe, expect, inject, it } from 'vitest';
import type { Context } from '../src/context.ts';
import { TIPPECANOE_IMAGE } from '../src/docker.ts';
import { ChecksumError } from '../src/download.ts';
import { loadType } from '../src/load.ts';
import type { Manifest } from '../src/manifest.ts';
import { mvtLayerSizes, readArchive } from '../src/pmtiles.ts';
import { getSetting, VERSION_KEY } from '../src/settings.ts';
import { mediaContainer } from '../src/storage.ts';
import { MAP_TILES_KEY, publishTiles, type MapTilesSetting } from '../src/tiles.ts';
import { verify } from '../src/verify.ts';

type Ring = [number, number][];
const square = (x0: number, y0: number, x1: number, y1: number): Ring => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
const feature = (properties: Record<string, unknown>, ring: Ring) => ({ type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: [ring] } });
const collection = (features: unknown[], crs?: string) =>
  JSON.stringify({ type: 'FeatureCollection', ...(crs ? { crs: { type: 'name', properties: { name: crs } } } : {}), features });

/** Web Mercator, so the precinct fixture exercises reprojection. */
const toMercator = ([lon, lat]: [number, number]): [number, number] => [
  (lon * 20037508.34) / 180,
  ((Math.log(Math.tan(((90 + lat) * Math.PI) / 360)) / (Math.PI / 180)) * 20037508.34) / 180,
];

// "TX" is lon -100..-98, lat 30..32 with two districts and counties split at lon -99; "WY" is one square.
const FIXTURES: Record<string, string> = {
  'states.geojson': collection([
    feature({ STUSPS: 'TX', NAME: 'Texas' }, square(-100, 30, -98, 32)),
    feature({ STUSPS: 'WY', NAME: 'Wyoming' }, square(-108, 42, -106, 44)),
    feature({ STUSPS: 'PR', NAME: 'Puerto Rico' }, square(-67, 18, -66, 18.5)),
  ]),
  'counties.geojson': collection([
    feature({ STATEFP: '48', GEOID: '48001', NAMELSAD: 'Anderson County' }, square(-100, 30, -99, 32)),
    feature({ STATEFP: '48', GEOID: '48003', NAMELSAD: 'Andrews County' }, square(-99, 30, -98, 32)),
    feature({ STATEFP: '56', GEOID: '56001', NAMELSAD: 'Albany County' }, square(-108, 42, -106, 44)),
  ]),
  'cd_48.geojson': collection([feature({ CD: '01' }, square(-100, 30, -99, 32)), feature({ CD: '02' }, square(-99, 30, -98, 32))]),
  'cd_56.geojson': collection([feature({ CD: '00' }, square(-108, 42, -106, 44))]),
  'tx_precincts_3857.geojson': collection(
    [
      feature({ PCT: '0001', NAME: 'Northside' }, square(-100, 30, -99.5, 32).map(toMercator)),
      feature({ PCT: '0002' }, square(-99.5, 30, -99, 32).map(toMercator)),
      feature({ PCT: '0001' }, square(-99, 30, -98, 31).map(toMercator)),
      feature({ PCT: '0001' }, square(-99, 31, -98, 32).map(toMercator)), // second part of the same precinct
    ],
    'urn:ogc:def:crs:EPSG::3857',
  ),
};

let server: Server;
let base: string;
let dir: string;
let ctx: Context;
let pool: pg.Pool;

function manifest(): Manifest {
  return {
    layers: [
      { id: 'states', type: 'state', vintage: 'Fixture', license: 'Public domain', attribution: 'Fixture Census', url: `${base}/states.geojson`, fields: { code: 'STUSPS', name: 'NAME' } },
      { id: 'counties', type: 'county', vintage: 'Fixture', license: 'Public domain', url: `${base}/counties.geojson`, fields: { state: 'STATEFP', code: 'GEOID', name: 'NAMELSAD' } },
      { id: 'cds', type: 'cd', vintage: 'Fixture', license: 'Public domain', urlPattern: `${base}/cd_{FIPS}.geojson`, states: ['TX', 'WY'], fields: { code: 'CD', name: null } },
      { id: 'tx-vtd', type: 'vtd', vintage: 'Fixture precincts', license: 'Public', attribution: 'Fixture precincts', url: `${base}/tx_precincts_3857.geojson`, state: 'TX', fields: { code: 'PCT', name: 'NAME' } },
    ],
    checksums: {},
    zcta: { id: 'zcta', vintage: 'Fixture', url: `${base}/zcta.geojson`, fields: { zip: 'ZCTA5CE20' } },
  };
}

const rows = async (type: string) =>
  (await pool.query<{ key: string; name: string }>('SELECT key, name FROM boundaries WHERE type = $1 ORDER BY key', [type])).rows;

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'afi-boundaries-'));
  for (const [name, body] of Object.entries(FIXTURES)) await writeFile(join(dir, name), body);
  server = createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url!, 'http://x').pathname.slice(1));
    if (!(name in FIXTURES)) return void res.writeHead(404).end();
    res.writeHead(200, { 'content-type': 'application/geo+json' });
    createReadStream(join(dir, name)).pipe(res);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  pool = new pg.Pool({ connectionString: inject('databaseUrl') });
  await pool.query("TRUNCATE boundaries; DELETE FROM site_settings WHERE key LIKE 'boundaries.%' OR key LIKE 'map.%'");
  const manifestPath = join(dir, 'sources.json');
  await writeFile(manifestPath, JSON.stringify(manifest(), null, 2));
  ctx = { pool, manifestPath, rawDir: join(dir, 'raw'), log: () => {} };
});

afterAll(async () => {
  await pool?.end();
  await new Promise((r) => server?.close(r));
  await rm(dir, { recursive: true, force: true });
});

describe('load', () => {
  it('refuses inputs without a pinned checksum unless asked to record them', async () => {
    await expect(loadType(ctx, 'state')).rejects.toBeInstanceOf(ChecksumError);
    expect(await rows('state')).toEqual([]);
    await loadType(ctx, 'state', { recordChecksums: true });
    const saved = JSON.parse(await readFile(ctx.manifestPath, 'utf8')) as Manifest;
    expect(Object.keys(saved.checksums)).toEqual(['states.geojson']);
    expect(await rows('state')).toEqual([
      { key: 'TX', name: 'Texas' },
      { key: 'WY', name: 'Wyoming' },
    ]);
  });

  it('loads per-state files and national files filtered to known states', async () => {
    await loadType(ctx, 'county', { recordChecksums: true });
    await loadType(ctx, 'cd', { recordChecksums: true });
    expect((await rows('county')).map((r) => r.key)).toEqual(['48001', '48003', '56001']);
    expect(await rows('cd')).toEqual([
      { key: 'TX-1', name: "Texas's 1st Congressional District" },
      { key: 'TX-2', name: "Texas's 2nd Congressional District" },
      { key: 'WY-1', name: "Wyoming's At-Large Congressional District" },
    ]);
  });

  it('reprojects a precinct file, assigns counties spatially, and dissolves parts', async () => {
    await loadType(ctx, 'vtd', { recordChecksums: true });
    expect(await rows('vtd')).toEqual([
      { key: 'TX-V-48001-1', name: 'Northside' },
      { key: 'TX-V-48001-2', name: 'Precinct 2' },
      { key: 'TX-V-48003-1', name: 'Precinct 1' },
    ]);
    const { rows: extent } = await pool.query<{ xmin: number; ymin: number; xmax: number; ymax: number; parts: number }>(`
      SELECT ST_XMin(geom) xmin, ST_YMin(geom) ymin, ST_XMax(geom) xmax, ST_YMax(geom) ymax, ST_NumGeometries(geom) parts
      FROM boundaries WHERE key = 'TX-V-48003-1'`);
    expect(extent[0]!.xmin).toBeCloseTo(-99, 5);
    expect(extent[0]!.ymin).toBeCloseTo(30, 5);
    expect(extent[0]!.xmax).toBeCloseTo(-98, 5);
    expect(extent[0]!.ymax).toBeCloseTo(32, 5);
    expect(extent[0]!.parts).toBe(1);
  });

  it('aborts on a checksum mismatch without touching existing rows', async () => {
    const before = await rows('cd');
    const version = await getSetting<string>(pool, VERSION_KEY);
    const saved = JSON.parse(await readFile(ctx.manifestPath, 'utf8')) as Manifest;
    const good = saved.checksums['cd_56.geojson']!;
    saved.checksums['cd_56.geojson'] = '0'.repeat(64);
    await writeFile(ctx.manifestPath, JSON.stringify(saved));
    try {
      await expect(loadType(ctx, 'cd', { recordChecksums: true })).rejects.toThrow(/Checksum mismatch for cd_56.geojson/);
      expect(await rows('cd')).toEqual(before);
      expect(await getSetting<string>(pool, VERSION_KEY)).toBe(version);
    } finally {
      saved.checksums['cd_56.geojson'] = good;
      await writeFile(ctx.manifestPath, JSON.stringify(saved));
    }
  });

  it('replaces only the requested states', async () => {
    await pool.query("UPDATE boundaries SET name = 'stale' WHERE type = 'cd'");
    await loadType(ctx, 'cd', { states: ['WY'] });
    expect(await rows('cd')).toEqual([
      { key: 'TX-1', name: 'stale' },
      { key: 'TX-2', name: 'stale' },
      { key: 'WY-1', name: "Wyoming's At-Large Congressional District" },
    ]);
    await loadType(ctx, 'cd');
  });
});

describe('verify', () => {
  it('reports an Open States rate limit as a warning and keeps checking the points', async () => {
    const pointsPath = join(dir, 'check-points.json');
    await writeFile(
      pointsPath,
      JSON.stringify([
        { state: 'TX', name: 'West', lon: -99.5, lat: 31 },
        { state: 'TX', name: 'East', lon: -98.5, lat: 31 },
        { state: 'TX', name: 'Outside', lon: -90, lat: 31 },
      ]),
    );
    const calls: string[] = [];
    const fetch429 = (async (url: string) => {
      calls.push(url);
      return new Response('{}', { status: 429 });
    }) as unknown as typeof fetch;

    const result = await verify(ctx, {
      states: ['TX'],
      openStatesKey: 'test-key',
      checkPointsPath: pointsPath,
      fetch: fetch429,
      openStatesDelayMs: 0,
      openStatesRetryMs: 0,
    });

    expect(calls).toHaveLength(4); // retried the first point, then stopped asking
    expect(result.warnings.filter((w) => w.includes('Open States rate limit'))).toEqual([
      'Open States rate limit (HTTP 429): comparison skipped from point TX West on (3 of 3 points); rerun verify once the key\'s quota resets',
    ]);
    expect(result.failures.some((f) => f.includes('Open States'))).toBe(false);
    // Geometry checks still ran for every point.
    expect(result.failures).toContain('point TX Outside: inside no state');
  });

  it('warns and moves on when Open States times out', async () => {
    const pointsPath = join(dir, 'check-points.json');
    await writeFile(
      pointsPath,
      JSON.stringify([
        { state: 'TX', name: 'West', lon: -99.5, lat: 31 },
        { state: 'TX', name: 'East', lon: -98.5, lat: 31 },
      ]),
    );
    let calls = 0;
    const flaky = (async (url: string) => {
      calls++;
      if (url.includes('-99.5')) throw new Error('The operation was aborted due to timeout');
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    }) as unknown as typeof fetch;

    const result = await verify(ctx, { states: ['TX'], openStatesKey: 'k', checkPointsPath: pointsPath, fetch: flaky, openStatesDelayMs: 0, openStatesRetryMs: 0 });

    expect(calls).toBe(5); // four tries at West, then East still checked
    expect(result.warnings).toContain(
      'Open States unavailable at point TX West (The operation was aborted due to timeout after 4 attempts): comparison skipped for this point',
    );
    expect(result.failures.some((f) => f.includes('Open States') || f.includes('timeout'))).toBe(false);
  });

  it('still fails on other Open States errors', async () => {
    const pointsPath = join(dir, 'check-points.json');
    await writeFile(pointsPath, JSON.stringify([{ state: 'TX', name: 'West', lon: -99.5, lat: 31 }]));
    const fetch401 = (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch;
    await expect(
      verify(ctx, { states: ['TX'], openStatesKey: 'bad', checkPointsPath: pointsPath, fetch: fetch401, openStatesDelayMs: 0, openStatesRetryMs: 0 }),
    ).rejects.toThrow('HTTP 401');
  });
});

/** Layer names in the tile containing lon -99.5, lat 31 at zoom z. */
async function layersAt(url: string, z: number): Promise<string[]> {
  const n = 2 ** z;
  const lat = (31 * Math.PI) / 180;
  const x = Math.floor(((-99.5 + 180) / 360) * n);
  const y = Math.floor(((1 - Math.log(Math.tan(lat) + 1 / Math.cos(lat)) / Math.PI) / 2) * n);
  const archive = new PMTiles(url);
  const tile = await archive.getZxy(z, x, y); // decompressed by the library
  return tile ? [...mvtLayerSizes(Buffer.from(tile.data)).keys()].sort() : [];
}

const hasTippecanoe = (() => {
  try {
    execFileSync('docker', ['image', 'inspect', TIPPECANOE_IMAGE], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();

describe.skipIf(!hasTippecanoe && !process.env.CI)('publish-tiles', () => {
  it('publishes one content-named archive with the specified layers, idempotently', async () => {
    const media = await mediaContainer({ AZURE_STORAGE_CONNECTION_STRING: inject('azuriteConnectionString') });
    const first = await publishTiles(ctx, { media, now: () => new Date('2026-12-16T00:00:00Z') });
    expect(first.changed).toBe(true);
    expect(first.url).toMatch(/\/media\/tiles\/boundaries\/[0-9a-f]{16}\.pmtiles$/);
    expect(first.layers).toEqual({ state: 2, cd: 3, county: 3, vtd: 3 });
    expect(first.tileCounts).toEqual({ state: 2, cd: 3, county: 3, vtd: 3 });
    expect(first.version).toBe(await getSetting<string>(pool, VERSION_KEY));
    expect(first.attribution).toContain('Fixture Census');
    expect(first.attribution).toContain('Fixture precincts');

    const props = await media.container.getBlockBlobClient(new URL(first.url).pathname.replace(/^\/[^/]+\/media\//, '')).getProperties();
    expect(props.contentType).toBe('application/vnd.pmtiles');
    expect(props.cacheControl).toBe('public, max-age=31536000, immutable');
    expect(props.contentEncoding).toBeUndefined();

    const { metadata } = await readArchive(first.url);
    const layers = metadata.vector_layers!;
    expect(layers.map((l) => l.id).sort()).toEqual(['cd', 'county', 'state', 'vtd']);
    for (const l of layers) {
      expect(Object.keys(l.fields ?? {}).sort(), l.id).toEqual(['code', 'key', 'name', 'state', 'type']);
    }
    // Per-layer zoom ranges are per feature, so check which layers each zoom's tile over (-99.5, 31) contains.
    expect(await layersAt(first.url, 2)).toEqual(['state']);
    expect(await layersAt(first.url, 5)).toEqual(['cd', 'county', 'state']);
    expect(await layersAt(first.url, 9)).toEqual(['cd', 'county', 'state', 'vtd']);
    expect(await layersAt(first.url, 11)).toEqual(['cd', 'county', 'vtd']);
    expect(await layersAt(first.url, 13)).toEqual(['vtd']);

    const second = await publishTiles(ctx, { media, now: () => new Date('2026-12-17T00:00:00Z') });
    expect(second.url).toBe(first.url);
    expect(second.changed).toBe(false);
    expect(second.publishedAt).toBe(first.publishedAt);

    const setting = await getSetting<MapTilesSetting>(pool, MAP_TILES_KEY);
    expect(setting).toEqual({ url: first.url, version: first.version, layers: first.layers, attribution: first.attribution, publishedAt: first.publishedAt });
    const { rows: pub } = await pool.query<{ is_public: boolean }>('SELECT is_public FROM site_settings WHERE key = $1', [MAP_TILES_KEY]);
    expect(pub[0]!.is_public).toBe(true);
  });
});

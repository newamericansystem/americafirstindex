import type pg from 'pg';
import { BOUNDARY_TYPES, HOUSE_SEATS, type BoundaryType } from '@afi/shared';
import type { Context } from './context.ts';
import { fetchVerified } from './download.ts';
import { readManifest, sourceFiles, validateManifest } from './manifest.ts';
import { normalizeFeature, type BoundaryRow } from './normalize.ts';
import { openFeatures } from './read.ts';
import { boundariesVersion, getSetting, LOADED_FILES_KEY, putSetting, VERSION_KEY } from './settings.ts';

const BATCH = 200;
const COLUMNS = 10;

/** Types loaded from national files; `load-all --states` still loads them for every state. */
export const NATIONAL_TYPES: readonly BoundaryType[] = ['state', 'county'];

type PendingRow = BoundaryRow & { source: string; vintage: string; geojson: string; srid: number };

const GEOM_FROM_SOURCE =
  'ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_Transform(ST_SetSRID(ST_Force2D(ST_GeomFromGeoJSON(v.gj)), v.srid), 4326)), 3))';

/** Precincts whose county comes from the county boundaries; merged into `boundaries` by `assignCounties`. */
async function stageBatch(client: pg.PoolClient, rows: PendingRow[]) {
  if (!rows.length) return;
  const values: unknown[] = [];
  const tuples = rows.map((r, i) => {
    values.push(r.state, r.code, r.name, r.source, r.vintage, r.geojson, r.srid);
    const p = (n: number) => `$${i * 7 + n}`;
    return `(${p(1)}, ${p(2)}, ${p(3)}, ${p(4)}, ${p(5)}, ${p(6)}, ${p(7)}::int)`;
  });
  await client.query(
    `INSERT INTO tmp_vtd (state, code, name, source, vintage, geom)
     SELECT v.state, v.code, v.name, v.source, v.vintage, g.geom
     FROM (VALUES ${tuples.join(', ')}) AS v(state, code, name, source, vintage, gj, srid)
     CROSS JOIN LATERAL (SELECT ${GEOM_FROM_SOURCE} AS geom) g
     WHERE NOT ST_IsEmpty(g.geom)`,
    values,
  );
}

/**
 * Gives each staged precinct the county it overlaps most, then inserts it, dissolving parts that share a key.
 * Returns the number of staged parts outside every county (skipped).
 */
async function assignCounties(client: pg.PoolClient): Promise<number> {
  await client.query('CREATE INDEX ON tmp_vtd USING gist (geom)');
  await client.query(`
    UPDATE tmp_vtd s SET county = (
      SELECT c.key FROM boundaries c
      WHERE c.type = 'county' AND c.state = s.state AND ST_Intersects(c.geom, s.geom)
      ORDER BY ST_Area(ST_Intersection(c.geom, s.geom)) DESC, c.key
      LIMIT 1)`);
  const { rows } = await client.query<{ n: number }>('SELECT count(*)::int AS n FROM tmp_vtd WHERE county IS NULL');
  await client.query(`
    INSERT INTO boundaries (type, state, key, code, name, county, source, vintage, geom)
    SELECT 'vtd', state, state || '-V-' || county || '-' || code, code, min(name), county, min(source), min(vintage),
      ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_Union(geom)), 3))
    FROM tmp_vtd WHERE county IS NOT NULL
    GROUP BY state, county, code
    ON CONFLICT (type, key) DO UPDATE SET
      geom = ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_Union(boundaries.geom, EXCLUDED.geom)), 3)),
      updated_at = now()`);
  return rows[0]!.n;
}

async function insertBatch(client: pg.PoolClient, rows: PendingRow[]) {
  if (!rows.length) return;
  const values: unknown[] = [];
  const tuples = rows.map((r, i) => {
    values.push(r.type, r.state, r.key, r.code, r.name, r.county, r.source, r.vintage, r.geojson, r.srid);
    const p = (n: number) => `$${i * COLUMNS + n}`;
    return `(${p(1)}::boundary_type, ${p(2)}, ${p(3)}, ${p(4)}, ${p(5)}, ${p(6)}, ${p(7)}, ${p(8)}, ${p(9)}, ${p(10)}::int)`;
  });
  await client.query(
    `INSERT INTO boundaries (type, state, key, code, name, county, source, vintage, geom)
     SELECT v.type, v.state, v.key, v.code, v.name, v.county, v.source, v.vintage, g.geom
     FROM (VALUES ${tuples.join(', ')}) AS v(type, state, key, code, name, county, source, vintage, gj, srid)
     CROSS JOIN LATERAL (SELECT ${GEOM_FROM_SOURCE} AS geom) g
     WHERE NOT ST_IsEmpty(g.geom)
     ON CONFLICT (type, key) DO UPDATE SET
       geom = ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_Union(boundaries.geom, EXCLUDED.geom)), 3)),
       updated_at = now()`,
    values,
  );
}

export type LoadOptions = {
  /** Limit to these states. National-file types filter their features to them. */
  states?: string[];
  recordChecksums?: boolean;
};

/**
 * Replaces all rows of a type (or of that type in the given states) in one transaction. Every input is downloaded
 * and checksummed first, so a mismatch leaves the table untouched.
 */
export async function loadType(ctx: Context, type: BoundaryType, opts: LoadOptions = {}) {
  if (!BOUNDARY_TYPES.includes(type)) throw new Error(`Unknown type ${type}`);
  const manifest = await readManifest(ctx.manifestPath);
  validateManifest(manifest);
  const states = opts.states?.length ? opts.states : undefined;
  const files = sourceFiles(manifest, type, states);
  if (!files.length) throw new Error(`No ${type} sources${states ? ` for ${states.join(', ')}` : ''} in the manifest`);

  ctx.log(`load ${type}${states ? ` (${states.join(', ')})` : ''}: ${files.length} file(s)`);
  const verified = await fetchVerified(ctx, manifest, files, { record: opts.recordChecksums });

  const client = await ctx.pool.connect();
  const counts = new Map<string, number>();
  try {
    await client.query('BEGIN');
    // Nebraska's chamber is stored as sldu, so its rows are replaced with the sldu load.
    await client.query(
      states ? 'DELETE FROM boundaries WHERE type = $1 AND state = ANY($2)' : 'DELETE FROM boundaries WHERE type = $1',
      states ? [type, states] : [type],
    );
    if (type === 'vtd') {
      await client.query(
        `CREATE TEMP TABLE tmp_vtd (state char(2), code text, name text, county text, source text, vintage text,
           geom geometry(MultiPolygon, 4326)) ON COMMIT DROP`,
      );
    }

    for (const file of files) {
      const { path } = verified.get(file.fileName)!;
      const source = await openFeatures(path, file.layer);
      const where = Object.entries(file.layer.where ?? {});
      const exclude = Object.entries(file.layer.exclude ?? {});
      const prop = (props: Record<string, unknown>, f: string) => String(props[f] ?? '').trim();
      let batch: PendingRow[] = [];
      let staged: PendingRow[] = [];
      let keys = new Set<string>();
      const flush = async () => {
        await insertBatch(client, batch);
        batch = [];
        keys = new Set();
      };
      try {
        for await (const feature of source.features) {
          if (!feature.geometry) continue;
          if (!where.every(([f, allowed]) => allowed.includes(prop(feature.properties, f)))) continue;
          if (exclude.some(([f, dropped]) => dropped.includes(prop(feature.properties, f)))) continue;
          const row = normalizeFeature(file, feature.properties, HOUSE_SEATS);
          if (!row || (states && !states.includes(row.state))) continue;
          if (row.type !== type) throw new Error(`${file.fileName}: ${row.key} maps to ${row.type}, not ${type}`);
          const pending = { ...row, source: file.layer.id, vintage: file.layer.vintage, geojson: JSON.stringify(feature.geometry), srid: source.srid };
          counts.set(row.state, (counts.get(row.state) ?? 0) + 1);
          if (row.key === null) {
            staged.push(pending);
            if (staged.length >= BATCH) {
              await stageBatch(client, staged);
              staged = [];
            }
            continue;
          }
          // A key repeated within one statement can't be merged by ON CONFLICT, so send it in the next batch.
          if (keys.has(row.key)) await flush();
          keys.add(row.key);
          batch.push(pending);
          if (batch.length >= BATCH) await flush();
        }
        await flush();
        await stageBatch(client, staged);
      } finally {
        await source.close();
      }
      ctx.log(`  ${file.fileName} → ${file.layer.id}${source.srid !== 4326 ? ` (reprojected from EPSG:${source.srid})` : ''}`);
    }

    if (type === 'vtd') {
      const outside = await assignCounties(client);
      if (outside) ctx.log(`  skipped ${outside} precinct part(s) outside every county`);
    }

    const loaded = (await getSetting<Record<string, string>>(client, LOADED_FILES_KEY)) ?? {};
    for (const k of Object.keys(loaded)) {
      const [t, st] = k.split('|');
      if (t === type && (!states || st === '*' || states.includes(st!))) delete loaded[k];
    }
    for (const file of files) {
      loaded[`${type}|${file.state ?? '*'}|${file.layer.id}|${file.fileName}`] = verified.get(file.fileName)!.sha256;
    }
    const version = boundariesVersion(loaded);
    await putSetting(client, LOADED_FILES_KEY, loaded, false);
    await putSetting(client, VERSION_KEY, version, true);
    await client.query('COMMIT');

    const { rows } = await client.query<{ n: number }>('SELECT count(*)::int AS n FROM boundaries WHERE type = $1', [type]);
    ctx.log(`  ${type}: ${[...counts.values()].reduce((a, b) => a + b, 0)} features read, ${rows[0]!.n} rows in table; boundaries.version ${version}`);
    return { type, rows: rows[0]!.n, version };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Every type in order. With `states`, national types are still loaded in full. */
export async function loadAll(ctx: Context, opts: LoadOptions = {}) {
  const results = [];
  for (const type of BOUNDARY_TYPES) {
    results.push(await loadType(ctx, type, NATIONAL_TYPES.includes(type) ? { ...opts, states: undefined } : opts));
  }
  return results;
}

/** Downloads and checksums inputs without loading them (for recording checksums in a manifest PR). */
export async function fetchSources(ctx: Context, opts: LoadOptions & { types?: BoundaryType[] } = {}) {
  const manifest = await readManifest(ctx.manifestPath);
  validateManifest(manifest);
  for (const type of opts.types ?? BOUNDARY_TYPES) {
    const files = sourceFiles(manifest, type, NATIONAL_TYPES.includes(type) ? undefined : opts.states);
    ctx.log(`fetch ${type}: ${files.length} file(s)`);
    await fetchVerified(ctx, manifest, files, { record: opts.recordChecksums });
  }
  await fetchVerified(ctx, manifest, [{ url: manifest.zcta.url, fileName: new URL(manifest.zcta.url).pathname.split('/').pop()! }], {
    record: opts.recordChecksums,
  });
}

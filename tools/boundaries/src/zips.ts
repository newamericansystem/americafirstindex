import { ZIP_BOUNDARY_TYPES } from '@afi/shared';
import type { Context } from './context.ts';
import { fetchVerified } from './download.ts';
import { fileNameOf, readManifest, type Layer } from './manifest.ts';
import { openFeatures } from './read.ts';

const BATCH = 200;
/** Shares below this are slivers from boundary misalignment, not real overlap. */
const MIN_SHARE = 0.005;

/**
 * Rebuilds `zip_boundaries` and `zip_codes` from the ZCTA file and the loaded boundaries. With `states`, only ZCTAs
 * touching those states are rebuilt, against those states' boundaries.
 */
export async function buildZips(ctx: Context, opts: { states?: string[]; recordChecksums?: boolean } = {}) {
  const manifest = await readManifest(ctx.manifestPath);
  const { zcta } = manifest;
  const fileName = fileNameOf(zcta.url);
  const verified = await fetchVerified(ctx, manifest, [{ url: zcta.url, fileName }], { record: opts.recordChecksums });
  const layer: Layer = { id: zcta.id, type: 'state', vintage: zcta.vintage, license: '', fields: {} };

  const client = await ctx.pool.connect();
  try {
    await client.query('DROP TABLE IF EXISTS tmp_zcta');
    await client.query(
      'CREATE UNLOGGED TABLE tmp_zcta (zip char(5) PRIMARY KEY, geom geometry(MultiPolygon, 4326) NOT NULL, area double precision)',
    );

    ctx.log(`build-zips: reading ${fileName}`);
    const source = await openFeatures(verified.get(fileName)!.path, layer);
    let batch: { zip: string; geojson: string }[] = [];
    let total = 0;
    const flush = async () => {
      if (!batch.length) return;
      const values = batch.flatMap((r) => [r.zip, r.geojson]);
      const tuples = batch.map((_, i) => `($${i * 2 + 1}, $${i * 2 + 2})`).join(', ');
      await client.query(
        `INSERT INTO tmp_zcta (zip, geom)
         SELECT v.zip, ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SetSRID(ST_Force2D(ST_GeomFromGeoJSON(v.gj)), ${source.srid})), 3))
         FROM (VALUES ${tuples}) AS v(zip, gj)
         ON CONFLICT (zip) DO NOTHING`,
        values,
      );
      total += batch.length;
      batch = [];
    };
    try {
      for await (const f of source.features) {
        const zip = String(f.properties[zcta.fields.zip] ?? '');
        if (!/^\d{5}$/.test(zip) || !f.geometry) continue;
        batch.push({ zip, geojson: JSON.stringify(f.geometry) });
        if (batch.length >= BATCH) await flush();
      }
      await flush();
    } finally {
      await source.close();
    }
    await client.query("DELETE FROM tmp_zcta WHERE ST_IsEmpty(geom) OR GeometryType(geom) <> 'MULTIPOLYGON'");
    await client.query('UPDATE tmp_zcta SET area = ST_Area(geom::geography)');
    await client.query('CREATE INDEX tmp_zcta_gix ON tmp_zcta USING gist (geom)');
    await client.query('ANALYZE tmp_zcta');
    ctx.log(`  ${total} ZCTAs staged`);

    const { rows: stateRows } = await client.query<{ state: string }>(
      `SELECT state FROM boundaries WHERE type = 'state' ${opts.states?.length ? 'AND state = ANY($1)' : ''} ORDER BY state`,
      opts.states?.length ? [opts.states] : [],
    );
    const states = stateRows.map((r) => r.state);
    if (!states.length) throw new Error('No state boundaries loaded; run load --type state first');

    await client.query('BEGIN');
    if (opts.states?.length) {
      const affected = `SELECT z.zip FROM tmp_zcta z JOIN boundaries b
        ON b.type = 'state' AND b.state = ANY($1) AND ST_Intersects(z.geom, b.geom)`;
      await client.query(`DELETE FROM zip_boundaries WHERE zip IN (${affected})`, [states]);
      await client.query(`DELETE FROM zip_codes WHERE zip IN (${affected})`, [states]);
    } else {
      await client.query('DELETE FROM zip_boundaries');
      await client.query('DELETE FROM zip_codes');
    }

    for (const state of states) {
      let n = 0;
      for (const type of ZIP_BOUNDARY_TYPES) {
        const res = await client.query(
          `INSERT INTO zip_boundaries (zip, type, boundary_key, share)
           SELECT zip, $1::boundary_type, key, round(share::numeric, 4) FROM (
             SELECT z.zip, b.key,
               CASE WHEN ST_CoveredBy(z.geom, b.geom) THEN 1
                    ELSE LEAST(1, ST_Area(ST_Intersection(z.geom, b.geom)::geography) / NULLIF(z.area, 0)) END AS share
             FROM tmp_zcta z
             JOIN boundaries b ON b.type = $1::boundary_type AND b.state = $2 AND ST_Intersects(z.geom, b.geom)
           ) s
           WHERE share >= ${MIN_SHARE}
           ON CONFLICT (zip, type, boundary_key) DO UPDATE SET share = EXCLUDED.share`,
          [type, state],
        );
        n += res.rowCount ?? 0;
      }
      ctx.log(`  ${state}: ${n} zip/boundary pairs`);
    }

    const codes = await client.query(
      `INSERT INTO zip_codes (zip, state, centroid, geom)
       SELECT DISTINCT ON (zb.zip) zb.zip, b.state, ST_PointOnSurface(z.geom),
         ST_Multi(ST_CollectionExtract(ST_MakeValid(ST_SimplifyPreserveTopology(z.geom, 0.0005)), 3))
       FROM zip_boundaries zb
       JOIN boundaries b ON b.type = 'state' AND b.key = zb.boundary_key
       JOIN tmp_zcta z ON z.zip = zb.zip
       WHERE zb.type = 'state' AND zb.zip IN (SELECT zip FROM tmp_zcta)
       ORDER BY zb.zip, zb.share DESC
       ON CONFLICT (zip) DO UPDATE SET state = EXCLUDED.state, centroid = EXCLUDED.centroid, geom = EXCLUDED.geom`,
    );
    await client.query('COMMIT');
    ctx.log(`  zip_codes: ${codes.rowCount} written`);
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    await client.query('DROP TABLE IF EXISTS tmp_zcta').catch(() => {});
    client.release();
  }
}

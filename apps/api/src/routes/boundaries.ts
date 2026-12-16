import type { FastifyPluginAsync } from 'fastify';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { BOUNDARY_TYPES, type BoundaryType } from '@afi/shared';
import { badRequest, notFound } from '../lib/http-errors.ts';

const CACHE_ENTRIES = 500;
const ONE_DAY = 'public, max-age=86400';
const IMMUTABLE = 'public, max-age=31536000, immutable';

/** Simplification tolerance in degrees, by type: enough to draw one boundary, small enough to stay exact at its zoom. */
const TOLERANCE: Record<BoundaryType, number> = {
  state: 0.01,
  cd: 0.001,
  county: 0.001,
  sldu: 0.0005,
  sldl: 0.0005,
  vtd: 0.00005,
};

const type = z.enum(BOUNDARY_TYPES);
const ListQuery = z.object({
  type,
  state: z.string().regex(/^[A-Z]{2}$/).optional(),
  county: z.string().regex(/^\d{5}$/).optional(),
});
const OneParams = z.object({ type, key: z.string().min(1).max(40) });
const OneQuery = z.object({ v: z.string().max(40).optional() });

type BoundaryFeature = {
  type: BoundaryType;
  key: string;
  name: string;
  state: string;
  vintage: string;
  bbox: [number, number, number, number];
  geometry: unknown;
};

const boundaries: FastifyPluginAsync = async (app) => {
  const cache = new Map<string, BoundaryFeature>();

  app.get('/v1/boundaries', async (req, reply) => {
    const q = ListQuery.parse(req.query);
    if (q.type === 'vtd' && !q.county) throw badRequest('type=vtd requires county');
    const { rows } = await app.db.execute<{ type: BoundaryType; key: string; code: string; name: string; state: string }>(sql`
      SELECT type, key, code, name, state
      FROM boundaries
      WHERE type = ${q.type}
        ${q.state ? sql`AND state = ${q.state}` : sql``}
        ${q.county ? sql`AND county = ${q.county}` : sql``}
      ORDER BY state, CASE WHEN code ~ '^\\d+$' THEN lpad(code, 8, '0') ELSE code END, key`);
    reply.header('cache-control', ONE_DAY);
    return { boundaries: rows };
  });

  app.get('/v1/boundaries/:type/:key', async (req, reply) => {
    const { type: t, key } = OneParams.parse(req.params);
    const { v } = OneQuery.parse(req.query);
    const version = await app.lookup.boundariesVersion();
    const cacheKey = `${version}|${t}|${key}`;
    let feature = cache.get(cacheKey);
    if (feature) {
      cache.delete(cacheKey);
      cache.set(cacheKey, feature);
    } else {
      const { rows } = await app.db.execute<Omit<BoundaryFeature, 'bbox' | 'geometry'> & {
        geojson: string;
        xmin: number;
        ymin: number;
        xmax: number;
        ymax: number;
      }>(sql`
        SELECT type, key, name, state, vintage,
          ST_AsGeoJSON(ST_Multi(ST_SimplifyPreserveTopology(geom, ${TOLERANCE[t]})), 6) AS geojson,
          ST_XMin(geom)::float8 AS xmin, ST_YMin(geom)::float8 AS ymin, ST_XMax(geom)::float8 AS xmax, ST_YMax(geom)::float8 AS ymax
        FROM boundaries WHERE type = ${t} AND key = ${key}`);
      const r = rows[0];
      if (!r) throw notFound(`No ${t} boundary ${key}`);
      const round = (n: number) => Math.round(n * 1e5) / 1e5;
      feature = {
        type: r.type,
        key: r.key,
        name: r.name,
        state: r.state,
        vintage: r.vintage,
        bbox: [round(r.xmin), round(r.ymin), round(r.xmax), round(r.ymax)],
        geometry: JSON.parse(r.geojson),
      };
      cache.set(cacheKey, feature);
      if (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
    }
    reply.header('cache-control', v && v === version ? IMMUTABLE : ONE_DAY);
    return feature;
  });
};

export default boundaries;

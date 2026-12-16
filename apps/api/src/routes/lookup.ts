import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { HttpError } from '../lib/http-errors.ts';
import type { LookupResult } from '../services/lookup.ts';

const CACHE_ENTRIES = 500;
const zip = z.string().regex(/^\d{5}$/, 'zip must be 5 digits');
const cdKey = z.string().regex(/^[A-Z]{2}-\d{1,2}$/);

const ZipParams = z.object({ zip });
const ZipQuery = z.object({ selectedCdKey: cdKey.optional() });

const LookupBody = z.union([
  z.object({ zip, selectedCdKey: cdKey.optional() }).strict(),
  z
    .object({
      address: z
        .object({
          line1: z.string().trim().min(1).max(100),
          city: z.string().trim().max(100).optional(),
          state: z.string().trim().length(2).toUpperCase().optional(),
          zip,
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      point: z.object({ lon: z.number().min(-180).max(180), lat: z.number().min(-90).max(90) }).strict(),
    })
    .strict(),
]);

/** Least-recently-used cache of zip lookups, keyed by boundaries version so a reload invalidates it. */
function lru<T>(max: number) {
  const map = new Map<string, T>();
  return {
    get(key: string): T | undefined {
      const v = map.get(key);
      if (v !== undefined) {
        map.delete(key);
        map.set(key, v);
      }
      return v;
    },
    set(key: string, value: T) {
      map.delete(key);
      map.set(key, value);
      if (map.size > max) map.delete(map.keys().next().value!);
    },
  };
}

/** Address and device lookups call a paid geocoder or carry precise input; zip lookups are not limited here. */
const isGeoBody = (req: FastifyRequest) => {
  const body = req.body as Record<string, unknown> | undefined;
  return !!body && typeof body === 'object' && ('address' in body || 'point' in body);
};

const lookup: FastifyPluginAsync = async (app) => {
  const zipCache = lru<LookupResult>(CACHE_ENTRIES);

  async function cachedZip(zipCode: string, selectedCdKey?: string): Promise<LookupResult> {
    const key = `${await app.lookup.boundariesVersion()}|${zipCode}|${selectedCdKey ?? ''}`;
    const hit = zipCache.get(key);
    if (hit) return hit;
    const result = await app.lookup.lookupByZip(zipCode, selectedCdKey);
    zipCache.set(key, result);
    return result;
  }

  app.get('/v1/lookup/zip/:zip', async (req, reply) => {
    const { zip: zipCode } = ZipParams.parse(req.params);
    const { selectedCdKey } = ZipQuery.parse(req.query);
    const result = await cachedZip(zipCode, selectedCdKey);
    reply.header('cache-control', 'public, max-age=86400');
    return result;
  });

  // createRateLimit, not app.rateLimit(): the global limiter marks each request as limited, and route handlers
  // from app.rateLimit() then skip it. The body is only parsed by preHandler, so zip lookups can be exempted here.
  const limits = [
    app.createRateLimit({ max: 20, timeWindow: '1 minute', keyGenerator: (req) => `lookup-min:${req.ip}` }),
    app.createRateLimit({ max: 200, timeWindow: '1 day', keyGenerator: (req) => `lookup-day:${req.ip}` }),
  ];
  const limitGeoLookups = async (req: FastifyRequest, reply: FastifyReply) => {
    if (!isGeoBody(req)) return;
    for (const limit of limits) {
      const result = await limit(req);
      if (!result.isAllowed && result.isExceeded) {
        reply.header('retry-after', result.ttlInSeconds);
        throw new HttpError(429, 'rate_limited', `Too many lookups; retry in ${result.ttlInSeconds} seconds`);
      }
    }
  };

  app.post('/v1/lookup', { preHandler: limitGeoLookups }, async (req, reply) => {
    const body = LookupBody.parse(req.body);
    reply.header('cache-control', 'no-store');
    if ('address' in body) return app.lookup.lookupByAddress(body.address);
    if ('point' in body) return app.lookup.lookupByDevice(body.point.lon, body.point.lat);
    return cachedZip(body.zip, body.selectedCdKey);
  });
};

export default lookup;

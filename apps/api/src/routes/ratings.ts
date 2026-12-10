import type { FastifyPluginAsync } from 'fastify';
import { and, asc, eq, type SQL } from 'drizzle-orm';
import { ratingPeriods, ratings } from '@afi/db';
import { parseDistKey } from '@afi/shared';
import { badRequest } from '../lib/http-errors.ts';
import { bioguideIdParam } from '../lib/params.ts';
import { currentPeriod, toNumber } from '../services/ratings.ts';

type RatingRow = typeof ratings.$inferSelect;

function scores(r: RatingRow) {
  return {
    role: r.roleLabel,
    final: toNumber(r.final),
    immigration: r.immigration,
    economy: r.economy,
    social: r.social,
    foreign: r.foreign,
    aggregate: toNumber(r.aggregate),
    adjustment: toNumber(r.adjustment),
    bioguideId: r.bioguideId,
  };
}

const ratingRoutes: FastifyPluginAsync = async (app) => {
  async function history(where: SQL) {
    const rows = await app.db
      .select({ period: ratingPeriods, rating: ratings })
      .from(ratings)
      .innerJoin(ratingPeriods, eq(ratingPeriods.id, ratings.periodId))
      .where(and(eq(ratingPeriods.chamber, 'house'), eq(ratingPeriods.status, 'published'), where))
      .orderBy(asc(ratingPeriods.publishedAt));
    return rows.map(({ period, rating }) => ({
      periodId: period.id,
      label: period.label,
      publishedAt: period.publishedAt,
      distKey: rating.distKey,
      ...scores(rating),
    }));
  }

  app.get('/v1/ratings/house', async (req, reply) => {
    reply.header('cache-control', 'public, max-age=300');
    const period = await currentPeriod(app.db, 'house');
    if (!period) return { period: null, ratings: {} };

    const etag = `"${period.id}"`;
    reply.header('etag', etag);
    if (req.headers['if-none-match'] === etag) return reply.code(304).send();

    const rows = await app.db.select().from(ratings).where(eq(ratings.periodId, period.id));
    return {
      period: { id: period.id, label: period.label, publishedAt: period.publishedAt },
      ratings: Object.fromEntries(rows.map((r) => [r.distKey, scores(r)])),
    };
  });

  app.get<{ Params: { distKey: string } }>('/v1/ratings/house/:distKey/history', async (req, reply) => {
    const dist = parseDistKey(req.params.distKey);
    if (!dist) throw badRequest('Invalid district key');
    reply.header('cache-control', 'public, max-age=300');
    return history(eq(ratings.distKey, `${dist.state}-${dist.district}`));
  });

  app.get<{ Params: { bioguideId: string } }>('/v1/ratings/members/:bioguideId/history', async (req, reply) => {
    const id = bioguideIdParam(req.params.bioguideId);
    reply.header('cache-control', 'public, max-age=300');
    return history(eq(ratings.bioguideId, id));
  });
};

export default ratingRoutes;

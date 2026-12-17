import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { and, asc, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { endorsements, members } from '@afi/db';

type RaceStatus = (typeof endorsements.$inferSelect)['raceStatus'];

/** The map UI only knows "active" and "won"; `raceStatus` carries the full value. */
function uiStatus(s: RaceStatus): 'active' | 'won' | null {
  if (s === 'active') return 'active';
  if (s === 'won_primary' || s === 'won_general') return 'won';
  return null;
}

type EndorsementRow = typeof endorsements.$inferSelect;

/** The public endorsement card; `bioguideId` is the House seat's current member, derived at read time. */
export function toPublicEndorsement(app: FastifyInstance, e: EndorsementRow, incumbentId: string | null) {
  return {
    id: e.id,
    officeLevel: e.officeLevel,
    state: e.state,
    district: e.district,
    distKey: e.distKey,
    electionCycle: e.electionCycle,
    name: e.candidateName,
    party: e.party,
    role: e.roleLabel,
    bio: e.bio,
    status: uiStatus(e.raceStatus),
    raceStatus: e.raceStatus,
    bioguideId: incumbentId,
    imageUrl: e.photoPath && app.media ? app.media.urlFor(e.photoPath) : null,
    photoAlt: e.photoAlt,
    websiteUrl: e.websiteUrl,
    donateUrl: e.donateUrl,
    volunteerUrl: e.volunteerUrl,
  };
}

const Query = z.object({
  cycle: z.coerce.number().int().min(2000).max(2100).optional(),
});

const endorsementRoutes: FastifyPluginAsync = async (app) => {
  app.get('/v1/endorsements', async (req, reply) => {
    const { cycle } = Query.parse(req.query);
    const rows = await app.db
      .select({ e: endorsements, incumbentId: members.bioguideId })
      .from(endorsements)
      // The incumbent is whoever holds the seat now; a vacant seat or a non-House office has none.
      .leftJoin(
        members,
        and(
          eq(endorsements.officeLevel, 'us_house'),
          eq(members.distKey, endorsements.distKey),
          eq(members.isCurrent, true),
          eq(members.chamber, 'house'),
        ),
      )
      .where(and(eq(endorsements.status, 'published'), cycle ? eq(endorsements.electionCycle, cycle) : undefined))
      .orderBy(desc(endorsements.electionCycle), asc(endorsements.sortOrder), asc(endorsements.candidateName));

    reply.header('cache-control', 'public, max-age=300');
    return rows.map(({ e, incumbentId }) => toPublicEndorsement(app, e, incumbentId));
  });
};

export default endorsementRoutes;

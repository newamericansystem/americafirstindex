import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, count, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { ldaContributions, ldaRegistrants, members } from '@afi/db';
import { LdaMatchAction, LdaMatchListQuery } from '@afi/shared/schemas';
import { audit, diffObjects } from '../../lib/audit.ts';
import { badRequest, conflict, notFound } from '../../lib/http-errors.ts';
import { adminActor, requireRole } from '../../plugins/admin-auth.ts';

const IdParams = z.object({ id: z.uuid() });
const actorLabel = (req: FastifyRequest) => req.admin!.email ?? req.admin!.id;

/**
 * `/v1/admin/lda/matches` (Editor): the review queue for LD-203 contributions. Only approved matches are shown
 * publicly; every decision is audited.
 */
const ldaAdminRoutes: FastifyPluginAsync = async (app) => {
  const editor = requireRole('Editor');

  app.get('/lda/matches', editor, async (req) => {
    const { status, q, limit, cursor } = LdaMatchListQuery.parse(req.query);
    const like = q ? `%${q.replace(/[%_\\]/g, '')}%` : null;
    const where = and(
      eq(ldaContributions.matchStatus, status),
      eq(ldaContributions.superseded, false),
      like
        ? or(
            ilike(ldaContributions.payeeName, like),
            ilike(ldaContributions.honoreeName, like),
            ilike(ldaContributions.contributorName, like),
            ilike(ldaRegistrants.name, like),
          )
        : undefined,
    );
    const rows = await app.db
      .select({
        contribution: ldaContributions,
        registrantName: ldaRegistrants.name,
        memberName: members.fullName,
        memberState: members.state,
        memberChamber: members.chamber,
      })
      .from(ldaContributions)
      .leftJoin(ldaRegistrants, eq(ldaRegistrants.id, ldaContributions.registrantId))
      .leftJoin(members, eq(members.bioguideId, ldaContributions.bioguideId))
      .where(
        and(
          where,
          cursor
            ? sql`(coalesce(${ldaContributions.date}, '0001-01-01'), ${ldaContributions.id})
                < (SELECT coalesce(date, '0001-01-01'), id FROM lda_contributions WHERE id = ${cursor})`
            : undefined,
        ),
      )
      .orderBy(sql`coalesce(${ldaContributions.date}, '0001-01-01') DESC`, desc(ldaContributions.id))
      .limit(limit + 1);
    const [total] = await app.db
      .select({ n: count() })
      .from(ldaContributions)
      .leftJoin(ldaRegistrants, eq(ldaRegistrants.id, ldaContributions.registrantId))
      .where(where);
    const page = rows.slice(0, limit);
    return {
      total: total?.n ?? 0,
      items: page.map((r) => ({
        ...r.contribution,
        registrantName: r.registrantName,
        member: r.contribution.bioguideId
          ? { bioguideId: r.contribution.bioguideId, name: r.memberName, state: r.memberState, chamber: r.memberChamber }
          : null,
      })),
      nextCursor: rows.length > limit ? page.at(-1)!.contribution.id : null,
    };
  });

  app.post<{ Params: { id: string } }>('/lda/matches/:id', editor, async (req) => {
    const { id } = IdParams.parse(req.params);
    const input = LdaMatchAction.parse(req.body);
    return app.db.transaction(async (tx) => {
      const [before] = await tx.select().from(ldaContributions).where(eq(ldaContributions.id, id)).for('update').limit(1);
      if (!before) throw notFound('Contribution not found');
      if (before.matchStatus !== input.expectedStatus) {
        throw conflict('Someone else reviewed this contribution since you loaded it. Reload the queue.');
      }
      const reviewed = { reviewedBy: actorLabel(req), reviewedAt: new Date(), updatedAt: new Date() };
      let set: Partial<typeof ldaContributions.$inferInsert>;
      switch (input.action) {
        case 'approve':
          if (!before.bioguideId) throw badRequest('There is no suggested member to approve; assign one instead');
          set = { matchStatus: 'approved', matchMethod: before.matchMethod ?? 'staff', ...reviewed };
          break;
        case 'reject':
          set = { matchStatus: 'rejected', matchMethod: 'staff', ...reviewed };
          break;
        case 'reset':
          set = { matchStatus: 'unmatched', matchMethod: null, bioguideId: null, ...reviewed };
          break;
        case 'assign': {
          const [member] = await tx.select({ id: members.bioguideId }).from(members).where(eq(members.bioguideId, input.bioguideId)).limit(1);
          if (!member) throw badRequest(`Unknown member ${input.bioguideId}`);
          set = { bioguideId: input.bioguideId, matchStatus: 'approved', matchMethod: 'staff', ...reviewed };
          break;
        }
      }
      const [after] = await tx.update(ldaContributions).set(set).where(eq(ldaContributions.id, id)).returning();
      await audit(tx, {
        actor: adminActor(req),
        action: `lda_match.${input.action}`,
        entity: 'lda_contribution',
        entityId: id,
        diff: diffObjects(before, after!, ['createdAt', 'updatedAt', 'reviewedAt', 'reviewedBy']),
      });
      return after!;
    });
  });
};

export default ldaAdminRoutes;

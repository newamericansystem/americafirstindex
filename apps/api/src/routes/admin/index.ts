import type { FastifyPluginAsync } from 'fastify';
import multipart from '@fastify/multipart';
import { and, count, desc, eq } from 'drizzle-orm';
import { auditLog, endorsements, ldaContributions, ratingPeriods } from '@afi/db';
import adminAuth, { hasRole, requireRole, type AdminTokenVerifier } from '../../plugins/admin-auth.ts';
import { currentPeriod } from '../../services/ratings.ts';
import endorsementAdminRoutes from './endorsements.ts';
import ratingAdminRoutes from './ratings.ts';
import auditAdminRoutes from './audit.ts';
import userAdminRoutes from './users.ts';
import localOfficialAdminRoutes from './local-officials.ts';
import trackedBillAdminRoutes from './tracked-bills.ts';
import ldaAdminRoutes from './lda.ts';
import electionAdminRoutes from './elections.ts';
import emailAdminRoutes from './email.ts';

/** Everything under `/v1/admin`: bearer-token auth, role checks, no caching, no cookies. */
const adminRoutes: FastifyPluginAsync<{ verify: AdminTokenVerifier | null }> = async (app, { verify }) => {
  await app.register(adminAuth, { verify });
  await app.register(multipart);

  app.get('/me', requireRole(), async (req) => req.admin);

  /** Counts for the admin home page; recent activity only for Admins (the audit log is theirs). */
  app.get('/dashboard', requireRole(), async (req) => {
    const byStatus = await app.db
      .select({ status: endorsements.status, n: count() })
      .from(endorsements)
      .groupBy(endorsements.status);
    const [drafts] = await app.db
      .select({ n: count() })
      .from(ratingPeriods)
      .where(eq(ratingPeriods.status, 'draft'));
    const [suggested] = await app.db
      .select({ n: count() })
      .from(ldaContributions)
      .where(and(eq(ldaContributions.matchStatus, 'suggested'), eq(ldaContributions.superseded, false)));
    const current = await currentPeriod(app.db, 'house');
    const recent = hasRole(req.admin!, ['Admin'])
      ? await app.db.select().from(auditLog).orderBy(desc(auditLog.createdAt), desc(auditLog.id)).limit(10)
      : null;
    return {
      endorsements: Object.fromEntries(byStatus.map((r) => [r.status, r.n])),
      ratings: {
        current: current ? { id: current.id, label: current.label, publishedAt: current.publishedAt } : null,
        drafts: drafts?.n ?? 0,
      },
      ldaSuggested: suggested?.n ?? 0,
      recentActivity: recent,
    };
  });

  await app.register(endorsementAdminRoutes);
  await app.register(ratingAdminRoutes);
  await app.register(auditAdminRoutes);
  await app.register(userAdminRoutes);
  await app.register(localOfficialAdminRoutes);
  await app.register(trackedBillAdminRoutes);
  await app.register(ldaAdminRoutes);
  await app.register(electionAdminRoutes);
  await app.register(emailAdminRoutes);
};

export default adminRoutes;

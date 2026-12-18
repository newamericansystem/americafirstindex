import type { FastifyPluginAsync } from 'fastify';
import { and, count, desc, eq, gte, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { emailMessages, emailSuppressions } from '@afi/db';
import { addDays } from '@afi/shared';
import { EmailMessagesQuery, EmailStatsQuery } from '@afi/shared/schemas';
import { audit } from '../../lib/audit.ts';
import { emailHash } from '../../lib/hash.ts';
import { badRequest, notFound } from '../../lib/http-errors.ts';
import { adminActor, requireRole } from '../../plugins/admin-auth.ts';

const HashParams = z.object({ hash: z.string().regex(/^[0-9a-f]{64}$/) });
const SuppressionQuery = z.object({ email: z.string().trim().min(3).max(320) });

/** `/v1/admin/email/*` (Mailer or Admin): the email log, delivery stats and suppressions. */
const emailAdminRoutes: FastifyPluginAsync = async (app) => {
  const mailer = requireRole('Mailer', 'Admin');

  app.get('/email/messages', mailer, async (req) => {
    const { status, category, campaignId, email, limit, cursor } = EmailMessagesQuery.parse(req.query);
    const rows = await app.db
      .select({
        id: emailMessages.id,
        userId: emailMessages.userId,
        toEmail: emailMessages.toEmail,
        category: emailMessages.category,
        template: emailMessages.template,
        campaignId: emailMessages.campaignId,
        status: emailMessages.status,
        providerMessageId: emailMessages.providerMessageId,
        error: emailMessages.error,
        attempts: emailMessages.attempts,
        sentAt: emailMessages.sentAt,
        createdAt: emailMessages.createdAt,
        updatedAt: emailMessages.updatedAt,
      })
      .from(emailMessages)
      .where(
        and(
          status ? eq(emailMessages.status, status) : undefined,
          category ? eq(emailMessages.category, category) : undefined,
          campaignId ? eq(emailMessages.campaignId, campaignId) : undefined,
          email ? eq(emailMessages.toEmail, email) : undefined,
          cursor
            ? sql`(${emailMessages.createdAt}, ${emailMessages.id}) < (SELECT created_at, id FROM email_messages WHERE id = ${cursor})`
            : undefined,
        ),
      )
      .orderBy(desc(emailMessages.createdAt), desc(emailMessages.id))
      .limit(limit + 1);
    const items = rows.slice(0, limit);
    return { items, nextCursor: rows.length > limit ? items.at(-1)!.id : null };
  });

  /** Counts by status and category for messages created in [from, to] (dates inclusive; default the last 30 days). */
  app.get('/email/stats', mailer, async (req) => {
    const q = EmailStatsQuery.parse(req.query);
    const to = q.to ?? new Date().toISOString().slice(0, 10);
    const from = q.from ?? addDays(to, -30);
    if (from > to) throw badRequest('`from` must be on or before `to`');
    const rows = await app.db
      .select({ status: emailMessages.status, category: emailMessages.category, n: count() })
      .from(emailMessages)
      .where(and(gte(emailMessages.createdAt, new Date(`${from}T00:00:00Z`)), lt(emailMessages.createdAt, new Date(`${addDays(to, 1)}T00:00:00Z`))))
      .groupBy(emailMessages.status, emailMessages.category);
    const byStatus: Record<string, number> = {};
    const byCategory: Record<string, Record<string, number>> = {};
    for (const r of rows) {
      byStatus[r.status] = (byStatus[r.status] ?? 0) + r.n;
      (byCategory[r.category] ??= {})[r.status] = r.n;
    }
    return { from, to, byStatus, byCategory, total: rows.reduce((a, r) => a + r.n, 0) };
  });

  /** Looks an address up by its hash; addresses themselves are never stored in suppressions. */
  app.get('/email/suppressions', mailer, async (req) => {
    const { email } = SuppressionQuery.parse(req.query);
    const hash = emailHash(email);
    const [row] = await app.db.select().from(emailSuppressions).where(eq(emailSuppressions.emailHash, hash)).limit(1);
    return { emailHash: hash, suppression: row ?? null };
  });

  /** Admin only. Refuses complaints: someone who reported us as spam is never emailed again. */
  app.delete('/email/suppressions/:hash', requireRole('Admin'), async (req, reply) => {
    const { hash } = HashParams.parse(req.params);
    await app.db.transaction(async (tx) => {
      const [row] = await tx.select().from(emailSuppressions).where(eq(emailSuppressions.emailHash, hash)).for('update').limit(1);
      if (!row) throw notFound('No suppression for that address');
      if (row.reason === 'complaint') throw badRequest('Spam complaints cannot be removed');
      await tx.delete(emailSuppressions).where(eq(emailSuppressions.emailHash, hash));
      await audit(tx, { actor: adminActor(req), action: 'email.suppression.delete', entity: 'email_suppression', entityId: hash, diff: { reason: row.reason }, ip: req.ip });
    });
    reply.code(204);
  });
};

export default emailAdminRoutes;

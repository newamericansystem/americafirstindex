import type { FastifyPluginAsync } from 'fastify';
import { and, count, desc, eq, ilike, isNotNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { users } from '@afi/db';
import { AdminUsersQuery } from '@afi/shared/schemas';
import { adminActor, requireRole } from '../../plugins/admin-auth.ts';
import { audit } from '../../lib/audit.ts';
import { HttpError, notFound } from '../../lib/http-errors.ts';
import { deleteUser } from '../../services/accounts.ts';

const PAGE_SIZE = 50;
const BREAKDOWN_LIMIT = 100;

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);
const IdParams = z.object({ id: z.uuid() });

const userAdminRoutes: FastifyPluginAsync = async (app) => {
  /** Totals and breakdowns across all subscribers (not the filtered page). */
  async function counts() {
    const [totals] = await app.db
      .select({
        total: count(),
        active: sql<number>`count(*) FILTER (WHERE ${users.status} = 'active')::int`,
        pending: sql<number>`count(*) FILTER (WHERE ${users.status} = 'pending')::int`,
        withPrecinct: sql<number>`count(*) FILTER (WHERE ${users.vtdKey} IS NOT NULL)::int`,
      })
      .from(users);
    const byState = await app.db
      .select({ state: sql<string>`trim(${users.state})`, n: count() })
      .from(users)
      .where(isNotNull(users.state))
      .groupBy(users.state)
      .orderBy(desc(count()), users.state);
    const byCd = await app.db
      .select({ cdKey: users.cdKey, n: count() })
      .from(users)
      .where(isNotNull(users.cdKey))
      .groupBy(users.cdKey)
      .orderBy(desc(count()), users.cdKey)
      .limit(BREAKDOWN_LIMIT);
    const srcExpr = sql<string | null>`${users.signupSource}->>'src'`;
    const bySrc = await app.db
      .select({ src: srcExpr, n: count() })
      .from(users)
      .where(sql`${srcExpr} IS NOT NULL`)
      .groupBy(srcExpr)
      .orderBy(desc(count()))
      .limit(BREAKDOWN_LIMIT);
    return { ...totals!, byState, byCd, bySrc };
  }

  app.get('/users', requireRole('Admin'), async (req) => {
    const q = AdminUsersQuery.parse(req.query);
    const rows = await app.db
      .select({
        id: users.id,
        email: users.email,
        firstName: users.firstName,
        status: users.status,
        zip: users.zip,
        state: sql<string | null>`trim(${users.state})`,
        cdKey: users.cdKey,
        vtdKey: users.vtdKey,
        locationPrecision: users.locationPrecision,
        needsReconfirm: users.needsReconfirm,
        signupSource: users.signupSource,
        emailVerifiedAt: users.emailVerifiedAt,
        lastLoginAt: users.lastLoginAt,
        createdAt: users.createdAt,
      })
      .from(users)
      .where(
        and(
          q.email ? ilike(users.email, `%${escapeLike(q.email)}%`) : undefined,
          q.state ? eq(users.state, q.state) : undefined,
          q.cdKey ? eq(users.cdKey, q.cdKey) : undefined,
          q.status ? eq(users.status, q.status) : undefined,
          q.cursor ? sql`(${users.createdAt}, ${users.id}) < (SELECT created_at, id FROM users WHERE id = ${q.cursor})` : undefined,
        ),
      )
      .orderBy(desc(users.createdAt), desc(users.id))
      .limit(PAGE_SIZE + 1);
    const page = rows.slice(0, PAGE_SIZE);
    return {
      items: page,
      nextCursor: rows.length > PAGE_SIZE ? page.at(-1)!.id : null,
      counts: q.cursor ? undefined : await counts(),
    };
  });

  app.delete('/users/:id', requireRole('Admin'), async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    const email = await deleteUser(app.db, id, adminActor(req), req.ip);
    if (!email) throw notFound('No such user');
    await app.mailer.sendAccountDeleted(email);
    return reply.code(204).send();
  });

  app.post('/maintenance/reresolve-users', requireRole('Admin'), async (req, reply) => {
    if (!app.maintenanceQueue) throw new HttpError(503, 'queue_unavailable', 'No storage queue is configured for this environment');
    await app.maintenanceQueue.enqueue('reresolveUsers');
    await audit(app.db, { actor: adminActor(req), action: 'maintenance.enqueue', entity: 'maintenance', entityId: 'reresolveUsers', ip: req.ip });
    return reply.code(202).send({ status: 'queued' });
  });
};

export default userAdminRoutes;

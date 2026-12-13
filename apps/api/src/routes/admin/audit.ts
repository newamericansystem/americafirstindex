import type { FastifyPluginAsync } from 'fastify';
import { and, desc, eq, ilike, or, sql } from 'drizzle-orm';
import { auditLog } from '@afi/db';
import { AuditQuery } from '@afi/shared/schemas';
import { requireRole } from '../../plugins/admin-auth.ts';

const PAGE_SIZE = 50;

const escapeLike = (s: string) => s.replace(/[\\%_]/g, (c) => `\\${c}`);

const auditAdminRoutes: FastifyPluginAsync = async (app) => {
  app.get('/audit', requireRole('Admin'), async (req) => {
    const { entity, entityId, actor, cursor } = AuditQuery.parse(req.query);
    const rows = await app.db
      .select()
      .from(auditLog)
      .where(
        and(
          entity ? eq(auditLog.entity, entity) : undefined,
          entityId ? eq(auditLog.entityId, entityId) : undefined,
          actor ? or(ilike(auditLog.actorEmail, `%${escapeLike(actor)}%`), eq(auditLog.actorId, actor)) : undefined,
          cursor
            ? sql`(${auditLog.createdAt}, ${auditLog.id}) < (SELECT created_at, id FROM audit_log WHERE id = ${cursor})`
            : undefined,
        ),
      )
      .orderBy(desc(auditLog.createdAt), desc(auditLog.id))
      .limit(PAGE_SIZE + 1);
    const page = rows.slice(0, PAGE_SIZE);
    return { items: page, nextCursor: rows.length > PAGE_SIZE ? page.at(-1)!.id : null };
  });
};

export default auditAdminRoutes;

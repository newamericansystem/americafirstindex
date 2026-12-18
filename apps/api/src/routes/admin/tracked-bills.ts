import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, asc, eq, ilike, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { bills, trackedBills } from '@afi/db';
import { refreshFederalBill } from '@afi/congress';
import { refreshStateBill } from '@afi/openstates';
import { federalBillId, parseBillReferences, parseFederalBillId } from '@afi/shared';
import { BillSearchQuery, TrackedBillCreate, TrackedBillListQuery, TrackedBillPatch } from '@afi/shared/schemas';
import { audit, diffObjects, type DbOrTx } from '../../lib/audit.ts';
import { badRequest, conflict, notFound } from '../../lib/http-errors.ts';
import { adminActor, requireRole } from '../../plugins/admin-auth.ts';
import { billResponse } from '../../services/bills.ts';

type TrackedBill = typeof trackedBills.$inferSelect;
type Bill = typeof bills.$inferSelect;

const IdParams = z.object({ id: z.uuid() });
const UPSTREAM_TIMEOUT_MS = 10_000;

const actorLabel = (req: FastifyRequest) => req.admin!.email ?? req.admin!.id;
const toItem = (t: TrackedBill, b: Bill) => ({ ...t, issueTags: t.issueTags ?? [], bill: billResponse(b) });

async function lockTracked(tx: DbOrTx, id: string): Promise<TrackedBill> {
  const [row] = await tx.select().from(trackedBills).where(eq(trackedBills.id, id)).for('update').limit(1);
  if (!row) throw notFound('Tracked bill not found');
  return row;
}

/** "HB 5", "hb5", "H.B. 5" → "HB 5": Open States identifiers are uppercase letters, a space, then the number. */
export function normalizeStateIdentifier(q: string): string | null {
  const m = /^([A-Za-z.\s]{1,12}?)\s*(\d{1,6})$/.exec(q.trim());
  if (!m) return null;
  const letters = m[1]!.replace(/[.\s]/g, '').toUpperCase();
  return letters ? `${letters} ${m[2]}` : null;
}

/**
 * `/v1/admin/tracked-bills` (Editor): bills staff track, with a plain-language summary and the organization's own
 * position. Step 6 conventions: audited writes, optimistic concurrency on PATCH, draft → published → archived.
 */
const trackedBillAdminRoutes: FastifyPluginAsync = async (app) => {
  const editor = requireRole('Editor');

  /** Local bills by identifier or title; a federal identifier or a state identifier with `session` is fetched when missing. */
  app.get('/bills/search', editor, async (req) => {
    const { q, jurisdiction, session, limit } = BillSearchQuery.parse(req.query);
    const tracked = sql<string | null>`(SELECT t.id FROM tracked_bills t WHERE t.bill_id = "bills"."id")`;
    const search = async () =>
      app.db
        .select({ bill: bills, trackedId: tracked })
        .from(bills)
        .where(
          and(
            eq(bills.jurisdiction, jurisdiction),
            session ? eq(bills.session, session) : undefined,
            or(
              ilike(sql`regexp_replace(${bills.identifier}, '[.\\s]', '', 'g')`, `%${q.replace(/[.\s%_\\]/g, '')}%`),
              ilike(bills.title, `%${q.replace(/[%_\\]/g, (c) => `\\${c}`)}%`),
            ),
          ),
        )
        .orderBy(sql`${bills.latestActionDate} DESC NULLS LAST`, asc(bills.id))
        .limit(limit);

    let rows = await search();
    let fetched = false;
    if (!rows.length) {
      const signal = AbortSignal.timeout(UPSTREAM_TIMEOUT_MS);
      try {
        if (jurisdiction === 'us' && app.congress?.getBill) {
          const [ref] = parseBillReferences(q, new Date().getUTCFullYear());
          const parsed = ref ? parseFederalBillId(ref) : null;
          const congress = session ? Number(session) : parsed?.congress;
          if (parsed && Number.isInteger(congress)) {
            const target = { ...parsed, congress: congress! };
            fetched = await refreshFederalBill(app.db, app.congress, target, { signal });
            const id = federalBillId(target.congress, target.billType, target.billNumber);
            if (fetched) rows = await app.db.select({ bill: bills, trackedId: tracked }).from(bills).where(eq(bills.id, id));
          }
        } else if (jurisdiction !== 'us' && app.openStates && session) {
          const identifier = normalizeStateIdentifier(q);
          if (identifier) {
            const id = await refreshStateBill(app.db, app.openStates, { state: jurisdiction, session, identifier });
            fetched = !!id;
            if (id) rows = await app.db.select({ bill: bills, trackedId: tracked }).from(bills).where(eq(bills.id, id));
          }
        }
      } catch (err) {
        req.log.warn({ error: (err as Error).message, jurisdiction }, 'bill fetch for admin search failed');
      }
    }
    return { items: rows.map((r) => ({ ...billResponse(r.bill), trackedId: r.trackedId })), fetched };
  });

  app.get('/tracked-bills', editor, async (req) => {
    const { status, jurisdiction, q, limit, cursor } = TrackedBillListQuery.parse(req.query);
    const rows = await app.db
      .select({ tracked: trackedBills, bill: bills })
      .from(trackedBills)
      .innerJoin(bills, eq(bills.id, trackedBills.billId))
      .where(
        and(
          status ? eq(trackedBills.status, status) : undefined,
          jurisdiction ? eq(bills.jurisdiction, jurisdiction) : undefined,
          q ? or(ilike(bills.identifier, `%${q.replace(/[%_\\]/g, '')}%`), ilike(bills.title, `%${q.replace(/[%_\\]/g, '')}%`)) : undefined,
          cursor
            ? sql`(${trackedBills.sortOrder}, ${trackedBills.createdAt}, ${trackedBills.id})
                > (SELECT sort_order, created_at, id FROM tracked_bills WHERE id = ${cursor})`
            : undefined,
        ),
      )
      .orderBy(asc(trackedBills.sortOrder), asc(trackedBills.createdAt), asc(trackedBills.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    return { items: page.map((r) => toItem(r.tracked, r.bill)), nextCursor: rows.length > limit ? page.at(-1)!.tracked.id : null };
  });

  app.get<{ Params: { id: string } }>('/tracked-bills/:id', editor, async (req) => {
    const { id } = IdParams.parse(req.params);
    const [row] = await app.db
      .select({ tracked: trackedBills, bill: bills })
      .from(trackedBills)
      .innerJoin(bills, eq(bills.id, trackedBills.billId))
      .where(eq(trackedBills.id, id))
      .limit(1);
    if (!row) throw notFound('Tracked bill not found');
    return toItem(row.tracked, row.bill);
  });

  app.post('/tracked-bills', editor, async (req, reply) => {
    const input = TrackedBillCreate.parse(req.body);
    const created = await app.db.transaction(async (tx) => {
      const [bill] = await tx.select().from(bills).where(eq(bills.id, input.billId)).limit(1);
      if (!bill) throw badRequest('Find the bill with the search first; it is not stored yet');
      const [existing] = await tx.select({ id: trackedBills.id }).from(trackedBills).where(eq(trackedBills.billId, input.billId)).limit(1);
      if (existing) throw conflict('This bill is already tracked');
      const [row] = await tx.insert(trackedBills).values({ ...input, updatedBy: actorLabel(req) }).returning();
      await audit(tx, {
        actor: adminActor(req),
        action: 'tracked_bill.create',
        entity: 'tracked_bill',
        entityId: row!.id,
        diff: diffObjects(null, row!),
      });
      return toItem(row!, bill);
    });
    reply.code(201);
    return created;
  });

  const withBill = async (tx: DbOrTx, t: TrackedBill) => {
    const [bill] = await tx.select().from(bills).where(eq(bills.id, t.billId)).limit(1);
    return toItem(t, bill!);
  };

  app.patch<{ Params: { id: string } }>('/tracked-bills/:id', editor, async (req) => {
    const { id } = IdParams.parse(req.params);
    const { updatedAt, ...changes } = TrackedBillPatch.parse(req.body);
    return app.db.transaction(async (tx) => {
      const before = await lockTracked(tx, id);
      if (before.updatedAt.getTime() !== new Date(updatedAt).getTime()) {
        throw conflict('Someone else changed this bill since you opened it. Reload to see their changes.');
      }
      if (before.status === 'published' && changes.summary !== undefined && !changes.summary.trim()) {
        throw badRequest('A published bill needs a summary');
      }
      const diff = diffObjects(before, { ...before, ...changes });
      if (Object.keys(diff).length === 0) return withBill(tx, before);
      const [after] = await tx
        .update(trackedBills)
        .set({ ...changes, updatedAt: new Date(), updatedBy: actorLabel(req) })
        .where(eq(trackedBills.id, id))
        .returning();
      await audit(tx, { actor: adminActor(req), action: 'tracked_bill.update', entity: 'tracked_bill', entityId: id, diff });
      return withBill(tx, after!);
    });
  });

  for (const [action, status] of [
    ['publish', 'published'],
    ['unpublish', 'draft'],
    ['archive', 'archived'],
  ] as const) {
    app.post<{ Params: { id: string } }>(`/tracked-bills/:id/${action}`, editor, async (req) => {
      const { id } = IdParams.parse(req.params);
      return app.db.transaction(async (tx) => {
        const before = await lockTracked(tx, id);
        if (before.status === status) throw conflict(`This bill is already ${status}`);
        if (action === 'unpublish' && before.status !== 'published') throw conflict('Only published bills can be unpublished');
        if (action === 'publish' && !before.summary.trim()) throw badRequest('Write a summary before publishing');
        const [after] = await tx
          .update(trackedBills)
          .set({ status, updatedAt: new Date(), updatedBy: actorLabel(req) })
          .where(eq(trackedBills.id, id))
          .returning();
        await audit(tx, {
          actor: adminActor(req),
          action: `tracked_bill.${action}`,
          entity: 'tracked_bill',
          entityId: id,
          diff: diffObjects(before, after!),
        });
        return withBill(tx, after!);
      });
    });
  }
};

export default trackedBillAdminRoutes;

import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, asc, eq, gte, inArray, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { electionDeadlines, elections } from '@afi/db';
import { addDays, STATE_NAMES } from '@afi/shared';
import {
  ElectionBulkCreate,
  ElectionCreate,
  ElectionImportBody,
  ElectionListQuery,
  ElectionPatch,
  parseElectionCsv,
  type DeadlineValue,
  type ElectionValues,
} from '@afi/shared/schemas';
import { audit, diffObjects, type DbOrTx } from '../../lib/audit.ts';
import { badRequest, conflict, notFound } from '../../lib/http-errors.ts';
import { adminActor, requireRole } from '../../plugins/admin-auth.ts';
import { deadlineResponse, todayYmd } from '../../services/elections.ts';

type Election = typeof elections.$inferSelect;
type Deadline = typeof electionDeadlines.$inferSelect;

const IdParams = z.object({ id: z.uuid() });
const CoverageQuery = z.object({ days: z.coerce.number().int().min(1).max(730).default(180) });
const actorLabel = (req: FastifyRequest) => req.admin!.email ?? req.admin!.id;

const toItem = (e: Election, deadlines: Deadline[]) => ({
  ...e,
  deadlines: [...deadlines].sort((a, b) => a.date.localeCompare(b.date)).map(deadlineResponse),
});

async function lockElection(tx: DbOrTx, id: string): Promise<Election> {
  const [row] = await tx.select().from(elections).where(eq(elections.id, id)).for('update').limit(1);
  if (!row) throw notFound('Election not found');
  return row;
}

async function deadlinesOf(tx: DbOrTx, id: string) {
  return tx.select().from(electionDeadlines).where(eq(electionDeadlines.electionId, id));
}

async function replaceDeadlines(tx: DbOrTx, id: string, deadlines: DeadlineValue[]) {
  await tx.delete(electionDeadlines).where(eq(electionDeadlines.electionId, id));
  if (deadlines.length) await tx.insert(electionDeadlines).values(deadlines.map((d) => ({ electionId: id, ...d })));
}

async function insertDraft(tx: DbOrTx, values: ElectionValues, by: string) {
  const { deadlines, ...fields } = values;
  const [row] = await tx.insert(elections).values({ ...fields, status: 'draft', updatedBy: by }).returning();
  await replaceDeadlines(tx, row!.id, deadlines);
  return row!;
}

/**
 * `/v1/admin/elections` (Editor): the election calendar. Agent rule: never invent dates; staff enter them and
 * publishing requires the page they were verified on (`sourceUrl`).
 */
const electionAdminRoutes: FastifyPluginAsync = async (app) => {
  const editor = requireRole('Editor');

  app.get('/elections', editor, async (req) => {
    const { state, cycle, status, limit, cursor } = ElectionListQuery.parse(req.query);
    const rows = await app.db
      .select()
      .from(elections)
      .where(
        and(
          state ? eq(elections.state, state) : undefined,
          cycle ? eq(elections.cycle, cycle) : undefined,
          status ? eq(elections.status, status) : undefined,
          cursor ? sql`(${elections.electionDate}, ${elections.id}) > (SELECT election_date, id FROM elections WHERE id = ${cursor})` : undefined,
        ),
      )
      .orderBy(asc(elections.electionDate), asc(elections.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const ids = page.map((e) => e.id);
    const ds = ids.length
      ? await app.db.select().from(electionDeadlines).where(inArray(electionDeadlines.electionId, ids))
      : [];
    return {
      items: page.map((e) => toItem(e, ds.filter((d) => d.electionId === e.id))),
      nextCursor: rows.length > limit ? page.at(-1)!.id : null,
    };
  });

  /** States with no published election in the next `days` days (default 180), to show staff the gaps. */
  app.get('/elections/coverage', editor, async (req) => {
    const { days } = CoverageQuery.parse(req.query);
    const from = todayYmd();
    const to = addDays(from, days);
    const rows = await app.db
      .selectDistinct({ state: elections.state })
      .from(elections)
      .where(and(eq(elections.status, 'published'), gte(elections.electionDate, from), lte(elections.electionDate, to)));
    const covered = new Set(rows.map((r) => r.state));
    const missing = Object.keys(STATE_NAMES).filter((s) => !covered.has(s));
    return { from, to, covered: [...covered].sort(), missing };
  });

  app.get('/elections/:id', editor, async (req) => {
    const { id } = IdParams.parse(req.params);
    const [row] = await app.db.select().from(elections).where(eq(elections.id, id)).limit(1);
    if (!row) throw notFound('Election not found');
    return toItem(row, await deadlinesOf(app.db, id));
  });

  app.post('/elections', editor, async (req, reply) => {
    const values = ElectionCreate.parse(req.body);
    const item = await app.db.transaction(async (tx) => {
      const row = await insertDraft(tx, values, actorLabel(req));
      await audit(tx, { actor: adminActor(req), action: 'election.create', entity: 'election', entityId: row.id, diff: values, ip: req.ip });
      return toItem(row, await deadlinesOf(tx, row.id));
    });
    reply.code(201);
    return item;
  });

  /** Updates fields; `deadlines`, when present, replaces the whole list. Optimistic concurrency on `updatedAt`. */
  app.patch('/elections/:id', editor, async (req) => {
    const { id } = IdParams.parse(req.params);
    const { updatedAt, deadlines, ...fields } = ElectionPatch.parse(req.body);
    return app.db.transaction(async (tx) => {
      const before = await lockElection(tx, id);
      if (before.updatedAt.toISOString() !== new Date(updatedAt).toISOString()) {
        throw conflict('This election was changed by someone else. Reload to see their changes.');
      }
      const merged = { ...before, ...fields };
      if (merged.scope === 'districts' && !merged.boundaryKeys?.length) {
        throw badRequest('District-scoped elections need at least one boundary key');
      }
      if (merged.status === 'published' && !merged.sourceUrl) throw badRequest('A published election needs a source URL');
      const beforeDeadlines = await deadlinesOf(tx, id);
      const [row] = await tx
        .update(elections)
        .set({ ...fields, updatedBy: actorLabel(req), updatedAt: sql`now()` })
        .where(eq(elections.id, id))
        .returning();
      const electionDay = deadlines?.find((d) => d.kind === 'election_day');
      if (electionDay && electionDay.date !== row!.electionDate) {
        throw badRequest('The Election Day deadline must be on the election date');
      }
      if (!deadlines && row!.electionDate !== before.electionDate) {
        // Election Day follows the election date, so reminders and the .ics never use the old one.
        await tx
          .update(electionDeadlines)
          .set({ date: row!.electionDate })
          .where(and(eq(electionDeadlines.electionId, id), eq(electionDeadlines.kind, 'election_day')));
      }
      if (deadlines) {
        // A published election keeps its Election Day deadline.
        const list = row!.status === 'published' && !deadlines.some((d) => d.kind === 'election_day')
          ? [...deadlines, { kind: 'election_day' as const, date: row!.electionDate, timeNote: null, notes: null }]
          : deadlines;
        await replaceDeadlines(tx, id, list);
      }
      const after = await deadlinesOf(tx, id);
      const diff = diffObjects(before, row!) as Record<string, unknown>;
      if (deadlines || row!.electionDate !== before.electionDate) diff.deadlines = { from: beforeDeadlines.map(deadlineResponse), to: after.map(deadlineResponse) };
      await audit(tx, { actor: adminActor(req), action: 'election.update', entity: 'election', entityId: id, diff, ip: req.ip });
      return toItem(row!, after);
    });
  });

  /** Requires `sourceUrl` and an Election Day deadline, created from `electionDate` when missing. */
  app.post('/elections/:id/publish', editor, async (req) => {
    const { id } = IdParams.parse(req.params);
    return app.db.transaction(async (tx) => {
      const before = await lockElection(tx, id);
      if (!before.sourceUrl) throw badRequest('Add the source URL where you verified these dates before publishing');
      if (before.scope === 'districts' && !before.boundaryKeys?.length) throw badRequest('Add the districts this election covers');
      const existing = await deadlinesOf(tx, id);
      const day = existing.find((d) => d.kind === 'election_day');
      if (day && day.date !== before.electionDate) {
        throw badRequest(`The Election Day deadline (${day.date}) is not on the election date (${before.electionDate})`);
      }
      if (!day) {
        await tx.insert(electionDeadlines).values({ electionId: id, kind: 'election_day', date: before.electionDate });
      }
      const [row] = await tx
        .update(elections)
        .set({ status: 'published', updatedBy: actorLabel(req), updatedAt: sql`now()` })
        .where(eq(elections.id, id))
        .returning();
      await audit(tx, { actor: adminActor(req), action: 'election.publish', entity: 'election', entityId: id, ip: req.ip });
      return toItem(row!, await deadlinesOf(tx, id));
    });
  });

  for (const [action, status] of [
    ['unpublish', 'draft'],
    ['archive', 'archived'],
  ] as const) {
    app.post(`/elections/:id/${action}`, editor, async (req) => {
      const { id } = IdParams.parse(req.params);
      return app.db.transaction(async (tx) => {
        await lockElection(tx, id);
        const [row] = await tx
          .update(elections)
          .set({ status, updatedBy: actorLabel(req), updatedAt: sql`now()` })
          .where(eq(elections.id, id))
          .returning();
        await audit(tx, { actor: adminActor(req), action: `election.${action}`, entity: 'election', entityId: id, ip: req.ip });
        return toItem(row!, await deadlinesOf(tx, id));
      });
    });
  }

  /** One draft per state (e.g. the federal general election); staff then add each state's deadlines. */
  app.post('/elections/bulk-create', editor, async (req, reply) => {
    const { states, ...common } = ElectionBulkCreate.parse(req.body);
    const created = await app.db.transaction(async (tx) => {
      const rows: Election[] = [];
      for (const state of states) {
        rows.push(
          await insertDraft(
            tx,
            { ...common, state, scope: 'statewide', boundaryKeys: null, description: null, infoUrl: null, deadlines: [] },
            actorLabel(req),
          ),
        );
      }
      await audit(tx, {
        actor: adminActor(req),
        action: 'election.bulk_create',
        entity: 'election',
        diff: { ...common, states, ids: rows.map((r) => r.id) },
        ip: req.ip,
      });
      return rows;
    });
    reply.code(201);
    return { created: created.length, items: created.map((e) => toItem(e, [])) };
  });

  /** CSV import: `commit: false` previews (parsed elections and line errors); `commit: true` creates drafts when error-free. */
  app.post('/elections/import', editor, async (req, reply) => {
    const { csv, commit } = ElectionImportBody.parse(req.body);
    const { elections: parsed, errors } = parseElectionCsv(csv);
    if (!commit) return { elections: parsed, errors };
    if (errors.length) throw badRequest('Fix the errors in the file before importing', errors);
    if (!parsed.length) throw badRequest('The file has no elections');
    const ids = await app.db.transaction(async (tx) => {
      const out: string[] = [];
      for (const values of parsed) out.push((await insertDraft(tx, values, actorLabel(req))).id);
      await audit(tx, { actor: adminActor(req), action: 'election.import', entity: 'election', diff: { count: out.length, ids: out }, ip: req.ip });
      return out;
    });
    reply.code(201);
    return { created: ids.length, ids };
  });
};

export default electionAdminRoutes;

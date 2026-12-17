import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, asc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';
import { boundaries, localOfficials } from '@afi/db';
import {
  LocalOfficialCreate,
  LocalOfficialListQuery,
  LocalOfficialPatch,
  MAX_LOCAL_OFFICIALS_CSV_BYTES,
  parseLocalOfficialsCsv,
} from '@afi/shared/schemas';
import { audit, diffObjects, type DbOrTx } from '../../lib/audit.ts';
import { badRequest, conflict, HttpError, notFound } from '../../lib/http-errors.ts';
import { readMultipart } from '../../lib/multipart.ts';
import { adminActor, requireRole } from '../../plugins/admin-auth.ts';
import { MAX_IMAGE_BYTES } from '../../services/media.ts';

type LocalOfficial = typeof localOfficials.$inferSelect;

const IdParams = z.object({ id: z.uuid() });
const ImportFields = z.object({ commit: z.enum(['0', '1']).default('0') });

const actorLabel = (req: FastifyRequest) => req.admin!.email ?? req.admin!.id;

async function lockOfficial(tx: DbOrTx, id: string): Promise<LocalOfficial> {
  const [row] = await tx.select().from(localOfficials).where(eq(localOfficials.id, id)).for('update').limit(1);
  if (!row) throw notFound('Local official not found');
  return row;
}

/** Fails when a county is not a loaded `county` boundary of the official's state. */
async function assertCounty(tx: DbOrTx, state: string, countyKey: string | null) {
  if (!countyKey) return;
  const rows = await tx
    .select({ key: boundaries.key })
    .from(boundaries)
    .where(and(eq(boundaries.type, 'county'), eq(boundaries.key, countyKey), eq(boundaries.state, state)))
    .limit(1);
  if (!rows.length) throw badRequest(`County ${countyKey} is not a county of ${state}`);
}

/** `/v1/admin/local-officials`: Editors curate county, city and statewide officials (step 6 conventions). */
const localOfficialAdminRoutes: FastifyPluginAsync = async (app) => {
  const editor = requireRole('Editor');

  app.get('/local-officials', editor, async (req) => {
    const { state, countyKey, statewide, status, limit, cursor } = LocalOfficialListQuery.parse(req.query);
    const rows = await app.db
      .select()
      .from(localOfficials)
      .where(
        and(
          state ? eq(localOfficials.state, state) : undefined,
          countyKey ? eq(localOfficials.countyKey, countyKey) : undefined,
          statewide === '1' ? isNull(localOfficials.countyKey) : undefined,
          status ? eq(localOfficials.status, status) : undefined,
          cursor
            ? sql`(${localOfficials.state}, coalesce(${localOfficials.countyKey}, ''), ${localOfficials.sortOrder}, ${localOfficials.officeTitle}, ${localOfficials.id})
                > (SELECT state, coalesce(county_key, ''), sort_order, office_title, id FROM local_officials WHERE id = ${cursor})`
            : undefined,
        ),
      )
      .orderBy(
        asc(localOfficials.state),
        sql`coalesce(${localOfficials.countyKey}, '')`,
        asc(localOfficials.sortOrder),
        asc(localOfficials.officeTitle),
        asc(localOfficials.id),
      )
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    return { items: page, nextCursor: rows.length > limit ? page.at(-1)!.id : null };
  });

  app.get<{ Params: { id: string } }>('/local-officials/:id', editor, async (req) => {
    const { id } = IdParams.parse(req.params);
    const [row] = await app.db.select().from(localOfficials).where(eq(localOfficials.id, id)).limit(1);
    if (!row) throw notFound('Local official not found');
    return row;
  });

  app.post('/local-officials', editor, async (req, reply) => {
    const input = LocalOfficialCreate.parse(req.body);
    const created = await app.db.transaction(async (tx) => {
      await assertCounty(tx, input.state, input.countyKey);
      const [row] = await tx.insert(localOfficials).values({ ...input, updatedBy: actorLabel(req) }).returning();
      await audit(tx, {
        actor: adminActor(req),
        action: 'local_official.create',
        entity: 'local_official',
        entityId: row!.id,
        diff: diffObjects(null, row!),
      });
      return row!;
    });
    reply.code(201);
    return created;
  });

  app.patch<{ Params: { id: string } }>('/local-officials/:id', editor, async (req) => {
    const { id } = IdParams.parse(req.params);
    const { updatedAt, ...changes } = LocalOfficialPatch.parse(req.body);
    return app.db.transaction(async (tx) => {
      const before = await lockOfficial(tx, id);
      if (before.updatedAt.getTime() !== new Date(updatedAt).getTime()) {
        throw conflict('Someone else changed this official since you opened it. Reload to see their changes.');
      }
      const merged = { ...before, ...changes };
      const check = LocalOfficialCreate.safeParse({
        state: merged.state,
        countyKey: merged.countyKey,
        officeTitle: merged.officeTitle,
        name: merged.name,
      });
      if (!check.success) throw badRequest(check.error.issues[0]!.message);
      if (changes.state !== undefined || changes.countyKey !== undefined) await assertCounty(tx, merged.state, merged.countyKey);
      const diff = diffObjects(before, merged);
      if (Object.keys(diff).length === 0) return before;
      const [after] = await tx
        .update(localOfficials)
        .set({ ...changes, updatedAt: new Date(), updatedBy: actorLabel(req) })
        .where(eq(localOfficials.id, id))
        .returning();
      await audit(tx, { actor: adminActor(req), action: 'local_official.update', entity: 'local_official', entityId: id, diff });
      return after!;
    });
  });

  for (const [action, status] of [
    ['publish', 'published'],
    ['unpublish', 'draft'],
    ['archive', 'archived'],
  ] as const) {
    app.post<{ Params: { id: string } }>(`/local-officials/:id/${action}`, editor, async (req) => {
      const { id } = IdParams.parse(req.params);
      return app.db.transaction(async (tx) => {
        const before = await lockOfficial(tx, id);
        if (before.status === status) throw conflict(`This official is already ${status}`);
        if (action === 'unpublish' && before.status !== 'published') throw conflict('Only published officials can be unpublished');
        const [after] = await tx
          .update(localOfficials)
          .set({ status, updatedAt: new Date(), updatedBy: actorLabel(req) })
          .where(eq(localOfficials.id, id))
          .returning();
        await audit(tx, {
          actor: adminActor(req),
          action: `local_official.${action}`,
          entity: 'local_official',
          entityId: id,
          diff: diffObjects(before, after!),
        });
        return after!;
      });
    });
  }

  app.post<{ Params: { id: string } }>('/local-officials/:id/photo', editor, async (req) => {
    const { id } = IdParams.parse(req.params);
    const media = app.media;
    if (!media) throw new HttpError(503, 'storage_unavailable', 'Photo storage is not configured');
    const { file } = await readMultipart(req, { maxFileBytes: MAX_IMAGE_BYTES, tooLargeMessage: 'Images must be 8 MB or smaller' });
    if (!file) throw badRequest('Attach an image in the "file" field');
    const [exists] = await app.db.select({ id: localOfficials.id }).from(localOfficials).where(eq(localOfficials.id, id)).limit(1);
    if (!exists) throw notFound('Local official not found');

    const { url } = await media.uploadImage({ buffer: file.buffer, contentType: file.mimetype, keyPrefix: 'local-officials' });
    return app.db.transaction(async (tx) => {
      const before = await lockOfficial(tx, id);
      const [after] = await tx
        .update(localOfficials)
        .set({ imageUrl: url, updatedAt: new Date(), updatedBy: actorLabel(req) })
        .where(eq(localOfficials.id, id))
        .returning();
      await audit(tx, {
        actor: adminActor(req),
        action: 'local_official.photo',
        entity: 'local_official',
        entityId: id,
        diff: { ...diffObjects(before, after!), filename: file.filename },
      });
      return after!;
    });
  });

  /**
   * CSV import. `commit=0` (default) only previews; `commit=1` creates every row as a draft, or nothing when any
   * line has an error. Counties must be loaded `county` boundaries.
   */
  app.post('/local-officials/import', editor, async (req, reply) => {
    const { file, fields } = await readMultipart(req, {
      maxFileBytes: MAX_LOCAL_OFFICIALS_CSV_BYTES,
      tooLargeMessage: 'CSV files must be 1 MB or smaller',
    });
    if (!file) throw badRequest('Attach the CSV in the "file" field');
    const { commit } = ImportFields.parse(fields);
    const { rows, errors, warnings } = parseLocalOfficialsCsv(file.buffer.toString('utf8'));

    const counties = [...new Set(rows.map((r) => r.value.countyKey).filter((c): c is string => !!c))];
    if (counties.length) {
      const found = await app.db
        .select({ key: boundaries.key })
        .from(boundaries)
        .where(and(eq(boundaries.type, 'county'), inArray(boundaries.key, counties)));
      const known = new Set(found.map((f) => f.key));
      for (const r of rows) {
        if (r.value.countyKey && !known.has(r.value.countyKey)) {
          errors.push({ line: r.line, message: `County ${r.value.countyKey} is not a loaded county boundary` });
        }
      }
    }
    if (errors.length) {
      const n = errors.length;
      throw new HttpError(422, 'invalid_csv', `The CSV has ${n} error${n === 1 ? '' : 's'}; nothing was imported`, {
        errors: errors.sort((a, b) => a.line - b.line),
        warnings,
      });
    }
    const preview = rows.map((r) => ({ line: r.line, ...r.value }));
    if (commit !== '1') return { committed: false, rowCount: rows.length, rows: preview, warnings };

    const created = await app.db.transaction(async (tx) => {
      const inserted = await tx
        .insert(localOfficials)
        .values(rows.map((r) => ({ ...r.value, updatedBy: actorLabel(req) })))
        .returning({ id: localOfficials.id });
      await audit(tx, {
        actor: adminActor(req),
        action: 'local_official.import',
        entity: 'local_official',
        diff: { filename: file.filename, rowCount: inserted.length },
      });
      return inserted;
    });
    reply.code(201);
    return { committed: true, rowCount: created.length, ids: created.map((c) => c.id), warnings };
  });
};

export default localOfficialAdminRoutes;

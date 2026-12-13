import type { FastifyInstance, FastifyPluginAsync, FastifyRequest } from 'fastify';
import { and, desc, eq, ne, sql } from 'drizzle-orm';
import { z } from 'zod';
import { endorsements, members } from '@afi/db';
import { EndorsementCreate, EndorsementListQuery, EndorsementPatch, resolveSeat } from '@afi/shared/schemas';
import { audit, diffObjects, type DbOrTx } from '../../lib/audit.ts';
import { isUniqueViolation } from '../../lib/db-errors.ts';
import { badRequest, conflict, HttpError, notFound } from '../../lib/http-errors.ts';
import { readMultipart } from '../../lib/multipart.ts';
import { adminActor, requireRole } from '../../plugins/admin-auth.ts';
import { MAX_IMAGE_BYTES } from '../../services/media.ts';

type Endorsement = typeof endorsements.$inferSelect;
type Seat = Pick<Endorsement, 'officeLevel' | 'distKey' | 'electionCycle'>;

const IdParams = z.object({ id: z.uuid() });

function toAdmin(app: FastifyInstance, e: Endorsement) {
  return { ...e, imageUrl: e.photoPath && app.media ? app.media.urlFor(e.photoPath) : null };
}

const actorLabel = (req: FastifyRequest) => req.admin!.email ?? req.admin!.id;

const seatTaken = (seat: Seat | null, holder?: string) =>
  conflict(
    seat?.distKey
      ? `${holder ?? 'Another endorsement'} is already published for ${seat.distKey} in ${seat.electionCycle}. ` +
          'Unpublish or archive it first.'
      : 'Another endorsement is already published for this seat and cycle.',
  );

async function lockEndorsement(tx: DbOrTx, id: string): Promise<Endorsement> {
  const [row] = await tx.select().from(endorsements).where(eq(endorsements.id, id)).for('update').limit(1);
  if (!row) throw notFound('Endorsement not found');
  return row;
}

/** Fails with a readable 409 when another published House endorsement holds the seat for the cycle. */
async function assertSeatFree(tx: DbOrTx, id: string, seat: Seat) {
  if (seat.officeLevel !== 'us_house' || !seat.distKey) return;
  const [other] = await tx
    .select({ candidateName: endorsements.candidateName })
    .from(endorsements)
    .where(
      and(
        eq(endorsements.officeLevel, 'us_house'),
        eq(endorsements.distKey, seat.distKey),
        eq(endorsements.electionCycle, seat.electionCycle),
        eq(endorsements.status, 'published'),
        ne(endorsements.id, id),
      ),
    )
    .limit(1);
  if (other) throw seatTaken(seat, other.candidateName);
}

const endorsementAdminRoutes: FastifyPluginAsync = async (app) => {
  const editor = requireRole('Editor');

  /** Runs `fn` in a transaction; a concurrent publish that trips the one-per-seat index becomes a 409. */
  async function write<T>(fn: (tx: DbOrTx) => Promise<T>, seat: () => Seat | null = () => null): Promise<T> {
    try {
      return await app.db.transaction(fn);
    } catch (err) {
      if (isUniqueViolation(err, 'endorsements_published_house_uq')) throw seatTaken(seat());
      throw err;
    }
  }

  function transition(
    action: 'publish' | 'unpublish' | 'archive',
    status: Endorsement['status'],
    check: (e: Endorsement, tx: DbOrTx) => Promise<void>,
  ) {
    app.post<{ Params: { id: string } }>(`/endorsements/:id/${action}`, editor, async (req) => {
      const { id } = IdParams.parse(req.params);
      const warnings: string[] = [];
      let seat: Seat | null = null;
      const updated = await write(
        async (tx) => {
          const before = await lockEndorsement(tx, id);
          seat = before;
          if (before.status === status) throw conflict(`This endorsement is already ${status}`);
          await check(before, tx);
          if (status === 'published' && !before.photoPath) warnings.push('No photo: the card will show without one.');
          const now = new Date();
          const [after] = await tx
            .update(endorsements)
            .set({
              status,
              publishedAt: status === 'published' ? now : before.publishedAt,
              updatedAt: now,
              updatedBy: actorLabel(req),
            })
            .where(eq(endorsements.id, id))
            .returning();
          await audit(tx, {
            actor: adminActor(req),
            action: `endorsement.${action}`,
            entity: 'endorsement',
            entityId: id,
            diff: diffObjects(before, after!),
          });
          return after!;
        },
        () => seat,
      );
      return { endorsement: toAdmin(app, updated), warnings };
    });
  }

  app.get('/endorsements', editor, async (req) => {
    const { status, cycle, limit, cursor } = EndorsementListQuery.parse(req.query);
    const rows = await app.db
      .select()
      .from(endorsements)
      .where(
        and(
          status ? eq(endorsements.status, status) : undefined,
          cycle ? eq(endorsements.electionCycle, cycle) : undefined,
          cursor
            ? sql`(${endorsements.createdAt}, ${endorsements.id}) < (SELECT created_at, id FROM endorsements WHERE id = ${cursor})`
            : undefined,
        ),
      )
      .orderBy(desc(endorsements.createdAt), desc(endorsements.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    return {
      items: page.map((e) => toAdmin(app, e)),
      nextCursor: rows.length > limit ? page.at(-1)!.id : null,
    };
  });

  app.get<{ Params: { id: string } }>('/endorsements/:id', editor, async (req) => {
    const { id } = IdParams.parse(req.params);
    const [e] = await app.db.select().from(endorsements).where(eq(endorsements.id, id)).limit(1);
    if (!e) throw notFound('Endorsement not found');
    let incumbent = null;
    if (e.officeLevel === 'us_house' && e.distKey) {
      const [m] = await app.db
        .select({ bioguideId: members.bioguideId, name: members.fullName, party: members.party, imageUrl: members.imageUrl })
        .from(members)
        .where(and(eq(members.distKey, e.distKey), eq(members.isCurrent, true), eq(members.chamber, 'house')))
        .limit(1);
      incumbent = m ?? null;
    }
    return { ...toAdmin(app, e), incumbent };
  });

  app.post('/endorsements', editor, async (req, reply) => {
    const input = EndorsementCreate.parse(req.body);
    const now = new Date();
    const created = await write(async (tx) => {
      const [row] = await tx
        .insert(endorsements)
        .values({ ...input, createdBy: actorLabel(req), updatedBy: actorLabel(req), createdAt: now, updatedAt: now })
        .returning();
      await audit(tx, {
        actor: adminActor(req),
        action: 'endorsement.create',
        entity: 'endorsement',
        entityId: row!.id,
        diff: diffObjects(null, row!),
      });
      return row!;
    });
    reply.code(201);
    return toAdmin(app, created);
  });

  app.patch<{ Params: { id: string } }>('/endorsements/:id', editor, async (req) => {
    const { id } = IdParams.parse(req.params);
    const { updatedAt, ...changes } = EndorsementPatch.parse(req.body);
    let seat: Seat | null = null;
    const updated = await write(
      async (tx) => {
        const before = await lockEndorsement(tx, id);
        if (before.updatedAt.getTime() !== new Date(updatedAt).getTime()) {
          throw conflict('Someone else changed this endorsement since you opened it. Reload to see their changes.');
        }
        const resolved = resolveSeat({ ...before, ...changes });
        if ('error' in resolved) throw badRequest(resolved.error);
        const merged = { ...before, ...changes, ...resolved.value };
        seat = merged;
        const diff = diffObjects(before, merged);
        if (Object.keys(diff).length === 0) return before;

        if (before.status === 'published') await assertSeatFree(tx, id, merged);
        const [after] = await tx
          .update(endorsements)
          .set({ ...changes, ...resolved.value, updatedAt: new Date(), updatedBy: actorLabel(req) })
          .where(eq(endorsements.id, id))
          .returning();
        await audit(tx, { actor: adminActor(req), action: 'endorsement.update', entity: 'endorsement', entityId: id, diff });
        return after!;
      },
      () => seat,
    );
    return toAdmin(app, updated);
  });

  app.post<{ Params: { id: string } }>('/endorsements/:id/photo', editor, async (req) => {
    const { id } = IdParams.parse(req.params);
    const media = app.media;
    if (!media) throw new HttpError(503, 'storage_unavailable', 'Photo storage is not configured');
    const { file } = await readMultipart(req, { maxFileBytes: MAX_IMAGE_BYTES, tooLargeMessage: 'Images must be 8 MB or smaller' });
    if (!file) throw badRequest('Attach an image in the "file" field');
    const [exists] = await app.db.select({ id: endorsements.id }).from(endorsements).where(eq(endorsements.id, id)).limit(1);
    if (!exists) throw notFound('Endorsement not found');

    const { path } = await media.uploadImage({ buffer: file.buffer, contentType: file.mimetype, keyPrefix: 'endorsements' });
    const updated = await write(async (tx) => {
      const before = await lockEndorsement(tx, id);
      const [after] = await tx
        .update(endorsements)
        .set({ photoPath: path, updatedAt: new Date(), updatedBy: actorLabel(req) })
        .where(eq(endorsements.id, id))
        .returning();
      await audit(tx, {
        actor: adminActor(req),
        action: 'endorsement.photo',
        entity: 'endorsement',
        entityId: id,
        diff: { ...diffObjects(before, after!), filename: file.filename },
      });
      return after!;
    });
    return toAdmin(app, updated);
  });

  transition('publish', 'published', async (e, tx) => {
    if (e.officeLevel === 'us_house' && !e.distKey) throw badRequest('Choose a district before publishing');
    await assertSeatFree(tx, e.id, e);
  });
  transition('unpublish', 'draft', async (e) => {
    if (e.status !== 'published') throw conflict('Only published endorsements can be unpublished');
  });
  transition('archive', 'archived', async () => {});
};

export default endorsementAdminRoutes;

import { and, asc, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import { ratingPeriods, ratings, type Db } from '@afi/db';
import { parseDistKey, parseRatingsCsv, type CsvIssue } from '@afi/shared';
import { audit, type AuditEntry } from '../lib/audit.ts';
import { badRequest, conflict, notFound } from '../lib/http-errors.ts';
import type { MediaService } from './media.ts';

type Actor = AuditEntry['actor'];
type Chamber = (typeof ratingPeriods.$inferSelect)['chamber'];
export type RatingPeriod = typeof ratingPeriods.$inferSelect;

/** A `final` move larger than this is listed in the import preview. */
const FINAL_CHANGE_THRESHOLD = 0.05;

export type RatingsPreview = {
  rowCount: number;
  /** Districts with no current House member (vacant seats or unsynced members). */
  unmatchedDistricts: string[];
  /** Compared with the current published period; null when there is none. */
  changes: {
    comparedTo: { id: string; label: string } | null;
    added: string[];
    removed: string[];
    finalChanged: { distKey: string; from: number | null; to: number | null }[];
  };
};

export type ImportResult =
  | { ok: false; errors: CsvIssue[]; warnings: CsvIssue[] }
  | { ok: true; period: RatingPeriod; preview: RatingsPreview; warnings: CsvIssue[] };

export const toNumber = (v: string | null) => (v == null ? null : Number(v));
const toNumeric = (v: number | null) => (v == null ? null : String(v));

/** "AZ-5" before "AZ-10" before "CA-1". */
export function compareDistKeys(a: string, b: string) {
  const da = parseDistKey(a);
  const db = parseDistKey(b);
  if (!da || !db) return a.localeCompare(b);
  return da.state.localeCompare(db.state) || da.district - db.district;
}

/** The latest published period for a chamber. */
export async function currentPeriod(db: Db, chamber: Chamber = 'house'): Promise<RatingPeriod | null> {
  const [row] = await db
    .select()
    .from(ratingPeriods)
    .where(and(eq(ratingPeriods.chamber, chamber), eq(ratingPeriods.status, 'published')))
    .orderBy(desc(ratingPeriods.publishedAt))
    .limit(1);
  return row ?? null;
}

const actorLabel = (actor: Actor) => actor.email ?? actor.id ?? actor.type;

export function createRatingsService({ db, media }: { db: Db; media: MediaService | null }) {
  async function finals(periodId: string) {
    const rows = await db
      .select({ distKey: ratings.distKey, final: ratings.final })
      .from(ratings)
      .where(eq(ratings.periodId, periodId));
    return new Map(rows.map((r) => [r.distKey, toNumber(r.final)]));
  }

  /** Row count, unmatched districts, and changes against the current published period (other than itself). */
  async function preview(periodId: string): Promise<RatingsPreview> {
    const [period] = await db.select().from(ratingPeriods).where(eq(ratingPeriods.id, periodId)).limit(1);
    if (!period) throw notFound('Rating period not found');

    const next = await finals(periodId);
    const unmatched = await db
      .select({ distKey: ratings.distKey })
      .from(ratings)
      .where(and(eq(ratings.periodId, periodId), isNull(ratings.bioguideId)));

    const [base] = await db
      .select({ id: ratingPeriods.id, label: ratingPeriods.label })
      .from(ratingPeriods)
      .where(
        and(eq(ratingPeriods.chamber, period.chamber), eq(ratingPeriods.status, 'published'), ne(ratingPeriods.id, periodId)),
      )
      .orderBy(desc(ratingPeriods.publishedAt))
      .limit(1);

    const changes: RatingsPreview['changes'] = { comparedTo: base ?? null, added: [], removed: [], finalChanged: [] };
    if (base) {
      const prev = await finals(base.id);
      for (const [distKey, to] of next) {
        if (!prev.has(distKey)) {
          changes.added.push(distKey);
          continue;
        }
        const from = prev.get(distKey) ?? null;
        const moved = from == null || to == null ? from !== to : Math.abs(to - from) > FINAL_CHANGE_THRESHOLD;
        if (moved) changes.finalChanged.push({ distKey, from, to });
      }
      for (const distKey of prev.keys()) if (!next.has(distKey)) changes.removed.push(distKey);
      changes.added.sort(compareDistKeys);
      changes.removed.sort(compareDistKeys);
      changes.finalChanged.sort((a, b) => compareDistKeys(a.distKey, b.distKey));
    }

    return {
      rowCount: next.size,
      unmatchedDistricts: unmatched.map((r) => r.distKey).sort(compareDistKeys),
      changes,
    };
  }

  /** Parses the CSV and stores it as a draft period. Returns line errors without writing anything. */
  async function importRatingsCsv({
    text,
    filename,
    label,
    methodologyNote,
    actor,
  }: {
    text: string;
    filename?: string | null;
    label: string;
    methodologyNote?: string | null;
    actor: Actor;
  }): Promise<ImportResult> {
    const name = label.trim();
    if (!name) throw badRequest('A period label is required');

    const { rows, errors, warnings } = parseRatingsCsv(text);
    if (errors.length) return { ok: false, errors, warnings };

    const period = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(ratingPeriods)
        .values({
          chamber: 'house',
          label: name,
          methodologyNote: methodologyNote?.trim() || null,
          sourceFilename: filename ?? null,
          createdBy: actorLabel(actor),
        })
        .returning();
      const p = created!;

      await tx.insert(ratings).values(
        rows.map((r) => ({
          periodId: p.id,
          distKey: r.distKey,
          roleLabel: r.role,
          immigration: r.immigration,
          economy: r.economy,
          social: r.social,
          foreign: r.foreign,
          aggregate: toNumeric(r.aggregate),
          adjustment: toNumeric(r.adjustment),
          final: toNumeric(r.final),
        })),
      );
      await tx.execute(sql`
        UPDATE ratings r SET bioguide_id = m.bioguide_id
        FROM members m
        WHERE r.period_id = ${p.id} AND m.dist_key = r.dist_key AND m.is_current AND m.chamber = 'house'`);

      // Last, so a failed upload rolls the period back.
      if (media) {
        const path = `ratings/${p.id}.csv`;
        await media.putUpload({ path, body: text, contentType: 'text/csv; charset=utf-8' });
        const [withSource] = await tx
          .update(ratingPeriods)
          .set({ sourceBlobPath: path })
          .where(eq(ratingPeriods.id, p.id))
          .returning();
        return withSource!;
      }
      return p;
    });

    const result = await preview(period.id);
    await audit(db, {
      actor,
      action: 'ratings.import',
      entity: 'rating_period',
      entityId: period.id,
      diff: { label: name, filename: filename ?? null, rowCount: result.rowCount },
    });
    return { ok: true, period, preview: result, warnings };
  }

  async function publishPeriod(periodId: string, actor: Actor): Promise<RatingPeriod> {
    const now = new Date();
    const [published] = await db
      .update(ratingPeriods)
      .set({ status: 'published', publishedAt: now, updatedAt: now })
      .where(and(eq(ratingPeriods.id, periodId), eq(ratingPeriods.status, 'draft')))
      .returning();
    if (!published) {
      const [existing] = await db.select().from(ratingPeriods).where(eq(ratingPeriods.id, periodId)).limit(1);
      if (!existing) throw notFound('Rating period not found');
      throw conflict(`Only draft periods can be published (this one is ${existing.status})`);
    }
    await audit(db, {
      actor,
      action: 'ratings.publish',
      entity: 'rating_period',
      entityId: periodId,
      diff: { label: published.label },
    });
    return published;
  }

  async function listPeriods(chamber: Chamber = 'house') {
    return db.select().from(ratingPeriods).where(eq(ratingPeriods.chamber, chamber)).orderBy(asc(ratingPeriods.createdAt));
  }

  return { importRatingsCsv, publishPeriod, preview, listPeriods };
}

export type RatingsService = ReturnType<typeof createRatingsService>;

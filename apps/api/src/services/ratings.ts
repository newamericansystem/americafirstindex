import { and, asc, count, desc, eq, isNull, ne, sql } from 'drizzle-orm';
import { members, ratingPeriods, ratings, type Db } from '@afi/db';
import { formatCsvDistrict, parseDistKey, parseRatingsCsv, type CsvIssue } from '@afi/shared';
import { audit, type AuditEntry, type DbOrTx } from '../lib/audit.ts';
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

const normName = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b(jr|sr|ii|iii|iv)\b/g, '')
    .replace(/\b[a-z]\b\.?/g, '') // middle initials
    .replace(/[^a-z]+/g, ' ')
    .trim();

type Senator = { bioguideId: string; state: string; fullName: string; firstName: string | null; lastName: string | null };

/** A CSV "Member" to a current senator of that state: full name, then first + last, then a unique last name. */
export function matchSenator(state: string, member: string, senators: Senator[]): string | null {
  const pool = senators.filter((s) => s.state === state);
  const want = normName(member);
  const one = (list: Senator[]) => (list.length === 1 ? list[0]!.bioguideId : null);
  return (
    one(pool.filter((s) => normName(s.fullName) === want)) ??
    one(pool.filter((s) => s.firstName && s.lastName && normName(`${s.firstName} ${s.lastName}`) === want)) ??
    one(pool.filter((s) => s.lastName && want.split(' ').at(-1) === normName(s.lastName).split(' ').at(-1)))
  );
}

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
    chamber = 'house',
  }: {
    text: string;
    filename?: string | null;
    label: string;
    methodologyNote?: string | null;
    actor: Actor;
    chamber?: Chamber;
  }): Promise<ImportResult> {
    const name = label.trim();
    if (!name) throw badRequest('A period label is required');

    const { rows, errors, warnings } = parseRatingsCsv(text, { chamber });
    if (errors.length) return { ok: false, errors, warnings };

    // Senate rows name the member; House rows are matched by district below.
    const senators =
      chamber === 'senate'
        ? await db
            .select({
              bioguideId: members.bioguideId,
              state: members.state,
              fullName: members.fullName,
              firstName: members.firstName,
              lastName: members.lastName,
            })
            .from(members)
            .where(and(eq(members.chamber, 'senate'), eq(members.isCurrent, true)))
        : [];

    const period = await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(ratingPeriods)
        .values({
          chamber,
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
          memberName: r.member ?? null,
          bioguideId: r.state && r.member ? matchSenator(r.state, r.member, senators) : null,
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
      if (chamber === 'house') {
        await tx.execute(sql`
          UPDATE ratings r SET bioguide_id = m.bioguide_id
          FROM members m
          WHERE r.period_id = ${p.id} AND m.dist_key = r.dist_key AND m.is_current AND m.chamber = 'house'`);
      }

      await audit(tx, {
        actor,
        action: 'ratings.import',
        entity: 'rating_period',
        entityId: p.id,
        diff: { label: name, chamber, filename: filename ?? null, rowCount: rows.length },
      });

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

    return { ok: true, period, preview: await preview(period.id), warnings };
  }

  /** Fails with 404 when the period is missing and 409 when it is not a draft. */
  async function lockDraft(tx: DbOrTx, periodId: string, verb: string): Promise<RatingPeriod> {
    const [existing] = await tx.select().from(ratingPeriods).where(eq(ratingPeriods.id, periodId)).for('update').limit(1);
    if (!existing) throw notFound('Rating period not found');
    if (existing.status !== 'draft') throw conflict(`Only draft periods can be ${verb} (this one is ${existing.status})`);
    return existing;
  }

  async function publishPeriod(periodId: string, actor: Actor): Promise<RatingPeriod> {
    return db.transaction(async (tx) => {
      await lockDraft(tx, periodId, 'published');
      const now = new Date();
      const [published] = await tx
        .update(ratingPeriods)
        .set({ status: 'published', publishedAt: now, updatedAt: now })
        .where(eq(ratingPeriods.id, periodId))
        .returning();
      await audit(tx, {
        actor,
        action: 'ratings.publish',
        entity: 'rating_period',
        entityId: periodId,
        diff: { label: published!.label },
      });
      return published!;
    });
  }

  /** Drafts only; published periods are history and stay. */
  async function deleteDraft(periodId: string, actor: Actor): Promise<void> {
    await db.transaction(async (tx) => {
      const period = await lockDraft(tx, periodId, 'deleted');
      await tx.delete(ratingPeriods).where(eq(ratingPeriods.id, periodId));
      await audit(tx, {
        actor,
        action: 'ratings.delete',
        entity: 'rating_period',
        entityId: periodId,
        diff: { label: period.label, sourceFilename: period.sourceFilename },
      });
    });
  }

  async function listPeriods(chamber: Chamber = 'house') {
    return db.select().from(ratingPeriods).where(eq(ratingPeriods.chamber, chamber)).orderBy(asc(ratingPeriods.createdAt));
  }

  /** Newest first, with the number of rated districts in each. */
  async function listPeriodsWithCounts(chamber: Chamber = 'house') {
    return db
      .select({ period: ratingPeriods, rowCount: count(ratings.distKey) })
      .from(ratingPeriods)
      .leftJoin(ratings, eq(ratings.periodId, ratingPeriods.id))
      .where(eq(ratingPeriods.chamber, chamber))
      .groupBy(ratingPeriods.id)
      .orderBy(desc(ratingPeriods.createdAt));
  }

  async function getPeriod(periodId: string): Promise<RatingPeriod> {
    const [period] = await db.select().from(ratingPeriods).where(eq(ratingPeriods.id, periodId)).limit(1);
    if (!period) throw notFound('Rating period not found');
    return period;
  }

  /** Rows in district order. */
  async function periodRows(periodId: string) {
    const rows = await db.select().from(ratings).where(eq(ratings.periodId, periodId));
    return rows.sort((a, b) => compareDistKeys(a.distKey, b.distKey));
  }

  /** The period in the import CSV's column format (`AZ-05`, `WY-AL`, `-` for no adjustment). */
  async function exportCsv(periodId: string): Promise<string> {
    const period = await getPeriod(periodId);
    const senate = period.chamber === 'senate';
    const decimal = (v: string | null) => (v == null ? '-' : Number(v).toFixed(4));
    const signed = (v: string | null) => (v != null && Number(v) > 0 ? `+${decimal(v)}` : decimal(v));
    const lines = (await periodRows(periodId)).map((r) =>
      [
        ...(senate
          ? [r.distKey.split('-')[0]!, r.memberName ?? r.distKey]
          : [formatCsvDistrict(parseDistKey(r.distKey)!) ?? r.distKey]),
        r.roleLabel ?? '',
        r.immigration ?? '',
        r.economy ?? '',
        r.social ?? '',
        r.foreign ?? '',
        decimal(r.aggregate),
        signed(r.adjustment),
        decimal(r.final),
      ]
        .map((cell) => csvCell(String(cell)))
        .join(','),
    );
    return [senate ? SENATE_CSV_HEADER : CSV_HEADER, ...lines].join('\n') + '\n';
  }

  return {
    importRatingsCsv,
    publishPeriod,
    deleteDraft,
    preview,
    listPeriods,
    listPeriodsWithCounts,
    getPeriod,
    periodRows,
    exportCsv,
  };
}

const CSV_HEADER = 'District,Role,Immigration,Economy,Social,Foreign,Aggregate,Adjustment,Final';
const SENATE_CSV_HEADER = 'State,Member,Role,Immigration,Economy,Social,Foreign,Aggregate,Adjustment,Final';

const csvCell = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

export type RatingsService = ReturnType<typeof createRatingsService>;

import { and, eq, inArray, isNull, lt, notInArray, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { billSponsors, bills, members, type Db } from '@afi/db';
import type { CongressClient, RequestOptions } from './client.ts';
import {
  normalizeBill,
  normalizeListMember,
  normalizeMemberDetail,
  normalizeBillDetail,
  toBillRow,
  type FederalBillRow,
  type NormalizedMember,
  type NormalizedMemberDetail,
} from './normalize.ts';

export type Logger = {
  info(message: string, extra?: Record<string, unknown>): void;
  warn(message: string, extra?: Record<string, unknown>): void;
  error(message: string, extra?: Record<string, unknown>): void;
};

/** Only the methods the sync needs, so tests can pass a stub. */
export type CongressSource = Pick<CongressClient, 'listCurrentMembers' | 'getMember' | 'getSponsoredLegislation'> &
  Partial<Pick<CongressClient, 'getCosponsoredLegislation' | 'getBill'>>;

const DAY_MS = 24 * 60 * 60 * 1000;

function excluded(columns: Record<string, PgColumn>): Record<string, SQL> {
  return Object.fromEntries(
    Object.entries(columns).map(([key, col]) => [key, sql.raw(`excluded."${col.name}"`)]),
  );
}

type ListEntry = { member: NormalizedMember; raw: unknown; isCurrent: boolean };

/** Within one House seat, keeps the member with the latest term start as current. */
function resolveSeats(entries: ListEntry[], log: Logger): ListEntry[] {
  const holders = new Map<string, ListEntry>();
  for (const entry of entries) {
    const key = entry.member.chamber === 'house' ? entry.member.distKey : null;
    if (!key) continue;
    const other = holders.get(key);
    if (!other) {
      holders.set(key, entry);
      continue;
    }
    const [keep, drop] =
      (entry.member.termStartYear ?? 0) > (other.member.termStartYear ?? 0) ? [entry, other] : [other, entry];
    drop.isCurrent = false;
    holders.set(key, keep);
    log.warn('two current members for one House seat; keeping the later term start', {
      distKey: key,
      kept: keep.member.bioguideId,
      dropped: drop.member.bioguideId,
    });
  }
  return entries;
}

export type SyncMembersOptions = {
  log: Logger;
  detailBatch?: number;
  /** Members not seen in this run are retired only if the run saw at least this many. */
  minSeenToRetire?: number;
};

export type SyncMembersResult = {
  seen: number;
  upserted: number;
  retired: number;
  retireSkipped: boolean;
  detailsRefreshed: number;
  errors: number;
};

export async function syncMembers(
  db: Db,
  client: CongressSource,
  { log, detailBatch = 150, minSeenToRetire = 500 }: SyncMembersOptions,
): Promise<SyncMembersResult> {
  let errors = 0;
  const byId = new Map<string, ListEntry>();
  for await (const raw of client.listCurrentMembers()) {
    try {
      const member = normalizeListMember(raw);
      byId.set(member.bioguideId, { member, raw, isCurrent: true });
    } catch (err) {
      errors++;
      log.warn('skipping member that could not be normalized', { error: (err as Error).message });
    }
  }
  const entries = resolveSeats([...byId.values()], log);
  const currentIds = entries.filter((e) => e.isCurrent).map((e) => e.member.bioguideId);
  const retireSkipped = byId.size < minSeenToRetire;
  if (retireSkipped) {
    log.warn('member list looks incomplete; not retiring unseen members', { seen: byId.size, minSeenToRetire });
  }

  const now = new Date();
  let retired = 0;
  await db.transaction(async (tx) => {
    // Free each seat from its previous holder first so the one-current-member-per-seat index holds.
    const seats = new Map(
      entries
        .filter((e) => e.isCurrent && e.member.chamber === 'house' && e.member.distKey)
        .map((e) => [e.member.distKey!, e.member.bioguideId]),
    );
    if (seats.size) {
      const holders = await tx
        .select({ bioguideId: members.bioguideId, distKey: members.distKey })
        .from(members)
        .where(and(eq(members.isCurrent, true), eq(members.chamber, 'house'), inArray(members.distKey, [...seats.keys()])));
      const displaced = holders.filter((h) => seats.get(h.distKey!) !== h.bioguideId).map((h) => h.bioguideId);
      if (displaced.length) {
        await tx.update(members).set({ isCurrent: false, updatedAt: now }).where(inArray(members.bioguideId, displaced));
      }
    }

    if (entries.length) {
      await tx
        .insert(members)
        .values(entries.map(({ member, raw, isCurrent }) => ({ ...member, raw, isCurrent, syncedAt: now, updatedAt: now })))
        .onConflictDoUpdate({
          target: members.bioguideId,
          set: excluded({
            fullName: members.fullName,
            party: members.party,
            state: members.state,
            district: members.district,
            distKey: members.distKey,
            chamber: members.chamber,
            isCurrent: members.isCurrent,
            imageUrl: members.imageUrl,
            termStartYear: members.termStartYear,
            congressGovUrl: members.congressGovUrl,
            raw: members.raw,
            syncedAt: members.syncedAt,
            updatedAt: members.updatedAt,
          }),
        });
    }

    if (!retireSkipped) {
      const rows = await tx
        .update(members)
        .set({ isCurrent: false, updatedAt: now })
        .where(and(eq(members.isCurrent, true), notInArray(members.bioguideId, currentIds)))
        .returning({ bioguideId: members.bioguideId });
      retired = rows.length;
    }
  });

  const stale = await db
    .select({ bioguideId: members.bioguideId })
    .from(members)
    .where(
      and(
        eq(members.isCurrent, true),
        or(isNull(members.detailSyncedAt), lt(members.detailSyncedAt, new Date(now.getTime() - 7 * DAY_MS))),
      ),
    )
    .orderBy(sql`${members.detailSyncedAt} ASC NULLS FIRST`)
    .limit(detailBatch);

  let detailsRefreshed = 0;
  for (const { bioguideId } of stale) {
    try {
      const payload = await client.getMember(bioguideId);
      if (!payload) throw new Error('not found on Congress.gov');
      const d = normalizeMemberDetail(payload);
      await db
        .update(members)
        .set({
          firstName: d.firstName,
          lastName: d.lastName,
          officialUrl: d.officialUrl,
          phone: d.phone,
          officeAddress: d.officeAddress,
          ...(d.imageUrl ? { imageUrl: d.imageUrl } : {}),
          detailSyncedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(members.bioguideId, bioguideId));
      detailsRefreshed++;
    } catch (err) {
      errors++;
      log.warn('member detail refresh failed', { bioguideId, error: (err as Error).message });
    }
  }

  return { seen: byId.size, upserted: entries.length, retired, retireSkipped, detailsRefreshed, errors };
}

const BILL_UPDATE_COLUMNS = {
  title: bills.title,
  introducedDate: bills.introducedDate,
  latestActionText: bills.latestActionText,
  latestActionDate: bills.latestActionDate,
  url: bills.url,
  syncedAt: bills.syncedAt,
  updatedAt: bills.updatedAt,
};

/** Upserts federal `bills` rows; keeps stored subjects when the source has none (list endpoints carry none). */
export async function upsertFederalBills(db: Db | Parameters<Parameters<Db['transaction']>[0]>[0], rows: FederalBillRow[], now = new Date()) {
  if (!rows.length) return;
  await db
    .insert(bills)
    .values(rows.map((r) => ({ ...r, syncedAt: now, updatedAt: now })))
    .onConflictDoUpdate({
      target: bills.id,
      set: {
        ...excluded(BILL_UPDATE_COLUMNS),
        subjects: sql`coalesce(excluded."subjects", ${bills.subjects})`,
      },
    });
}

/**
 * Fetches a member's latest sponsored and cosponsored bills and upserts them into `bills` and `bill_sponsors`;
 * returns the number of bills stored.
 */
export async function refreshMemberBills(
  db: Db,
  client: CongressSource,
  bioguideId: string,
  { limit = 20, signal }: RequestOptions & { limit?: number } = {},
): Promise<number> {
  const [sponsored, cosponsored] = await Promise.all([
    client.getSponsoredLegislation(bioguideId, { limit, signal }),
    client.getCosponsoredLegislation?.(bioguideId, { limit, signal }) ?? Promise.resolve([]),
  ]);
  const rows = new Map<string, { row: FederalBillRow; role: 'sponsor' | 'cosponsor' }>();
  for (const [list, role] of [
    [cosponsored, 'cosponsor'],
    [sponsored, 'sponsor'],
  ] as const) {
    for (const b of list.map(normalizeBill)) {
      if (!b) continue;
      const row = toBillRow(b);
      rows.set(row.id, { row, role });
    }
  }
  const now = new Date();
  await db.transaction(async (tx) => {
    if (rows.size) {
      await upsertFederalBills(tx, [...rows.values()].map((r) => r.row), now);
      await tx
        .insert(billSponsors)
        .values([...rows.values()].map(({ row, role }) => ({ billId: row.id, personKind: 'member', personId: bioguideId, role })))
        .onConflictDoUpdate({
          target: [billSponsors.billId, billSponsors.personKind, billSponsors.personId],
          set: excluded({ role: billSponsors.role }),
        });
    }
    await tx.update(members).set({ billsSyncedAt: now }).where(eq(members.bioguideId, bioguideId));
  });
  return rows.size;
}

/**
 * Refreshes one federal bill from `/bill/{congress}/{type}/{number}` (tracked bills, admin search). Returns false
 * when Congress.gov does not know the bill.
 */
export async function refreshFederalBill(
  db: Db,
  client: CongressSource,
  bill: { congress: number; billType: string; billNumber: string },
  opts: RequestOptions = {},
): Promise<boolean> {
  if (!client.getBill) throw new Error('This Congress.gov client cannot fetch bills');
  const raw = await client.getBill(bill.congress, bill.billType, bill.billNumber, opts);
  const detail = raw ? normalizeBillDetail(raw) : null;
  if (!detail) return false;
  await db.transaction(async (tx) => {
    await upsertFederalBills(tx, [detail.row]);
    const known = detail.sponsors.length
      ? await tx.select({ id: members.bioguideId }).from(members).where(inArray(members.bioguideId, detail.sponsors))
      : [];
    if (known.length) {
      await tx
        .insert(billSponsors)
        .values(known.map((m) => ({ billId: detail.row.id, personKind: 'member', personId: m.id, role: 'sponsor' })))
        .onConflictDoUpdate({
          target: [billSponsors.billId, billSponsors.personKind, billSponsors.personId],
          set: excluded({ role: billSponsors.role }),
        });
    }
  });
  return true;
}

export type SyncMemberBillsResult = { members: number; bills: number; errors: number };

export async function syncMemberBills(
  db: Db,
  client: CongressSource,
  { log, batch = 200, limit = 20 }: { log: Logger; batch?: number; limit?: number },
): Promise<SyncMemberBillsResult> {
  const due = await db
    .select({ bioguideId: members.bioguideId })
    .from(members)
    .where(eq(members.isCurrent, true))
    .orderBy(sql`${members.billsSyncedAt} ASC NULLS FIRST`)
    .limit(batch);

  const result: SyncMemberBillsResult = { members: 0, bills: 0, errors: 0 };
  for (const { bioguideId } of due) {
    try {
      result.bills += await refreshMemberBills(db, client, bioguideId, { limit });
      result.members++;
    } catch (err) {
      result.errors++;
      log.warn('sponsored legislation refresh failed', { bioguideId, error: (err as Error).message });
    }
  }
  return result;
}

/**
 * Stores a member fetched on demand (e.g. a former member the nightly list no longer includes).
 * Inserted as not current; the nightly sync marks them current if they appear in the list.
 */
export async function insertMemberIfMissing(db: Db, detail: NormalizedMemberDetail): Promise<void> {
  const { isCurrent: _ignored, ...fields } = detail;
  await db
    .insert(members)
    .values({ ...fields, isCurrent: false, detailSyncedAt: new Date() })
    .onConflictDoNothing({ target: members.bioguideId });
}

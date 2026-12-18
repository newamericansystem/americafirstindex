import { and, eq, inArray, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import {
  ldaActivities,
  ldaClients,
  ldaContributions,
  ldaRegistrants,
  memberCommittees,
  members,
  syncCursors,
  type Db,
} from '@afi/db';
import { parseBillReferences } from '@afi/shared';
import {
  fetchCurrentLegislators,
  type CurrentLegislator,
  type FecSource,
  type LdaContributionReport,
  type LdaFiling,
  type LdaKind,
  type LdaSource,
} from './client.ts';
import { buildMatchIndex, matchContribution, normalizeOrgName } from './matching.ts';

export type Logger = {
  info(message: string, extra?: Record<string, unknown>): void;
  warn(message: string, extra?: Record<string, unknown>): void;
  error(message: string, extra?: Record<string, unknown>): void;
};

type Tx = Parameters<Parameters<Db['transaction']>[0]>[0];
type DbOrTx = Db | Tx;

function excluded(columns: Record<string, PgColumn>): Record<string, SQL> {
  return Object.fromEntries(Object.entries(columns).map(([key, col]) => [key, sql.raw(`excluded."${col.name}"`)]));
}

export async function readCursor<T>(db: DbOrTx, name: string): Promise<T | null> {
  const [row] = await db.select({ value: syncCursors.value }).from(syncCursors).where(eq(syncCursors.name, name)).limit(1);
  return (row?.value as T) ?? null;
}

export async function writeCursor(db: DbOrTx, name: string, value: unknown): Promise<void> {
  await db
    .insert(syncCursors)
    .values({ name, value, updatedAt: new Date() })
    .onConflictDoUpdate({ target: syncCursors.name, set: { value, updatedAt: new Date() } });
}

/** Where an incremental LDA sync resumes: reports posted on or after `postedAfter`, at `page`. */
export type LdaCursor = { postedAfter: string; page: number; maxPosted: string | null };

const DAY_MS = 24 * 60 * 60 * 1000;
const isoDate = (d: Date) => d.toISOString().slice(0, 10);

function postedDate(dtPosted: string | null): string | null {
  if (!dtPosted) return null;
  const t = Date.parse(dtPosted);
  return Number.isFinite(t) ? isoDate(new Date(t)) : null;
}

function str(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}

async function upsertNames(tx: Tx, table: typeof ldaRegistrants | typeof ldaClients, rows: { id: number; name: string }[]) {
  const unique = [...new Map(rows.filter((r) => Number.isInteger(r.id) && r.name).map((r) => [r.id, r])).values()];
  if (!unique.length) return;
  await tx
    .insert(table)
    .values(unique.map((r) => ({ ...r, updatedAt: new Date() })))
    .onConflictDoUpdate({ target: table.id, set: excluded({ name: table.name, updatedAt: table.updatedAt }) });
}

/** Stores one page of LD-1/LD-2 filings: registrants, clients and one row per lobbying activity. */
export async function storeFilings(db: Db, filings: LdaFiling[]): Promise<number> {
  let activities = 0;
  await db.transaction(async (tx) => {
    await upsertNames(tx, ldaRegistrants, filings.flatMap((f) => (f.registrant ? [f.registrant] : [])));
    await upsertNames(tx, ldaClients, filings.flatMap((f) => (f.client ? [f.client] : [])));
    const rows = filings.flatMap((f) => {
      if (!f.registrant || !f.client || !f.filing_document_url) return [];
      return (f.lobbying_activities ?? []).flatMap((a, itemIndex) => {
        const issueCode = str(a.general_issue_code);
        if (!issueCode) return [];
        const description = str(a.description);
        const billIds = parseBillReferences(description, f.filing_year);
        return [
          {
            filingUuid: f.filing_uuid,
            itemIndex,
            filingType: f.filing_type,
            registrantId: f.registrant!.id,
            clientId: f.client!.id,
            year: f.filing_year,
            period: f.filing_period ?? '',
            issueCode,
            description,
            billIds: billIds.length ? billIds : null,
            filingUrl: f.filing_document_url!,
            postedAt: f.dt_posted ? new Date(f.dt_posted) : null,
          },
        ];
      });
    });
    if (!rows.length) return;
    await tx
      .insert(ldaActivities)
      .values(rows)
      .onConflictDoUpdate({
        target: [ldaActivities.filingUuid, ldaActivities.itemIndex],
        set: excluded({
          issueCode: ldaActivities.issueCode,
          description: ldaActivities.description,
          billIds: ldaActivities.billIds,
          filingUrl: ldaActivities.filingUrl,
          postedAt: ldaActivities.postedAt,
        }),
      });
    activities = rows.length;
  });
  return activities;
}

function amount(v: unknown): string | null {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').replace(/[$,\s]/g, ''));
  return Number.isFinite(n) && n >= 0 ? n.toFixed(2) : null;
}

/**
 * Stores one page of LD-203 reports (one row per contribution item; existing rows and their review decisions are
 * kept) and marks the earlier reports of each filer for the same year and period as superseded.
 */
export async function storeContributions(db: Db, reports: LdaContributionReport[]): Promise<number> {
  let items = 0;
  await db.transaction(async (tx) => {
    await upsertNames(tx, ldaRegistrants, reports.flatMap((r) => (r.registrant ? [r.registrant] : [])));
    const rows = reports.flatMap((r) => {
      if (!r.filing_document_url) return [];
      return (r.contribution_items ?? []).flatMap((c, itemIndex) => {
        const value = amount(c.amount);
        const contributorName = str(c.contributor_name);
        if (value === null || !contributorName) return [];
        return [
          {
            filingUuid: r.filing_uuid,
            itemIndex,
            filingType: r.filing_type,
            year: r.filing_year,
            period: r.filing_period,
            registrantId: r.registrant?.id ?? null,
            lobbyistId: r.lobbyist?.id ?? null,
            contributorName,
            payeeName: str(c.payee_name),
            honoreeName: str(c.honoree_name),
            contributionType: str(c.contribution_type),
            amount: value,
            date: str(c.date),
            filingUrl: r.filing_document_url!,
            postedAt: r.dt_posted ? new Date(r.dt_posted) : null,
          },
        ];
      });
    });
    if (rows.length) {
      const inserted = await tx
        .insert(ldaContributions)
        .values(rows)
        .onConflictDoNothing({ target: [ldaContributions.filingUuid, ldaContributions.itemIndex] })
        .returning({ id: ldaContributions.id });
      items = inserted.length;
    }
    for (const r of reports) {
      if (!r.dt_posted || r.filing_year == null || !r.filing_period) continue;
      await tx
        .update(ldaContributions)
        .set({ superseded: true, updatedAt: new Date() })
        .where(
          and(
            r.registrant ? eq(ldaContributions.registrantId, r.registrant.id) : isNull(ldaContributions.registrantId),
            r.lobbyist ? eq(ldaContributions.lobbyistId, r.lobbyist.id) : isNull(ldaContributions.lobbyistId),
            eq(ldaContributions.year, r.filing_year),
            eq(ldaContributions.period, r.filing_period),
            ne(ldaContributions.filingUuid, r.filing_uuid),
            lt(ldaContributions.postedAt, new Date(r.dt_posted)),
            eq(ldaContributions.superseded, false),
          ),
        );
    }
  });
  return items;
}

export type SyncLdaOptions = {
  log: Logger;
  now?: Date;
  /** First run: reports posted since January 1 this many years back (2 → the last two years). */
  backfillYears?: number;
  /** Stop after this many API requests; the next run resumes where this one stopped. */
  maxRequests?: number;
  /** Stop starting new requests after this time. */
  deadline?: Date;
};

export type SyncLdaKindResult = { pages: number; stored: number; complete: boolean; postedAfter: string };
export type SyncLdaResult = {
  contributions: SyncLdaKindResult;
  filings: SyncLdaKindResult;
  matching: MatchResult;
};

async function syncKind(
  db: Db,
  source: LdaSource,
  kind: LdaKind,
  budget: { requests: number; deadline: number },
  { log, now, backfillYears }: { log: Logger; now: Date; backfillYears: number },
): Promise<SyncLdaKindResult> {
  const name = `lda:${kind}`;
  const start: LdaCursor = (await readCursor<LdaCursor>(db, name)) ?? {
    postedAfter: `${now.getUTCFullYear() - (backfillYears - 1)}-01-01`,
    page: 1,
    maxPosted: null,
  };
  let { page, maxPosted } = start;
  const result: SyncLdaKindResult = { pages: 0, stored: 0, complete: false, postedAfter: start.postedAfter };

  while (budget.requests > 0 && Date.now() < budget.deadline) {
    budget.requests--;
    const body =
      kind === 'filings'
        ? await source.page('filings', start.postedAfter, page)
        : await source.page('contributions', start.postedAfter, page);
    result.pages++;
    result.stored +=
      kind === 'filings'
        ? await storeFilings(db, body.results as LdaFiling[])
        : await storeContributions(db, body.results as LdaContributionReport[]);
    for (const r of body.results) {
      const d = postedDate(r.dt_posted);
      if (d && (!maxPosted || d > maxPosted)) maxPosted = d;
    }
    if (body.next) {
      page++;
      await writeCursor(db, name, { postedAfter: start.postedAfter, page, maxPosted } satisfies LdaCursor);
      continue;
    }
    // Caught up. Start the next run a day before the newest report seen: the overlap is stored idempotently.
    const next = maxPosted ? isoDate(new Date(Date.parse(maxPosted) - DAY_MS)) : start.postedAfter;
    await writeCursor(db, name, { postedAfter: next > start.postedAfter ? next : start.postedAfter, page: 1, maxPosted: null });
    result.complete = true;
    break;
  }
  if (!result.complete) log.info(`LDA ${kind}: stopped at page ${page}; the next run resumes there`, { postedAfter: start.postedAfter });
  return result;
}

/**
 * Daily LDA sync: LD-203 contribution reports, then LD-1/LD-2 filings, posted since the last run (the last two
 * years on the first run, which spans several runs at the API's rate limit), then contribution matching.
 */
export async function syncLda(
  db: Db,
  source: LdaSource,
  { log, now = new Date(), backfillYears = 2, maxRequests = 2_000, deadline }: SyncLdaOptions,
): Promise<SyncLdaResult> {
  const budget = { requests: maxRequests, deadline: (deadline ?? new Date(Date.now() + 25 * 60_000)).getTime() };
  const opts = { log, now, backfillYears };
  const contributions = await syncKind(db, source, 'contributions', budget, opts);
  const filings = await syncKind(db, source, 'filings', budget, opts);
  const matching = await runMatching(db);
  return { contributions, filings, matching };
}

export type MatchResult = { checked: number; approved: number; suggested: number };

/**
 * Re-evaluates contributions that are unmatched, or suggested by the honoree rule, against the current committees
 * and members. Staff decisions (`staff`, `rejected`) and approved matches are never changed.
 */
export async function runMatching(db: Db): Promise<MatchResult> {
  const committees = await db
    .select({ bioguideId: memberCommittees.bioguideId, normalizedName: memberCommittees.normalizedName })
    .from(memberCommittees);
  const current = await db
    .select({
      bioguideId: members.bioguideId,
      fullName: members.fullName,
      firstName: members.firstName,
      lastName: members.lastName,
      nickname: members.nickname,
    })
    .from(members)
    .where(eq(members.isCurrent, true));
  const index = buildMatchIndex(committees, current);

  const candidates = await db
    .select({
      id: ldaContributions.id,
      payeeName: ldaContributions.payeeName,
      honoreeName: ldaContributions.honoreeName,
      bioguideId: ldaContributions.bioguideId,
      matchMethod: ldaContributions.matchMethod,
      matchStatus: ldaContributions.matchStatus,
    })
    .from(ldaContributions)
    .where(
      or(
        and(eq(ldaContributions.matchStatus, 'unmatched'), isNull(ldaContributions.matchMethod)),
        and(eq(ldaContributions.matchStatus, 'suggested'), eq(ldaContributions.matchMethod, 'honoree_exact')),
      ),
    );

  const result: MatchResult = { checked: candidates.length, approved: 0, suggested: 0 };
  const updates = new Map<string, { bioguideId: string | null; matchMethod: string | null; matchStatus: string; ids: string[] }>();
  for (const c of candidates) {
    const m = matchContribution(c, index);
    const next = m ?? { bioguideId: null, matchMethod: null, matchStatus: 'unmatched' };
    if (m?.matchStatus === 'approved') result.approved++;
    if (m?.matchStatus === 'suggested') result.suggested++;
    if (next.bioguideId === c.bioguideId && next.matchMethod === c.matchMethod && next.matchStatus === c.matchStatus) continue;
    const key = `${next.bioguideId}|${next.matchMethod}|${next.matchStatus}`;
    const group = updates.get(key) ?? { ...next, ids: [] };
    group.ids.push(c.id);
    updates.set(key, group);
  }
  for (const { ids, ...set } of updates.values()) {
    for (let i = 0; i < ids.length; i += 1000) {
      await db
        .update(ldaContributions)
        .set({ ...set, updatedAt: new Date() })
        .where(inArray(ldaContributions.id, ids.slice(i, i + 1000)));
    }
  }
  return result;
}

export type SyncMemberCommitteesResult = {
  members: number;
  withFecIds: number;
  committees: number;
  membersWithCommittee: number;
  coverage: number;
};

const FEC_BATCH = 50;

/**
 * Weekly: bioguide → FEC candidate IDs from `legislators-current`, then each candidate's principal and authorized
 * committees and leadership PACs from OpenFEC. Also stores nicknames for honoree matching.
 */
export async function syncMemberCommittees(
  db: Db,
  fec: FecSource,
  { log, legislators }: { log: Logger; legislators?: CurrentLegislator[] },
): Promise<SyncMemberCommitteesResult> {
  const people = legislators ?? (await fetchCurrentLegislators());
  const current = await db.select({ id: members.bioguideId }).from(members).where(eq(members.isCurrent, true));
  const currentIds = new Set(current.map((m) => m.id));

  const byFecId = new Map<string, string>();
  for (const p of people) {
    if (!currentIds.has(p.id.bioguide)) continue;
    for (const fecId of p.id.fec ?? []) byFecId.set(fecId, p.id.bioguide);
    await db
      .update(members)
      .set({ nickname: p.name.nickname ?? null })
      .where(and(eq(members.bioguideId, p.id.bioguide), sql`${members.nickname} IS DISTINCT FROM ${p.name.nickname ?? null}`));
  }

  const rows = new Map<string, { bioguideId: string; fecCommitteeId: string; name: string; normalizedName: string; designation: string | null }>();
  const fecIds = [...byFecId.keys()];
  for (let i = 0; i < fecIds.length; i += FEC_BATCH) {
    const batch = fecIds.slice(i, i + FEC_BATCH);
    for (const filter of ['candidate_id', 'sponsor_candidate_id'] as const) {
      for (const c of await fec.committees(filter, batch)) {
        const linked = filter === 'candidate_id' ? c.candidate_ids : c.sponsor_candidate_ids;
        for (const candidateId of linked ?? []) {
          const bioguideId = byFecId.get(candidateId);
          if (!bioguideId || !c.name) continue;
          const designation = filter === 'sponsor_candidate_id' ? 'D' : c.designation;
          rows.set(`${bioguideId}|${c.committee_id}`, {
            bioguideId,
            fecCommitteeId: c.committee_id,
            name: c.name,
            normalizedName: normalizeOrgName(c.name),
            designation,
          });
        }
      }
    }
  }

  const membersWithCommittee = new Set([...rows.values()].map((r) => r.bioguideId)).size;
  const result: SyncMemberCommitteesResult = {
    members: currentIds.size,
    withFecIds: new Set(byFecId.values()).size,
    committees: rows.size,
    membersWithCommittee,
    coverage: currentIds.size ? Math.round((membersWithCommittee / currentIds.size) * 1000) / 10 : 0,
  };
  if (!rows.size) {
    log.warn('syncMemberCommittees found no committees; keeping the stored ones', result);
    return result;
  }
  const now = new Date();
  await db.transaction(async (tx) => {
    await tx.delete(memberCommittees);
    const values = [...rows.values()].map((r) => ({ ...r, syncedAt: now }));
    for (let i = 0; i < values.length; i += 1000) await tx.insert(memberCommittees).values(values.slice(i, i + 1000));
  });
  return result;
}

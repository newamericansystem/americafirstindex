import { and, eq, inArray, notInArray, sql, type SQL } from 'drizzle-orm';
import type { PgColumn } from 'drizzle-orm/pg-core';
import { unzipSync, strFromU8 } from 'fflate';
import { billSponsors, bills, stateLegislators, syncCursors, trackedBills, type Db } from '@afi/db';
import { getJson, HttpJsonError, stateBillId, TokenBucket } from '@afi/shared';
import { csvRecords } from './csv.ts';
import { LEGISLATURE_STATES, type Logger } from './sync.ts';

export const OPENSTATES_API = 'https://v3.openstates.org/';

/** Open States v3, `X-API-KEY` auth, rate limited by a token bucket and a per-run request budget. */
export class OpenStatesClient {
  readonly #key: string;
  readonly #fetch: typeof fetch;
  readonly #bucket: TokenBucket;
  /** Requests left in this run; `budgetLeft() <= 0` means stop. */
  #budget: number;

  constructor({
    apiKey,
    fetch: fetchImpl = globalThis.fetch,
    perMinute = 10,
    maxRequests = 450,
  }: { apiKey: string; fetch?: typeof fetch; perMinute?: number; maxRequests?: number }) {
    if (!apiKey) throw new Error('OpenStatesClient requires an apiKey');
    this.#key = apiKey;
    this.#fetch = fetchImpl;
    this.#bucket = new TokenBucket({ perMinute, burst: Math.min(5, perMinute) });
    this.#budget = maxRequests;
  }

  budgetLeft() {
    return this.#budget;
  }

  async get(path: string, params: [string, string][] = [], { allow404 = false } = {}): Promise<any> {
    if (this.#budget <= 0) throw new BudgetExhausted();
    this.#budget--;
    const url = new URL(path, OPENSTATES_API);
    for (const [k, v] of params) url.searchParams.append(k, v);
    return getJson(url, {
      fetch: this.#fetch,
      headers: { 'x-api-key': this.#key },
      bucket: this.#bucket,
      label: `${url.pathname}?${url.searchParams}`,
      allow404,
    });
  }

  /** The state's legislative sessions, with bulk download links. */
  async sessions(state: string): Promise<ApiSession[]> {
    const body = await this.get(`jurisdictions/ocd-jurisdiction/country:us/state:${state.toLowerCase()}/government`, [
      ['include', 'legislative_sessions'],
    ]);
    return body?.legislative_sessions ?? [];
  }

  /** One page of bills with sponsorships and sources. */
  async bills(params: [string, string][], page: number): Promise<{ results: ApiBill[]; maxPage: number }> {
    const body = await this.get('bills', [
      ...params,
      ['include', 'sponsorships'],
      ['include', 'sources'],
      ['per_page', '20'],
      ['page', String(page)],
    ]);
    return { results: body?.results ?? [], maxPage: body?.pagination?.max_page ?? 1 };
  }

  /** A bill by its Open States id ("ocd-bill/..."), or null. */
  async bill(openStatesId: string): Promise<ApiBill | null> {
    return this.get(`bills/${openStatesId}`, [['include', 'sponsorships'], ['include', 'sources']], { allow404: true });
  }

  /** A bill by jurisdiction, session and identifier ("HB 5"), or null. */
  async billByIdentifier(state: string, session: string, identifier: string): Promise<ApiBill | null> {
    return this.get(
      `bills/${state.toLowerCase()}/${encodeURIComponent(session)}/${encodeURIComponent(identifier)}`,
      [['include', 'sponsorships'], ['include', 'sources']],
      { allow404: true },
    );
  }
}

export class BudgetExhausted extends Error {
  constructor() {
    super('Open States request budget for this run is used up');
    this.name = 'BudgetExhausted';
  }
}

export type ApiSession = {
  identifier: string;
  name?: string;
  classification?: string; // 'primary' | 'special'
  start_date?: string;
  end_date?: string;
  downloads?: { data_type?: string; url?: string; updated_at?: string }[];
};

export type ApiBill = {
  id: string;
  session: string;
  jurisdiction?: { id?: string; name?: string };
  identifier: string;
  title: string;
  subject?: string[];
  first_action_date?: string | null;
  latest_action_date?: string | null;
  latest_action_description?: string | null;
  openstates_url?: string;
  updated_at?: string;
  sponsorships?: { name?: string; primary?: boolean; entity_type?: string; person?: { id?: string } | null }[];
  sources?: { url?: string }[];
};

type BillRow = typeof bills.$inferInsert;
type SponsorRow = { billId: string; personId: string; role: 'sponsor' | 'cosponsor' };

const dateOnly = (v: string | null | undefined) => (v && /^\d{4}-\d{2}-\d{2}/.test(v) ? v.slice(0, 10) : null);

/** API bill → `bills` row and its sponsorships (Open States person ids). */
export function apiBillToRows(state: string, b: ApiBill, now: Date): { row: BillRow; sponsors: SponsorRow[] } {
  const id = stateBillId(state, b.session, b.identifier);
  const url = b.sources?.find((s) => s.url)?.url ?? b.openstates_url ?? null;
  return {
    row: {
      id,
      jurisdiction: state.toLowerCase(),
      session: b.session,
      identifier: b.identifier,
      title: b.title || '(No title)',
      subjects: b.subject?.length ? b.subject : null,
      introducedDate: dateOnly(b.first_action_date),
      latestActionText: b.latest_action_description ?? null,
      latestActionDate: dateOnly(b.latest_action_date),
      url,
      source: 'openstates',
      sourceId: b.id,
      syncedAt: now,
      updatedAt: now,
    },
    sponsors: (b.sponsorships ?? []).flatMap((s) =>
      s.person?.id ? [{ billId: id, personId: s.person.id, role: s.primary ? ('sponsor' as const) : ('cosponsor' as const) }] : [],
    ),
  };
}

function excluded(columns: Record<string, PgColumn>): Record<string, SQL> {
  return Object.fromEntries(Object.entries(columns).map(([key, col]) => [key, sql.raw(`excluded."${col.name}"`)]));
}

/** Upserts bills and the sponsorships of people we know (`state_legislators`); returns the number of bills. */
export async function storeStateBills(db: Db, rows: { row: BillRow; sponsors: SponsorRow[] }[]): Promise<number> {
  if (!rows.length) return 0;
  const unique = [...new Map(rows.map((r) => [r.row.id, r])).values()];
  await db.transaction(async (tx) => {
    for (let i = 0; i < unique.length; i += 500) {
      await tx
        .insert(bills)
        .values(unique.slice(i, i + 500).map((r) => r.row))
        .onConflictDoUpdate({
          target: bills.id,
          set: excluded({
            title: bills.title,
            subjects: bills.subjects,
            introducedDate: bills.introducedDate,
            latestActionText: bills.latestActionText,
            latestActionDate: bills.latestActionDate,
            url: bills.url,
            sourceId: bills.sourceId,
            syncedAt: bills.syncedAt,
            updatedAt: bills.updatedAt,
          }),
        });
    }
    const sponsors = unique.flatMap((r) => r.sponsors);
    const people = [...new Set(sponsors.map((s) => s.personId))];
    const known = new Set<string>();
    for (let i = 0; i < people.length; i += 1000) {
      const found = await tx
        .select({ id: stateLegislators.id })
        .from(stateLegislators)
        .where(inArray(stateLegislators.id, people.slice(i, i + 1000)));
      for (const f of found) known.add(f.id);
    }
    const values = [
      ...new Map(
        sponsors
          .filter((s) => known.has(s.personId))
          .map((s) => [`${s.billId}|${s.personId}`, { billId: s.billId, personKind: 'state_legislator', personId: s.personId, role: s.role }]),
      ).values(),
    ];
    for (let i = 0; i < values.length; i += 1000) {
      await tx
        .insert(billSponsors)
        .values(values.slice(i, i + 1000))
        .onConflictDoUpdate({
          target: [billSponsors.billId, billSponsors.personKind, billSponsors.personId],
          set: excluded({ role: billSponsors.role }),
        });
    }
  });
  return unique.length;
}

/**
 * `keep`: the two most recent regular sessions and any special session that started after the older one, newest
 * first. `current`: the latest regular session and the special sessions after it (what the first run loads).
 */
export function sessionsToKeep(sessions: ApiSession[]): { keep: string[]; current: string[] } {
  const dated = [...sessions].sort((a, b) => (b.start_date ?? '').localeCompare(a.start_date ?? ''));
  const regular = dated.filter((s) => (s.classification ?? 'primary') !== 'special').slice(0, 2);
  if (!regular.length) {
    const ids = dated.slice(0, 2).map((s) => s.identifier);
    return { keep: ids, current: ids.slice(0, 1) };
  }
  const since = (start: string) => dated.filter((s) => regular.includes(s) || (s.start_date ?? '') >= start);
  return {
    keep: since(regular.at(-1)!.start_date ?? '').map((s) => s.identifier),
    current: since(regular[0]!.start_date ?? '').filter((s) => s !== regular[1]).map((s) => s.identifier),
  };
}

/**
 * Reads an Open States session CSV zip (`{ST}_{session}_bills.csv`, `..._sponsorships.csv`, `..._bill_sources.csv`)
 * into rows. Column names are looked up leniently; null when the files are not as expected.
 */
export function parseSessionZip(state: string, zip: Uint8Array, now: Date): { row: BillRow; sponsors: SponsorRow[] }[] | null {
  const files = unzipSync(zip);
  const find = (suffix: string) => {
    const name = Object.keys(files).find((n) => n.toLowerCase().endsWith(suffix));
    return name ? csvRecords(strFromU8(files[name]!)) : null;
  };
  const billRecords = find('_bills.csv');
  if (!billRecords?.length) return null;
  const col = (rec: Record<string, string>, ...names: string[]) => {
    for (const n of names) if (rec[n]) return rec[n]!;
    return '';
  };
  if (!('id' in billRecords[0]!) || !('identifier' in billRecords[0]!) || !('title' in billRecords[0]!)) return null;

  const sources = new Map<string, string>();
  for (const s of find('_bill_sources.csv') ?? []) {
    const billId = col(s, 'bill_id');
    if (billId && s.url && !sources.has(billId)) sources.set(billId, s.url);
  }
  const sponsorsByBill = new Map<string, { person: string; primary: boolean }[]>();
  for (const s of find('_sponsorships.csv') ?? []) {
    const billId = col(s, 'bill_id');
    const person = col(s, 'person_id');
    if (!billId || !person) continue;
    const list = sponsorsByBill.get(billId) ?? [];
    list.push({ person, primary: /^(true|t|1)$/i.test(col(s, 'primary')) });
    sponsorsByBill.set(billId, list);
  }
  // Latest action per bill when bills.csv lacks it.
  const latest = new Map<string, { date: string; text: string }>();
  if (!('latest_action_date' in billRecords[0]!)) {
    for (const a of find('_actions.csv') ?? []) {
      const billId = col(a, 'bill_id');
      const date = dateOnly(col(a, 'date'));
      if (!billId || !date) continue;
      const prev = latest.get(billId);
      if (!prev || date >= prev.date) latest.set(billId, { date, text: col(a, 'description') });
    }
  }

  return billRecords.flatMap((r) => {
    const session = col(r, 'session_identifier', 'legislative_session', 'session');
    if (!r.id || !r.identifier || !session) return [];
    const subjects = col(r, 'subject')
      .replace(/^\{|\}$/g, '')
      .split(/[;,]/)
      .map((s) => s.replace(/^"|"$/g, '').trim())
      .filter(Boolean);
    const id = stateBillId(state, session, r.identifier);
    const action = latest.get(r.id);
    return [
      {
        row: {
          id,
          jurisdiction: state.toLowerCase(),
          session,
          identifier: r.identifier,
          title: r.title || '(No title)',
          subjects: subjects.length ? subjects : null,
          introducedDate: dateOnly(col(r, 'first_action_date')),
          latestActionText: col(r, 'latest_action_description') || action?.text || null,
          latestActionDate: dateOnly(col(r, 'latest_action_date')) ?? action?.date ?? null,
          url: sources.get(r.id) ?? null,
          source: 'openstates',
          sourceId: r.id,
          syncedAt: now,
          updatedAt: now,
        },
        sponsors: (sponsorsByBill.get(r.id) ?? []).map((s) => ({
          billId: id,
          personId: s.person,
          role: s.primary ? ('sponsor' as const) : ('cosponsor' as const),
        })),
      },
    ];
  });
}

/** Per-state resume point (`sync_cursors` row `openstates:{st}`). */
export type StateBillsCursor = {
  sessions: string[]; // kept sessions, newest first
  current: string[]; // sessions the first run loads
  sessionsCheckedAt: string | null;
  /** Sessions whose bills have been fully loaded. */
  backfilled: string[];
  /** In-progress API backfill. */
  backfillPage: number;
  /** ISO time of the last completed incremental run; null until the backfill is done. */
  updatedSince: string | null;
  /** In-progress incremental run. */
  page: number;
  runStartedAt: string | null;
};

const SESSIONS_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export type SyncStateBillsOptions = {
  log: Logger;
  states?: string[];
  fetch?: typeof fetch;
  now?: Date;
};

export type SyncStateBillsResult = {
  states: number;
  bills: number;
  removed: number;
  bulkLoaded: string[];
  failedStates: string[];
  budgetExhausted: boolean;
};

async function bulkBackfill(
  db: Db,
  state: string,
  session: ApiSession | undefined,
  fetchImpl: typeof fetch,
  now: Date,
  log: Logger,
): Promise<number | null> {
  const url = session?.downloads?.find((d) => d.data_type === 'csv' && d.url)?.url;
  if (!url) return null;
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(120_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const rows = parseSessionZip(state, new Uint8Array(await res.arrayBuffer()), now);
    if (!rows) {
      log.warn('Open States session CSV has unexpected columns; using the API instead', { state, session: session!.identifier });
      return null;
    }
    return await storeStateBills(db, rows);
  } catch (err) {
    log.warn('Open States session CSV download failed; using the API instead', { state, error: (err as Error).message });
    return null;
  }
}

/**
 * Daily: per state, loads the current session once (from the session CSV download when available, else the API),
 * then bills updated since the last run. Only the current and previous sessions are kept (tracked bills always are).
 * Stops when the run's request budget is used up; the next run resumes from the stored cursor.
 */
export async function syncStateBills(
  db: Db,
  client: OpenStatesClient,
  { log, states, fetch: fetchImpl = globalThis.fetch, now = new Date() }: SyncStateBillsOptions,
): Promise<SyncStateBillsResult> {
  const result: SyncStateBillsResult = { states: 0, bills: 0, removed: 0, bulkLoaded: [], failedStates: [], budgetExhausted: false };

  for (const state of states ?? LEGISLATURE_STATES) {
    const name = `openstates:${state.toLowerCase()}`;
    const [stored] = await db.select({ value: syncCursors.value }).from(syncCursors).where(eq(syncCursors.name, name));
    const cursor: StateBillsCursor = {
      sessions: [],
      current: [],
      sessionsCheckedAt: null,
      backfilled: [],
      backfillPage: 1,
      updatedSince: null,
      page: 1,
      runStartedAt: null,
      ...(stored?.value as Partial<StateBillsCursor> | undefined),
    };
    const save = () =>
      db
        .insert(syncCursors)
        .values({ name, value: cursor, updatedAt: new Date() })
        .onConflictDoUpdate({ target: syncCursors.name, set: { value: cursor, updatedAt: new Date() } });

    try {
      let apiSessions: ApiSession[] | null = null;
      if (!cursor.sessionsCheckedAt || now.getTime() - Date.parse(cursor.sessionsCheckedAt) > SESSIONS_TTL_MS) {
        apiSessions = await client.sessions(state);
        const { keep, current } = sessionsToKeep(apiSessions);
        if (keep.length) {
          cursor.sessions = keep;
          cursor.current = current;
          cursor.sessionsCheckedAt = now.toISOString();
          await save();
          const removed = await db
            .delete(bills)
            .where(
              and(
                eq(bills.jurisdiction, state.toLowerCase()),
                notInArray(bills.session, keep),
                notInArray(bills.id, db.select({ id: trackedBills.billId }).from(trackedBills)),
              ),
            )
            .returning({ id: bills.id });
          result.removed += removed.length;
        }
      }
      if (!cursor.sessions.length) {
        log.warn('Open States lists no sessions; state skipped', { state });
        result.failedStates.push(state);
        continue;
      }

      const pending = cursor.current.filter((s) => !cursor.backfilled.includes(s));
      if (pending.length) {
        const startedAt = now.toISOString();
        for (const session of pending) {
          apiSessions ??= cursor.backfillPage === 1 ? await client.sessions(state) : null;
          const bulk =
            cursor.backfillPage === 1
              ? await bulkBackfill(db, state, apiSessions?.find((s) => s.identifier === session), fetchImpl, now, log)
              : null;
          if (bulk !== null) {
            result.bills += bulk;
            if (!result.bulkLoaded.includes(state)) result.bulkLoaded.push(state);
          } else {
            for (;;) {
              const { results, maxPage } = await client.bills([['jurisdiction', state.toLowerCase()], ['session', session]], cursor.backfillPage);
              result.bills += await storeStateBills(db, results.map((b) => apiBillToRows(state, b, now)));
              if (cursor.backfillPage >= maxPage) break;
              cursor.backfillPage++;
              await save();
            }
          }
          cursor.backfilled = [...cursor.backfilled.filter((s) => cursor.sessions.includes(s)), session];
          cursor.backfillPage = 1;
          await save();
        }
        cursor.updatedSince ??= startedAt;
        await save();
      } else if (cursor.updatedSince) {
        cursor.runStartedAt ??= now.toISOString();
        for (;;) {
          const { results, maxPage } = await client.bills(
            [
              ['jurisdiction', state.toLowerCase()],
              ['updated_since', cursor.updatedSince.slice(0, 19)],
              ['sort', 'updated_asc'],
            ],
            cursor.page,
          );
          const kept = results.filter((b) => cursor.sessions.includes(b.session));
          result.bills += await storeStateBills(db, kept.map((b) => apiBillToRows(state, b, now)));
          if (cursor.page >= maxPage) break;
          cursor.page++;
          await save();
        }
        cursor.updatedSince = cursor.runStartedAt;
        cursor.runStartedAt = null;
        cursor.page = 1;
        await save();
      }
      result.states++;
    } catch (err) {
      if (err instanceof BudgetExhausted) {
        result.budgetExhausted = true;
        log.info('Open States request budget used up; the next run resumes here', { state });
        break;
      }
      const status = err instanceof HttpJsonError ? err.status : null;
      log.error('Open States bill sync failed for a state', { state, status, error: (err as Error).message });
      result.failedStates.push(state);
      if (status === 429) break;
    }
  }
  return result;
}

/** Refreshes one state bill (tracked bills, admin search); false when Open States does not know it. */
export async function refreshStateBill(
  db: Db,
  client: OpenStatesClient,
  bill: { state: string; sourceId?: string | null; session?: string; identifier?: string },
  now = new Date(),
): Promise<string | null> {
  const raw = bill.sourceId
    ? await client.bill(bill.sourceId)
    : bill.session && bill.identifier
      ? await client.billByIdentifier(bill.state, bill.session, bill.identifier)
      : null;
  if (!raw) return null;
  const rows = apiBillToRows(bill.state, raw, now);
  await storeStateBills(db, [rows]);
  return rows.row.id;
}

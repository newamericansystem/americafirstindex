import { and, count, eq, notInArray, sql } from 'drizzle-orm';
import { stateLegislators, type Db } from '@afi/db';
import { STATE_NAMES } from '@afi/shared';
import overridesFile from '../../../data/boundaries/sld-overrides.json' with { type: 'json' };
import { chamberType, matchDistrict, parseLegislatorsCsv, type BoundaryRef, type Chamber, type Legislator } from './legislators.ts';

export type Logger = {
  info(message: string, extra?: Record<string, unknown>): void;
  warn(message: string, extra?: Record<string, unknown>): void;
  error(message: string, extra?: Record<string, unknown>): void;
};

/** Manual district matches, committed in `data/boundaries/sld-overrides.json`. */
export const SLD_OVERRIDES: Record<string, string> = overridesFile as Record<string, string>;

/** States with a legislature: the 50 states (DC has a council and no legislative districts). */
export const LEGISLATURE_STATES = Object.keys(STATE_NAMES).filter((s) => s !== 'DC');

export const bulkCsvUrl = (state: string) => `https://data.openstates.org/people/current/${state.toLowerCase()}.csv`;

/** Retirement is skipped for a state whose file has fewer rows than this share of its current rows. */
const MIN_SHARE_TO_RETIRE = 0.5;

export type UnmatchedDistrict = { state: string; chamber: Chamber; district: string; reason: 'unmatched' | 'ambiguous' };

export type SyncStateLegislatorsOptions = {
  log: Logger;
  states?: string[];
  fetch?: typeof fetch;
  /** Open States API v3 key; used only when a bulk CSV cannot be downloaded. */
  apiKey?: string | null;
  overrides?: Record<string, string>;
  now?: Date;
};

export type SyncStateLegislatorsResult = {
  states: number;
  upserted: number;
  retired: number;
  failedStates: string[];
  retirementSkipped: string[];
  matched: Record<'override' | 'name' | 'code' | 'computed', number>;
  unmatched: UnmatchedDistrict[];
};

async function downloadCsv(state: string, fetchImpl: typeof fetch): Promise<string> {
  const res = await fetchImpl(bulkCsvUrl(state), { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

type ApiPerson = {
  id: string;
  name: string;
  party?: string;
  email?: string;
  image?: string;
  current_role?: { org_classification?: string; district?: string } | null;
  links?: { url?: string }[];
  offices?: { classification?: string; voice?: string | null }[];
};

/** Fallback: Open States API v3 `/people`, paged 50 at a time per chamber. */
async function fetchFromApi(state: string, apiKey: string, fetchImpl: typeof fetch): Promise<Legislator[]> {
  const out: Legislator[] = [];
  for (const org of ['upper', 'lower', 'legislature'] as const) {
    for (let page = 1; page <= 20; page++) {
      const url =
        `https://v3.openstates.org/people?jurisdiction=${state.toLowerCase()}&org_classification=${org}` +
        `&include=links&include=offices&per_page=50&page=${page}`;
      const res = await fetchImpl(url, { headers: { 'X-API-KEY': apiKey }, signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`Open States API ${org} page ${page}: HTTP ${res.status}`);
      const body = (await res.json()) as { results: ApiPerson[]; pagination?: { max_page?: number } };
      for (const p of body.results) {
        const district = p.current_role?.district;
        if (!district) continue;
        const voice = (kind: string) => p.offices?.find((o) => o.classification === kind)?.voice ?? null;
        out.push({
          id: p.id,
          state,
          chamber: org,
          district,
          name: p.name,
          party: p.party ?? null,
          email: p.email || null,
          phone: voice('capitol'),
          districtPhone: voice('district'),
          imageUrl: p.image || null,
          websiteUrl: p.links?.[0]?.url ?? null,
        });
      }
      if (page >= (body.pagination?.max_page ?? 1)) break;
    }
  }
  return out;
}

async function loadBoundaries(db: Db, state: string) {
  const { rows } = await db.execute<BoundaryRef & { type: 'sldu' | 'sldl' }>(
    sql`SELECT type, key, code, name FROM boundaries WHERE state = ${state} AND type IN ('sldu', 'sldl')`,
  );
  return { sldu: rows.filter((r) => r.type === 'sldu'), sldl: rows.filter((r) => r.type === 'sldl') };
}

/**
 * Weekly: downloads each state's current legislators, upserts them with their matched `boundaryKey`, and retires
 * people no longer listed (unless the file shrank by half, which suggests a bad download). A state whose file
 * cannot be fetched keeps its rows unchanged.
 */
export async function syncStateLegislators(db: Db, opts: SyncStateLegislatorsOptions): Promise<SyncStateLegislatorsResult> {
  const { log } = opts;
  const fetchImpl = opts.fetch ?? fetch;
  const overrides = opts.overrides ?? SLD_OVERRIDES;
  const now = opts.now ?? new Date();
  const apiKey = opts.apiKey && !opts.apiKey.startsWith('@Microsoft.KeyVault') ? opts.apiKey : null;
  const result: SyncStateLegislatorsResult = {
    states: 0,
    upserted: 0,
    retired: 0,
    failedStates: [],
    retirementSkipped: [],
    matched: { override: 0, name: 0, code: 0, computed: 0 },
    unmatched: [],
  };

  for (const state of opts.states ?? LEGISLATURE_STATES) {
    let legislators: Legislator[];
    try {
      const { legislators: parsed, skipped } = parseLegislatorsCsv(await downloadCsv(state, fetchImpl), state);
      if (skipped) log.warn('Open States rows skipped (no id, name, district or chamber)', { state, skipped });
      legislators = parsed;
    } catch (err) {
      if (!apiKey) {
        log.warn('Open States bulk file unavailable and no OPENSTATES_API_KEY; state skipped', {
          state,
          error: (err as Error).message,
        });
        result.failedStates.push(state);
        continue;
      }
      try {
        legislators = await fetchFromApi(state, apiKey, fetchImpl);
      } catch (apiErr) {
        log.error('Open States download failed; state skipped', { state, error: (apiErr as Error).message });
        result.failedStates.push(state);
        continue;
      }
    }
    if (!legislators.length) {
      log.warn('Open States returned no legislators; state skipped', { state });
      result.failedStates.push(state);
      continue;
    }

    const bounds = await loadBoundaries(db, state);
    const rows = legislators.map((l) => {
      const m = matchDistrict(state, l.chamber, l.district, bounds[chamberType(l.chamber, state)], overrides);
      if (m.how === 'unmatched' || m.how === 'ambiguous') {
        result.unmatched.push({ state, chamber: l.chamber, district: l.district, reason: m.how });
      } else result.matched[m.how]++;
      return { ...l, boundaryKey: m.key, isCurrent: true, syncedAt: now, updatedAt: now };
    });
    // Several people can share a multi-member district; one id appears once.
    const byId = new Map(rows.map((r) => [r.id, r]));

    const [prev] = await db
      .select({ n: count() })
      .from(stateLegislators)
      .where(and(eq(stateLegislators.state, state), eq(stateLegislators.isCurrent, true)));
    const retire = byId.size >= (prev?.n ?? 0) * MIN_SHARE_TO_RETIRE;
    if (!retire) {
      log.warn('Open States file has under half the current rows; not retiring anyone', {
        state,
        rows: byId.size,
        current: prev?.n ?? 0,
      });
      result.retirementSkipped.push(state);
    }

    await db.transaction(async (tx) => {
      const values = [...byId.values()];
      for (let i = 0; i < values.length; i += 500) {
        await tx
          .insert(stateLegislators)
          .values(values.slice(i, i + 500))
          .onConflictDoUpdate({
            target: stateLegislators.id,
            set: {
              state: sql`excluded.state`,
              chamber: sql`excluded.chamber`,
              district: sql`excluded.district`,
              boundaryKey: sql`excluded.boundary_key`,
              name: sql`excluded.name`,
              party: sql`excluded.party`,
              email: sql`excluded.email`,
              phone: sql`excluded.phone`,
              districtPhone: sql`excluded.district_phone`,
              imageUrl: sql`excluded.image_url`,
              websiteUrl: sql`excluded.website_url`,
              isCurrent: sql`true`,
              syncedAt: sql`excluded.synced_at`,
              updatedAt: sql`excluded.updated_at`,
            },
          });
      }
      if (retire) {
        const retired = await tx
          .update(stateLegislators)
          .set({ isCurrent: false, updatedAt: now })
          .where(
            and(
              eq(stateLegislators.state, state),
              eq(stateLegislators.isCurrent, true),
              notInArray(stateLegislators.id, [...byId.keys()]),
            ),
          )
          .returning({ id: stateLegislators.id });
        result.retired += retired.length;
      }
    });
    result.upserted += byId.size;
    result.states++;
  }

  if (result.unmatched.length) {
    log.warn('state legislator districts with no boundary match', {
      count: result.unmatched.length,
      districts: result.unmatched.slice(0, 50).map((u) => `${u.state} ${u.chamber} ${u.district} (${u.reason})`),
    });
  }
  return result;
}

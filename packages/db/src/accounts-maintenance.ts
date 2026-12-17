import { and, eq, lt, sql } from 'drizzle-orm';
import type { Db } from './index.ts';
import { authTokens, sessions, users } from './schema/users.ts';

const DAY_MS = 24 * 3600_000;
/** Zip-level resolution threshold; matches RESOLVED_SHARE in the API's lookup service. */
const RESOLVED_SHARE = 0.98;
const LEVELS = ['cd', 'sldu', 'sldl', 'county'] as const;
type ZipLevel = (typeof LEVELS)[number];

/**
 * Daily cleanup: auth tokens expired more than a day ago, expired sessions, and sign-ups never confirmed within
 * 7 days (their prefs and consents cascade).
 */
export async function cleanupAuth(db: Db, now = new Date()) {
  const tokens = await db.delete(authTokens).where(lt(authTokens.expiresAt, new Date(now.getTime() - DAY_MS))).returning({ id: authTokens.id });
  const expired = await db.delete(sessions).where(lt(sessions.expiresAt, now)).returning({ id: sessions.idHash });
  const pending = await db
    .delete(users)
    .where(and(eq(users.status, 'pending'), lt(users.createdAt, new Date(now.getTime() - 7 * DAY_MS))))
    .returning({ id: users.id });
  return { tokens: tokens.length, sessions: expired.length, pendingUsers: pending.length };
}

type ZipResolution = { state: string | null; keys: Record<ZipLevel, string | null> };

async function resolveZip(db: Db, zip: string): Promise<ZipResolution> {
  const { rows } = await db.execute<{ type: string; key: string; share: number; state: string | null }>(sql`
    SELECT zb.type::text AS type, zb.boundary_key AS key, zb.share::float8 AS share, trim(z.state) AS state
    FROM zip_codes z LEFT JOIN zip_boundaries zb ON zb.zip = z.zip
    WHERE z.zip = ${zip}
    ORDER BY zb.type, zb.share DESC, zb.boundary_key`);
  const keys = Object.fromEntries(LEVELS.map((l) => [l, null])) as Record<ZipLevel, string | null>;
  for (const level of LEVELS) {
    const top = rows.find((r) => r.type === level);
    if (top && top.share >= RESOLVED_SHARE) keys[level] = top.key;
  }
  return { state: rows[0]?.state ?? null, keys };
}

/**
 * After a boundary reload, brings every user's stored districts up to date.
 * - `zip` precision: recomputed from `zip_boundaries`.
 * - `address`/`device`/`user_selected`: each stored key that still exists is kept (we never kept the address, so
 *   they can't be recomputed). Missing ones are re-resolved by zip, the precinct is dropped, precision falls to
 *   `zip`, and `needsReconfirm` asks the user to confirm their location.
 */
export async function reresolveUsers(db: Db, { batchSize = 500 }: { batchSize?: number } = {}) {
  const { rows: existingRows } = await db.execute<{ k: string }>(sql`SELECT type::text || '|' || key AS k FROM boundaries`);
  const existing = new Set(existingRows.map((r) => r.k));
  const zipCache = new Map<string, ZipResolution>();
  const byZip = async (zip: string) => {
    let hit = zipCache.get(zip);
    if (!hit) zipCache.set(zip, (hit = await resolveZip(db, zip)));
    return hit;
  };

  const stats = { checked: 0, updated: 0, needsReconfirm: 0 };
  let after = '00000000-0000-0000-0000-000000000000';
  for (;;) {
    const batch = await db
      .select()
      .from(users)
      .where(sql`${users.id} > ${after}`)
      .orderBy(users.id)
      .limit(batchSize);
    if (!batch.length) break;
    after = batch.at(-1)!.id;
    const now = new Date();

    for (const u of batch) {
      stats.checked++;
      const stored: Record<ZipLevel | 'vtd', string | null> = {
        cd: u.cdKey,
        sldu: u.slduKey,
        sldl: u.sldlKey,
        county: u.countyKey,
        vtd: u.vtdKey,
      };
      const zipRes = await byZip(u.zip);
      let next = { ...stored };
      let precision = u.locationPrecision;
      let needsReconfirm = u.needsReconfirm;

      if (u.locationPrecision === 'zip') {
        next = { ...zipRes.keys, vtd: null };
      } else {
        const missing = (Object.keys(stored) as (ZipLevel | 'vtd')[]).filter((l) => stored[l] && !existing.has(`${l}|${stored[l]}`));
        if (missing.length) {
          for (const l of missing) next[l] = l === 'vtd' ? null : zipRes.keys[l];
          next.vtd = null;
          precision = 'zip';
          needsReconfirm = true;
          stats.needsReconfirm++;
        }
      }

      const changed =
        precision !== u.locationPrecision ||
        needsReconfirm !== u.needsReconfirm ||
        (Object.keys(next) as (keyof typeof next)[]).some((l) => next[l] !== stored[l]);
      if (!changed) continue;
      await db
        .update(users)
        .set({
          cdKey: next.cd,
          slduKey: next.sldu,
          sldlKey: next.sldl,
          countyKey: next.county,
          vtdKey: next.vtd,
          locationPrecision: precision,
          needsReconfirm,
          districtsResolvedAt: now,
          updatedAt: now,
        })
        .where(eq(users.id, u.id));
      stats.updated++;
    }
  }
  return stats;
}

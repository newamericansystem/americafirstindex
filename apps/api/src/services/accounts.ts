import { and, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import {
  authTokens,
  consents,
  emailMessages,
  emailSuppressions,
  sessions,
  siteSettings,
  userEmailPrefs,
  users,
  type AuthTokenPurpose,
  type Db,
  type LocationPrecision,
} from '@afi/db';
import { stateTimezone } from '@afi/shared';
import type { AddressValue } from '@afi/shared/schemas';
import { audit, type AuditEntry, type DbOrTx } from '../lib/audit.ts';
import { emailHash, randomToken, sha256Hex } from '../lib/hash.ts';
import { HttpError } from '../lib/http-errors.ts';
import type { LookupResult, LookupService } from './lookup.ts';

export const TOKEN_TTL_MS: Record<AuthTokenPurpose, number> = {
  verify_signup: 24 * 3600_000,
  sign_in: 15 * 60_000,
  change_email: 3600_000,
};
export const SESSION_TTL_MS = 30 * 24 * 3600_000;
/** Sessions are extended at most once a day, so an active user is not one write per request. */
export const SESSION_SLIDE_AFTER_MS = 24 * 3600_000;

export type UserRow = typeof users.$inferSelect;
export type PrefsRow = typeof userEmailPrefs.$inferSelect;

const DISTRICT_LEVELS = ['cd', 'sldu', 'sldl', 'county', 'vtd'] as const;
type DistrictLevel = (typeof DISTRICT_LEVELS)[number];

/** Where a user is, as stored on `users`: zip, boundary keys, and how precisely we know. */
export type ResolvedLocation = {
  zip: string;
  state: string;
  keys: Record<DistrictLevel, string | null>;
  precision: LocationPrecision;
};

export type LocationInput = {
  locationToken?: string;
  zip?: string;
  address?: AddressValue;
  selectedCdKey?: string;
};

export const hasLocationInput = (i: LocationInput) => !!(i.locationToken || i.zip || i.address);

const locationRequired = () =>
  new HttpError(400, 'location_required', 'Enter your zip code so we can find your state and districts.');

function fromLookup(result: LookupResult, fallbackZip?: string): ResolvedLocation {
  const zip = result.zip ?? fallbackZip;
  if (!result.state || !zip) throw locationRequired();
  const keys = Object.fromEntries(DISTRICT_LEVELS.map((l) => [l, result.districts[l]?.key ?? null])) as ResolvedLocation['keys'];
  return { zip, state: result.state, keys, precision: result.precision };
}

/**
 * Resolves sign-up or profile location input. An address (used once, never stored) wins, since the visitor typed it
 * to be more precise; then a step 7 `locationToken` for the current boundaries version; then the zip.
 */
export async function resolveLocation(lookup: LookupService, input: LocationInput): Promise<ResolvedLocation> {
  if (input.address) return fromLookup(await lookup.lookupByAddress(input.address), input.address.zip);
  if (input.locationToken) {
    const payload = await lookup.verifyLocationToken(input.locationToken);
    if (payload) {
      const zip = payload.z ?? input.zip;
      const state = payload.k.state;
      if (!state || !zip) throw locationRequired();
      const keys = Object.fromEntries(DISTRICT_LEVELS.map((l) => [l, payload.k[l] ?? null])) as ResolvedLocation['keys'];
      return { zip, state, keys, precision: payload.p };
    }
    if (!input.zip) throw new HttpError(400, 'location_expired', 'District maps were updated. Please enter your location again.');
  }
  if (input.zip) return fromLookup(await lookup.lookupByZip(input.zip, input.selectedCdKey), input.zip);
  throw locationRequired();
}

/** Column values for a resolved location; clears `needsReconfirm`. */
export function locationColumns(loc: ResolvedLocation) {
  return {
    zip: loc.zip,
    state: loc.state,
    cdKey: loc.keys.cd,
    slduKey: loc.keys.sldu,
    sldlKey: loc.keys.sldl,
    countyKey: loc.keys.county,
    vtdKey: loc.keys.vtd,
    locationPrecision: loc.precision,
    timezone: stateTimezone(loc.state),
    districtsResolvedAt: new Date(),
    needsReconfirm: false,
  };
}

export async function policyVersions(db: Db): Promise<{ terms: string | null; privacy: string | null }> {
  const [row] = await db.select({ value: siteSettings.value }).from(siteSettings).where(eq(siteSettings.key, 'policies.versions'));
  const v = (row?.value ?? {}) as Record<string, unknown>;
  const str = (x: unknown) => (typeof x === 'string' ? x : null);
  return { terms: str(v.terms), privacy: str(v.privacy) };
}

/** Creates a single-use token and returns the raw value (only its hash is stored). */
export async function issueToken(db: DbOrTx, userId: string, purpose: AuthTokenPurpose, newEmail?: string): Promise<string> {
  const raw = randomToken();
  await db.insert(authTokens).values({
    userId,
    purpose,
    tokenHash: sha256Hex(raw),
    newEmail: newEmail ?? null,
    expiresAt: new Date(Date.now() + TOKEN_TTL_MS[purpose]),
  });
  return raw;
}

/** Marks an unused, unexpired token used and returns it; null when it is unknown, used, or expired. */
export async function consumeToken(db: DbOrTx, raw: string) {
  const [row] = await db
    .update(authTokens)
    .set({ usedAt: new Date() })
    .where(and(eq(authTokens.tokenHash, sha256Hex(raw)), isNull(authTokens.usedAt), gt(authTokens.expiresAt, new Date())))
    .returning();
  return row ?? null;
}

export async function createSession(db: Db, userId: string, userAgent: string | undefined): Promise<string> {
  const raw = randomToken();
  await db.insert(sessions).values({
    idHash: sha256Hex(raw),
    userId,
    expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    userAgent: userAgent?.slice(0, 500) ?? null,
  });
  return raw;
}

/**
 * The user for a session cookie, or null. Extends the session (sliding expiry) when it was last extended more
 * than a day ago; `slid` tells the caller to refresh the cookie too.
 */
export async function sessionUser(db: Db, raw: string): Promise<{ user: UserRow; slid: boolean } | null> {
  const idHash = sha256Hex(raw);
  const now = new Date();
  const [row] = await db
    .select({ user: users, lastSeenAt: sessions.lastSeenAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.idHash, idHash), gt(sessions.expiresAt, now)))
    .limit(1);
  if (!row) return null;
  const slid = now.getTime() - row.lastSeenAt.getTime() > SESSION_SLIDE_AFTER_MS;
  if (slid) {
    await db
      .update(sessions)
      .set({ lastSeenAt: now, expiresAt: new Date(now.getTime() + SESSION_TTL_MS) })
      .where(eq(sessions.idHash, idHash));
  }
  return { user: row.user, slid };
}

export async function deleteSession(db: Db, raw: string) {
  await db.delete(sessions).where(eq(sessions.idHash, sha256Hex(raw)));
}

export async function getPrefs(db: DbOrTx, userId: string): Promise<PrefsRow> {
  const [row] = await db.select().from(userEmailPrefs).where(eq(userEmailPrefs.userId, userId));
  return row ?? { userId, electionReminders: false, actionAlerts: false, newsletter: false, updatedAt: new Date(0) };
}

type DistrictName = { key: string; name: string };

/** Names for the user's stored boundary keys. A key that no longer exists comes back with its key as its name. */
async function districtNames(db: Db, user: UserRow): Promise<Record<DistrictLevel, DistrictName | null>> {
  const wanted: [DistrictLevel, string | null][] = [
    ['cd', user.cdKey],
    ['sldu', user.slduKey],
    ['sldl', user.sldlKey],
    ['county', user.countyKey],
    ['vtd', user.vtdKey],
  ];
  const present = wanted.filter((w): w is [DistrictLevel, string] => !!w[1]);
  const names = new Map<string, string>();
  if (present.length) {
    const { rows } = await db.execute<{ type: string; key: string; name: string }>(sql`
      SELECT type::text AS type, key, name FROM boundaries
      WHERE (type::text, key) IN (${sql.join(present.map(([t, k]) => sql`(${t}, ${k})`), sql`, `)})`);
    for (const r of rows) names.set(`${r.type}|${r.key}`, r.name);
  }
  return Object.fromEntries(
    wanted.map(([level, key]) => [level, key ? { key, name: names.get(`${level}|${key}`) ?? key } : null]),
  ) as Record<DistrictLevel, DistrictName | null>;
}

export async function serializeMe(db: Db, user: UserRow) {
  const prefs = await getPrefs(db, user.id);
  return {
    id: user.id,
    email: user.email,
    firstName: user.firstName,
    zip: user.zip,
    state: user.state?.trim() ?? null,
    districts: await districtNames(db, user),
    locationPrecision: user.locationPrecision,
    needsReconfirm: user.needsReconfirm,
    prefs: { electionReminders: prefs.electionReminders, actionAlerts: prefs.actionAlerts, newsletter: prefs.newsletter },
  };
}

/** Everything stored about a user, for "Download my data". Session ids are never exported, only their metadata. */
export async function exportUser(db: Db, user: UserRow) {
  const [prefs, consentRows, sessionRows] = await Promise.all([
    getPrefs(db, user.id),
    db.select().from(consents).where(eq(consents.userId, user.id)).orderBy(consents.createdAt),
    db
      .select({ createdAt: sessions.createdAt, lastSeenAt: sessions.lastSeenAt, expiresAt: sessions.expiresAt, userAgent: sessions.userAgent })
      .from(sessions)
      .where(eq(sessions.userId, user.id))
      .orderBy(sessions.createdAt),
  ]);
  const { userId: _u, ...prefValues } = prefs;
  return {
    exportedAt: new Date().toISOString(),
    profile: { ...user, state: user.state?.trim() ?? null },
    emailPreferences: prefValues,
    consents: consentRows.map(({ userId: _id, ...c }) => c),
    sessions: sessionRows,
  };
}

/**
 * Hard-deletes a user (prefs, consents, tokens, and sessions cascade) and suppresses the address by hash, in one
 * transaction. The audit row keeps only the user id. Returns the deleted email so the caller can send the notice
 * after commit, or null when the user did not exist.
 */
export async function deleteUser(db: Db, userId: string, actor: AuditEntry['actor'], ip: string | null): Promise<string | null> {
  return db.transaction(async (tx) => {
    const [user] = await tx.select({ email: users.email }).from(users).where(eq(users.id, userId)).for('update');
    if (!user) return null;
    await tx.insert(emailSuppressions).values({ emailHash: emailHash(user.email), reason: 'deleted' }).onConflictDoNothing();
    // email_messages.user_id is ON DELETE SET NULL; clear the address and template data first so none remain.
    await tx
      .update(emailMessages)
      .set({ toEmail: null, templateData: null })
      .where(or(eq(emailMessages.userId, userId), eq(emailMessages.toEmail, user.email)));
    await tx.delete(users).where(eq(users.id, userId));
    await audit(tx, { actor, action: 'user.delete', entity: 'user', entityId: userId, ip });
    return user.email;
  });
}

/** A fresh double opt-in overrides an unsubscribe or an earlier deletion, never a bounce or complaint. */
export async function clearSoftSuppressions(db: DbOrTx, email: string) {
  await db
    .delete(emailSuppressions)
    .where(and(eq(emailSuppressions.emailHash, emailHash(email)), inArray(emailSuppressions.reason, ['unsubscribed', 'deleted'])));
}

/** Removes a user's outstanding links of one purpose, so only the newest one works. */
export async function revokeUnusedTokens(db: DbOrTx, userId: string, purpose: AuthTokenPurpose) {
  await db
    .delete(authTokens)
    .where(and(eq(authTokens.userId, userId), eq(authTokens.purpose, purpose), isNull(authTokens.usedAt)));
}


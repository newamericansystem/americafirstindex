import { boolean, char, customType, index, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

/** Case-insensitive text (the `citext` extension, created in 0000_extensions). */
export const citext = customType<{ data: string }>({
  dataType: () => 'citext',
});

export const LOCATION_PRECISIONS = ['zip', 'address', 'device', 'user_selected'] as const;
export type LocationPrecision = (typeof LOCATION_PRECISIONS)[number];
export const locationPrecision = pgEnum('location_precision', LOCATION_PRECISIONS);
export const userStatus = pgEnum('user_status', ['pending', 'active']);

/** Where a sign-up came from: event QR `src`, UTM tags, referring host, and whether it was a kiosk. */
export type SignupSource = {
  src?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  referrer_host?: string;
  kiosk?: boolean;
};

/** Volunteers. Never holds a street address or coordinates: only the zip and the resolved boundary keys. */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    email: citext('email').notNull().unique(),
    firstName: text('first_name'),
    status: userStatus('status').notNull().default('pending'),
    emailVerifiedAt: timestamp('email_verified_at', { withTimezone: true }),
    zip: char('zip', { length: 5 }).notNull(),
    state: char('state', { length: 2 }),
    cdKey: text('cd_key'),
    slduKey: text('sldu_key'),
    sldlKey: text('sldl_key'),
    countyKey: text('county_key'),
    vtdKey: text('vtd_key'), // precinct; null unless resolved by address or device location
    locationPrecision: locationPrecision('location_precision').notNull().default('zip'),
    districtsResolvedAt: timestamp('districts_resolved_at', { withTimezone: true }),
    needsReconfirm: boolean('needs_reconfirm').notNull().default(false), // set after redistricting when we can't re-resolve
    timezone: text('timezone'), // IANA, from STATE_TIMEZONE
    signupSource: jsonb('signup_source').$type<SignupSource>(),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('users_state_idx').on(t.state),
    index('users_cd_idx').on(t.cdKey),
    index('users_vtd_idx').on(t.vtdKey),
    index('users_status_idx').on(t.status),
  ],
);

export const userEmailPrefs = pgTable('user_email_prefs', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  electionReminders: boolean('election_reminders').notNull().default(true),
  actionAlerts: boolean('action_alerts').notNull().default(true),
  newsletter: boolean('newsletter').notNull().default(true),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const consents = pgTable(
  'consents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    kind: text('kind').notNull(), // 'terms' | 'privacy' | 'email_updates' | 'email_confirmed'
    version: text('version'), // policy version, e.g. '2026-12-01'
    granted: boolean('granted').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('consents_user_idx').on(t.userId)],
);

export const AUTH_TOKEN_PURPOSES = ['verify_signup', 'sign_in', 'change_email'] as const;
export type AuthTokenPurpose = (typeof AUTH_TOKEN_PURPOSES)[number];

export const authTokens = pgTable(
  'auth_tokens',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    purpose: text('purpose').$type<AuthTokenPurpose>().notNull(),
    tokenHash: text('token_hash').notNull().unique(), // sha256 hex of the raw token
    newEmail: citext('new_email'), // change_email only
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    usedAt: timestamp('used_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('auth_tokens_user_idx').on(t.userId), index('auth_tokens_expires_idx').on(t.expiresAt)],
);

export const sessions = pgTable(
  'sessions',
  {
    idHash: text('id_hash').primaryKey(), // sha256 hex of the cookie value
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    lastSeenAt: timestamp('last_seen_at', { withTimezone: true }).notNull().defaultNow(),
    userAgent: text('user_agent'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('sessions_user_idx').on(t.userId), index('sessions_expires_idx').on(t.expiresAt)],
);

export const SUPPRESSION_REASONS = ['unsubscribed', 'hard_bounce', 'complaint', 'deleted'] as const;
export type SuppressionReason = (typeof SUPPRESSION_REASONS)[number];

/** Addresses we must not email, by hash so a deleted account leaves no readable address behind. */
export const emailSuppressions = pgTable('email_suppressions', {
  emailHash: text('email_hash').primaryKey(), // sha256 hex of the lowercased, trimmed email
  reason: text('reason').$type<SuppressionReason>().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

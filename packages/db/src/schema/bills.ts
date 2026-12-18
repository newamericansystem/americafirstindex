import { date, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { contentStatus } from './endorsements.ts';

/**
 * Federal (Congress.gov) and state (Open States) bills. `id` is "us-119-hr-1234" for federal bills and
 * "{state}-{session}-{identifier}" ("tx-89R-HB 5") for state bills, see `billId()` in `@afi/shared`.
 */
export const bills = pgTable(
  'bills',
  {
    id: text('id').primaryKey(),
    jurisdiction: text('jurisdiction').notNull(), // 'us' or a lowercase USPS state code
    session: text('session').notNull(), // "119", "89R"
    identifier: text('identifier').notNull(), // "H.R. 1234", "HB 5"
    title: text('title').notNull(),
    subjects: text('subjects').array(),
    introducedDate: date('introduced_date'),
    latestActionText: text('latest_action_text'),
    latestActionDate: date('latest_action_date'),
    url: text('url'), // official page
    source: text('source').notNull(), // 'congress' | 'openstates'
    sourceId: text('source_id'), // Open States bill id ("ocd-bill/...")
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('bills_juris_action_idx').on(t.jurisdiction, t.latestActionDate),
    index('bills_source_id_idx').on(t.sourceId),
  ],
);

export const billSponsors = pgTable(
  'bill_sponsors',
  {
    billId: text('bill_id')
      .notNull()
      .references(() => bills.id, { onDelete: 'cascade' }),
    personKind: text('person_kind').notNull(), // 'member' (bioguideId) | 'state_legislator' (Open States id)
    personId: text('person_id').notNull(),
    role: text('role').notNull(), // 'sponsor' | 'cosponsor'
  },
  (t) => [
    primaryKey({ columns: [t.billId, t.personKind, t.personId] }),
    index('bill_sponsors_person_idx').on(t.personKind, t.personId),
  ],
);

export const TRACKED_BILL_POSITIONS = ['support', 'oppose', 'watching'] as const;

/** Bills staff track, with a staff-written plain-language summary and the organization's own position. */
export const trackedBills = pgTable(
  'tracked_bills',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    billId: text('bill_id')
      .notNull()
      .references(() => bills.id),
    summary: text('summary').notNull().default(''), // staff-written Markdown; required to publish
    position: text('position'), // 'support' | 'oppose' | 'watching' | null: the organization's own position
    issueTags: text('issue_tags').array(),
    sortOrder: integer('sort_order').notNull().default(0),
    status: contentStatus('status').notNull().default('draft'),
    updatedBy: text('updated_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('tracked_bills_bill_uq').on(t.billId), index('tracked_bills_status_idx').on(t.status, t.sortOrder)],
);

/** Resume points for incremental syncs (`syncStateBills`, `syncLda`), one JSON value per name. */
export const syncCursors = pgTable('sync_cursors', {
  name: text('name').primaryKey(), // "openstates:tx", "lda:filings", "lda:contributions"
  value: jsonb('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

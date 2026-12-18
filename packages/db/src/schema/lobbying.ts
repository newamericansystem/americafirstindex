import {
  boolean,
  date,
  index,
  integer,
  numeric,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

/**
 * Federal lobbying from the Lobbying Disclosure Act API (https://lda.gov/api/v1/). Reports list issue codes, free
 * text and bills an organization lobbied on; they never say whether it supported or opposed anything.
 */
export const ldaRegistrants = pgTable('lda_registrants', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const ldaClients = pgTable('lda_clients', {
  id: integer('id').primaryKey(),
  name: text('name').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** One row per lobbying activity of an LD-1/LD-2 filing. */
export const ldaActivities = pgTable(
  'lda_activities',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    filingUuid: text('filing_uuid').notNull(),
    itemIndex: integer('item_index').notNull(), // position in the filing's `lobbying_activities`
    filingType: text('filing_type'), // "RR", "Q1", "Q3A", ...
    registrantId: integer('registrant_id').notNull(),
    clientId: integer('client_id').notNull(),
    year: integer('year').notNull(),
    period: text('period').notNull(), // "first_quarter", ...
    issueCode: text('issue_code').notNull(), // "IMM", "TAX", ...
    description: text('description'), // free text as filed
    billIds: text('bill_ids').array(), // federal bill ids parsed from the description, best effort
    filingUrl: text('filing_url').notNull(),
    postedAt: timestamp('posted_at', { withTimezone: true }),
  },
  (t) => [
    uniqueIndex('lda_act_filing_item_uq').on(t.filingUuid, t.itemIndex),
    index('lda_act_registrant_idx').on(t.registrantId, t.year),
    index('lda_act_client_idx').on(t.clientId, t.year),
  ],
);

export const LDA_MATCH_STATUSES = ['unmatched', 'suggested', 'approved', 'rejected'] as const;
export const LDA_MATCH_METHODS = ['committee_exact', 'honoree_exact', 'staff'] as const;

/** One row per LD-203 contribution item. Only `approved` matches are shown publicly. */
export const ldaContributions = pgTable(
  'lda_contributions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    filingUuid: text('filing_uuid').notNull(),
    itemIndex: integer('item_index').notNull(), // position in the report's `contribution_items`
    filingType: text('filing_type'), // "MM", "YE", "MMA", ...
    year: integer('year'),
    period: text('period'), // "mid_year" | "year_end"
    registrantId: integer('registrant_id'),
    lobbyistId: integer('lobbyist_id'), // null when the registrant (organization) filed
    contributorName: text('contributor_name').notNull(), // the lobbyist or the registrant's PAC
    payeeName: text('payee_name'),
    honoreeName: text('honoree_name'),
    contributionType: text('contribution_type'), // as filed: feca, he (honorary), me (meeting), ple, pic
    amount: numeric('amount', { precision: 12, scale: 2 }).notNull(),
    date: date('date'),
    filingUrl: text('filing_url').notNull(),
    postedAt: timestamp('posted_at', { withTimezone: true }),
    /** A later report (an amendment) by the same filer for the same year and period replaces this one. */
    superseded: boolean('superseded').notNull().default(false),
    bioguideId: text('bioguide_id'), // matched member, or null
    matchMethod: text('match_method'), // 'committee_exact' | 'honoree_exact' | 'staff' | null
    matchStatus: text('match_status').notNull().default('unmatched'), // 'unmatched' | 'suggested' | 'approved' | 'rejected'
    reviewedBy: text('reviewed_by'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('lda_contrib_filing_item_uq').on(t.filingUuid, t.itemIndex),
    index('lda_contrib_member_idx').on(t.bioguideId, t.matchStatus, t.date),
    index('lda_contrib_status_idx').on(t.matchStatus, t.date),
    // Finding earlier versions of a report to supersede (one lookup per stored report).
    index('lda_contrib_filer_period_idx').on(t.registrantId, t.lobbyistId, t.year, t.period),
  ],
);

/** FEC principal campaign committees and leadership PACs of current members, synced weekly. */
export const memberCommittees = pgTable(
  'member_committees',
  {
    bioguideId: text('bioguide_id').notNull(),
    fecCommitteeId: text('fec_committee_id').notNull(),
    name: text('name').notNull(),
    normalizedName: text('normalized_name').notNull(),
    designation: text('designation'), // FEC: 'P' principal, 'A' authorized, 'D' leadership PAC
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.bioguideId, t.fecCommitteeId] }),
    index('member_committees_norm_idx').on(t.normalizedName),
  ],
);

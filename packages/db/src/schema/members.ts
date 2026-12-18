import { sql } from 'drizzle-orm';
import {
  boolean,
  char,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

export const chamber = pgEnum('chamber', ['house', 'senate']);

export const members = pgTable(
  'members',
  {
    bioguideId: text('bioguide_id').primaryKey(),
    fullName: text('full_name').notNull(), // "First M. Last"
    firstName: text('first_name'),
    lastName: text('last_name'),
    nickname: text('nickname'), // from unitedstates/congress-legislators; used to match LD-203 honorees
    party: text('party'), // "Republican", "Democratic", "Independent"
    state: char('state', { length: 2 }).notNull(), // USPS, including territories
    district: integer('district'), // null for senators; at-large House = 1
    distKey: text('dist_key'), // "TX-23" for House members of a state; null for senators and territorial delegates
    chamber: chamber('chamber').notNull(),
    isCurrent: boolean('is_current').notNull().default(true),
    imageUrl: text('image_url'),
    officialUrl: text('official_url'),
    phone: text('phone'),
    officeAddress: text('office_address'),
    termStartYear: integer('term_start_year'),
    congressGovUrl: text('congress_gov_url'),
    raw: jsonb('raw'), // last list payload, for debugging
    detailSyncedAt: timestamp('detail_synced_at', { withTimezone: true }),
    billsSyncedAt: timestamp('bills_synced_at', { withTimezone: true }),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('members_dist_key_idx').on(t.distKey),
    index('members_state_chamber_idx').on(t.state, t.chamber),
    uniqueIndex('members_current_house_dist_uq')
      .on(t.distKey)
      .where(sql`${t.isCurrent} AND ${t.chamber} = 'house'`),
  ],
);

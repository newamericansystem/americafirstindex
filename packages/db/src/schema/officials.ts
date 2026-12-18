import { boolean, char, date, index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { contentStatus } from './endorsements.ts';

/** Current state legislators from Open States, synced weekly. */
export const stateLegislators = pgTable(
  'state_legislators',
  {
    id: text('id').primaryKey(), // Open States person id, e.g. "ocd-person/..."
    state: char('state', { length: 2 }).notNull(),
    chamber: text('chamber').notNull(), // 'upper' | 'lower' | 'legislature' (NE)
    district: text('district').notNull(), // as published ("14", "Barnstable-1")
    boundaryKey: text('boundary_key'), // "TX-U-14" / "TX-L-121", matched to boundaries.key; null when unmatched
    name: text('name').notNull(),
    party: text('party'),
    email: text('email'),
    phone: text('phone'), // capitol voice
    districtPhone: text('district_phone'),
    imageUrl: text('image_url'), // Open States' photo URL (the state's site); never served to browsers
    photoPath: text('photo_path'), // thumbnail copied into the media container by syncLegislatorPhotos
    photoSource: text('photo_source'), // the image_url that photo_path was made from
    photoCheckedAt: timestamp('photo_checked_at', { withTimezone: true }),
    websiteUrl: text('website_url'),
    isCurrent: boolean('is_current').notNull().default(true),
    syncedAt: timestamp('synced_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('state_leg_boundary_idx').on(t.boundaryKey), index('state_leg_state_idx').on(t.state, t.chamber)],
);

export const LOCAL_OFFICE_CATEGORIES = ['county', 'city', 'school_board', 'judicial', 'statewide'] as const;

/** Curated by Editors: county and city officials, plus statewide offices (`countyKey` null). */
export const localOfficials = pgTable(
  'local_officials',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    state: char('state', { length: 2 }).notNull(),
    countyKey: text('county_key'), // county GEOID; null = statewide office
    officeTitle: text('office_title').notNull(), // "Sheriff", "County Judge", "School Board Trustee, Place 3"
    officeCategory: text('office_category'), // 'county' | 'city' | 'school_board' | 'judicial' | 'statewide'
    name: text('name').notNull(),
    party: text('party'),
    termEnds: date('term_ends'),
    nextElectionDate: date('next_election_date'),
    websiteUrl: text('website_url'),
    imageUrl: text('image_url'), // media container URL (photo upload) or an external URL
    notes: text('notes'),
    sortOrder: integer('sort_order').notNull().default(0),
    status: contentStatus('status').notNull().default('draft'),
    updatedBy: text('updated_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('local_officials_county_idx').on(t.countyKey, t.status),
    index('local_officials_state_idx').on(t.state, t.status),
  ],
);

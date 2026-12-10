import { sql } from 'drizzle-orm';
import { char, index, integer, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';

export const contentStatus = pgEnum('content_status', ['draft', 'published', 'archived']);
export const officeLevel = pgEnum('office_level', [
  'us_house',
  'us_senate',
  'governor',
  'state_senate',
  'state_house',
  'statewide',
  'local',
]);
export const raceStatus = pgEnum('race_status', ['active', 'won_primary', 'won_general', 'lost', 'withdrawn']);

/**
 * Endorsements never store the incumbent: for `us_house` it is the current House member for `dist_key`,
 * joined at read time, so resignations and new terms need no content edits.
 */
export const endorsements = pgTable(
  'endorsements',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    officeLevel: officeLevel('office_level').notNull().default('us_house'),
    state: char('state', { length: 2 }).notNull(),
    district: text('district'), // "23" for House; state-legislative district id; null for statewide/senate
    distKey: text('dist_key'), // "TX-23" for us_house (used by the map)
    electionCycle: integer('election_cycle').notNull(), // e.g. 2026
    candidateName: text('candidate_name').notNull(),
    party: text('party'),
    roleLabel: text('role_label'), // "Candidate for U.S. House"
    bio: text('bio'),
    raceStatus: raceStatus('race_status').notNull().default('active'),
    photoPath: text('photo_path'), // blob path inside the media container
    photoAlt: text('photo_alt'),
    websiteUrl: text('website_url'),
    donateUrl: text('donate_url'),
    volunteerUrl: text('volunteer_url'),
    sortOrder: integer('sort_order').notNull().default(0),
    status: contentStatus('status').notNull().default('draft'),
    publishedAt: timestamp('published_at', { withTimezone: true }),
    createdBy: text('created_by'),
    updatedBy: text('updated_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('endorsements_status_idx').on(t.status, t.electionCycle),
    uniqueIndex('endorsements_published_house_uq')
      .on(t.distKey, t.electionCycle)
      .where(sql`${t.status} = 'published' AND ${t.officeLevel} = 'us_house'`),
  ],
);

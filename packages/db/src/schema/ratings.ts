import { index, numeric, pgTable, primaryKey, smallint, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { contentStatus } from './endorsements.ts';
import { chamber, members } from './members.ts';

/** Ratings are published in versioned periods; the current one is the latest published period per chamber. */
export const ratingPeriods = pgTable('rating_periods', {
  id: uuid('id').primaryKey().defaultRandom(),
  chamber: chamber('chamber').notNull().default('house'),
  label: text('label').notNull(), // "2026 Year-End"
  methodologyNote: text('methodology_note'),
  sourceFilename: text('source_filename'),
  sourceBlobPath: text('source_blob_path'), // original CSV in the private uploads container
  status: contentStatus('status').notNull().default('draft'),
  publishedAt: timestamp('published_at', { withTimezone: true }),
  createdBy: text('created_by'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const ratings = pgTable(
  'ratings',
  {
    periodId: uuid('period_id')
      .notNull()
      .references(() => ratingPeriods.id, { onDelete: 'cascade' }),
    distKey: text('dist_key').notNull(),
    bioguideId: text('bioguide_id').references(() => members.bioguideId), // resolved at import time
    memberName: text('member_name'), // Senate rows: the member as named in the CSV
    roleLabel: text('role_label'),
    immigration: smallint('immigration'),
    economy: smallint('economy'),
    social: smallint('social'),
    foreign: smallint('foreign'),
    aggregate: numeric('aggregate', { precision: 6, scale: 4 }),
    adjustment: numeric('adjustment', { precision: 6, scale: 4 }),
    final: numeric('final', { precision: 6, scale: 4 }),
  },
  (t) => [primaryKey({ columns: [t.periodId, t.distKey] }), index('ratings_bioguide_idx').on(t.bioguideId)],
);

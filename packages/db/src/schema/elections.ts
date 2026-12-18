import { char, date, index, integer, pgEnum, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { contentStatus } from './endorsements.ts';

export const ELECTION_KINDS = ['primary', 'primary_runoff', 'general', 'general_runoff', 'special', 'municipal', 'other'] as const;
export const electionKind = pgEnum('election_kind', ELECTION_KINDS);

export const DEADLINE_KINDS = [
  'registration',
  'registration_online',
  'registration_mail',
  'registration_in_person',
  'absentee_request',
  'mail_ballot_return',
  'early_voting_start',
  'early_voting_end',
  'election_day',
] as const;
export type DeadlineKind = (typeof DEADLINE_KINDS)[number];
export const deadlineKind = pgEnum('deadline_kind', DEADLINE_KINDS);

/**
 * Elections staff enter per state (step 10). Nothing is seeded: dates come from staff, each verified against
 * `source_url`, which publishing requires.
 */
export const elections = pgTable(
  'elections',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    state: char('state', { length: 2 }).notNull(),
    name: text('name').notNull(), // "Texas Primary Election"
    kind: electionKind('kind').notNull(),
    electionDate: date('election_date').notNull(),
    cycle: integer('cycle').notNull(),
    scope: text('scope').notNull().default('statewide'), // 'statewide' | 'districts'
    boundaryKeys: text('boundary_keys').array(), // scope 'districts': ["TX-18", "TX-U-4", "48453"]
    description: text('description'),
    infoUrl: text('info_url'), // official state page for voters
    sourceUrl: text('source_url'), // where staff verified the dates; required to publish
    status: contentStatus('status').notNull().default('draft'),
    updatedBy: text('updated_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('elections_state_date_idx').on(t.state, t.electionDate)],
);

export const electionDeadlines = pgTable(
  'election_deadlines',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    electionId: uuid('election_id')
      .notNull()
      .references(() => elections.id, { onDelete: 'cascade' }),
    kind: deadlineKind('kind').notNull(),
    date: date('date').notNull(),
    timeNote: text('time_note'), // "Postmarked by", "Received by 7:00 p.m."
    notes: text('notes'),
  },
  (t) => [uniqueIndex('election_deadline_uq').on(t.electionId, t.kind), index('deadline_date_idx').on(t.date)],
);

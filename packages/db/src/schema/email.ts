import { index, integer, jsonb, pgEnum, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { citext, users } from './users.ts';

export const EMAIL_STATUSES = ['queued', 'sending', 'sent', 'delivered', 'suppressed', 'skipped', 'failed', 'bounced'] as const;
export type EmailStatus = (typeof EMAIL_STATUSES)[number];
export const emailStatus = pgEnum('email_status', EMAIL_STATUSES);

export const EMAIL_CATEGORIES = ['transactional', 'reminder', 'campaign'] as const;
export type EmailCategory = (typeof EMAIL_CATEGORIES)[number];

/**
 * Every email we send or decide not to send (step 10). Producers insert `queued` rows and enqueue their ids;
 * the `sendEmail` function moves them on. Deleting a user nulls `to_email` and `template_data` first.
 */
export const emailMessages = pgTable(
  'email_messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id').references(() => users.id, { onDelete: 'set null' }),
    toEmail: citext('to_email'),
    category: text('category').$type<EmailCategory>().notNull(),
    template: text('template').notNull(), // 'electionReminder', 'addressNudge', 'verifySignup', ...
    templateData: jsonb('template_data').$type<Record<string, unknown>>(),
    campaignId: uuid('campaign_id'), // FK added in step 11
    dedupeKey: text('dedupe_key').unique(),
    status: emailStatus('status').notNull().default('queued'),
    providerMessageId: text('provider_message_id'),
    error: text('error'),
    attempts: integer('attempts').notNull().default(0),
    sentAt: timestamp('sent_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('email_messages_status_idx').on(t.status, t.createdAt),
    index('email_messages_provider_idx').on(t.providerMessageId),
    index('email_messages_campaign_idx').on(t.campaignId, t.status),
    index('email_messages_user_idx').on(t.userId),
  ],
);

import { inArray, sql } from 'drizzle-orm';
import { emailMessages, siteSettings, type Db } from '@afi/db';
import type { EmailCategory } from '@afi/db';
import type { EmailQueue } from './queue.ts';

export type NewEmail = {
  userId: string | null;
  toEmail: string;
  category: Exclude<EmailCategory, 'transactional'>;
  template: string;
  templateData?: Record<string, unknown> | null;
  campaignId?: string | null;
  /** Re-running a producer with the same key inserts nothing and sends nothing. */
  dedupeKey: string;
};

const CHUNK = 500;

/**
 * Inserts `queued` rows (chunks of 500, `ON CONFLICT DO NOTHING` on the dedupe key) and enqueues only the ids that
 * were new. Returns how many were queued. If enqueueing fails after the insert, the rows stay `queued`;
 * `requeueStale` picks them up.
 */
export async function enqueueEmails(db: Db, queue: EmailQueue, messages: NewEmail[]): Promise<number> {
  let queued = 0;
  for (let i = 0; i < messages.length; i += CHUNK) {
    const rows = await db
      .insert(emailMessages)
      .values(
        messages.slice(i, i + CHUNK).map((m) => ({
          userId: m.userId,
          toEmail: m.toEmail,
          category: m.category,
          template: m.template,
          templateData: m.templateData ?? null,
          campaignId: m.campaignId ?? null,
          dedupeKey: m.dedupeKey,
        })),
      )
      .onConflictDoNothing({ target: emailMessages.dedupeKey })
      .returning({ id: emailMessages.id });
    if (rows.length) await queue.send(rows.map((r) => r.id));
    queued += rows.length;
  }
  return queued;
}

/**
 * Re-enqueues messages left `queued` for over `olderThanMinutes` (an enqueue that failed after the insert, or a
 * retry that gave back its claim), and messages stuck in `sending` for over `stuckSendingMinutes`. Sending is idempotent, so a duplicate queue message is harmless.
 */
/** Same as the queue's `maxDequeueCount` (host.json): a message stuck this often is given up on. */
const MAX_ATTEMPTS = 5;

export async function requeueStale(db: Db, queue: EmailQueue, { olderThanMinutes = 30, stuckSendingMinutes = 15, limit = 5000 } = {}) {
  // A worker that died between its claim and its result leaves the row in `sending`. Give it back: if ACS had
  // accepted the send, the retry reuses the same operation id (the row id), so it is not sent twice.
  await db
    .update(emailMessages)
    .set({ status: 'queued', error: 'stuck_sending', updatedAt: sql`now() - make_interval(mins => ${olderThanMinutes})` })
    .where(
      sql`${emailMessages.status} = 'sending' AND ${emailMessages.attempts} < ${MAX_ATTEMPTS} AND ${emailMessages.updatedAt} < now() - make_interval(mins => ${stuckSendingMinutes})`,
    );
  await db
    .update(emailMessages)
    .set({ status: 'failed', error: 'stuck_sending', updatedAt: sql`now()` })
    .where(
      sql`${emailMessages.status} = 'sending' AND ${emailMessages.attempts} >= ${MAX_ATTEMPTS} AND ${emailMessages.updatedAt} < now() - make_interval(mins => ${stuckSendingMinutes})`,
    );
  const rows = await db
    .select({ id: emailMessages.id })
    .from(emailMessages)
    .where(sql`${emailMessages.status} = 'queued' AND ${emailMessages.updatedAt} < now() - make_interval(mins => ${olderThanMinutes})`)
    .limit(limit);
  if (rows.length) {
    const ids = rows.map((r) => r.id);
    await db.update(emailMessages).set({ updatedAt: sql`now()` }).where(inArray(emailMessages.id, ids));
    await queue.send(ids);
  }
  return rows.length;
}

/** A JSON site setting, or `fallback` when the row is missing. */
export async function readSetting<T>(db: Db, key: string, fallback: T): Promise<T> {
  const [row] = await db.select({ value: siteSettings.value }).from(siteSettings).where(sql`${siteSettings.key} = ${key}`).limit(1);
  return row ? (row.value as T) : fallback;
}

/**
 * Logs a transactional email the API sent synchronously (step 8 flows) so the email log is complete.
 * `toEmail` is null for mail to an address we must not keep (the account-deleted notice).
 */
export async function logTransactional(
  db: Db,
  row: { userId: string | null; toEmail: string | null; template: string; status: 'sent' | 'suppressed' | 'failed'; providerMessageId?: string | null; error?: string | null },
) {
  await db.insert(emailMessages).values({
    userId: row.userId,
    toEmail: row.toEmail,
    category: 'transactional',
    template: row.template,
    status: row.status,
    providerMessageId: row.providerMessageId ?? null,
    error: row.error ?? null,
    attempts: 1,
    sentAt: row.status === 'sent' ? new Date() : null,
  });
}

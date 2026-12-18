import { and, eq, sql } from 'drizzle-orm';
import {
  electionDeadlines,
  elections,
  emailMessages,
  emailSuppressions,
  userEmailPrefs,
  users,
  type Db,
} from '@afi/db';
import { DEFAULT_VOTER_INFO_URL, type DeadlineKind } from '@afi/shared';
import { readSetting } from './enqueue.ts';
import type { FooterSettings } from './layout.ts';
import { addressNudge } from './templates/addressNudge.ts';
import { electionReminder } from './templates/electionReminder.ts';
import type { EmailContext, EmailTransport, RenderedEmail } from './types.ts';
import { emailHash, signUnsubscribeToken, type UnsubscribeScope } from './unsubscribe.ts';

type Message = typeof emailMessages.$inferSelect;
type Prefs = typeof userEmailPrefs.$inferSelect;

export type SendDeps = {
  db: Db;
  transport: EmailTransport;
  ctx: EmailContext;
  /** Signs the List-Unsubscribe and preferences links. */
  unsubscribeSecret: string;
  /** API origin for the RFC 8058 one-click endpoint, without a trailing slash. */
  apiOrigin: string;
};

export type SendOutcome = 'sent' | 'suppressed' | 'skipped' | 'failed' | 'not_queued';

/** A send failure worth retrying (429/5xx/network); the queue redelivers after its visibility timeout. */
export class RetryableSendError extends Error {}

/** A template's preference column and how it loads what it renders. Null from `render` means skip (stale data). */
type TemplateDef = {
  pref: keyof Pick<Prefs, 'electionReminders' | 'actionAlerts' | 'newsletter'>;
  scope: UnsubscribeScope;
  render(deps: SendDeps, msg: Message, footer: FooterSettings, preferencesUrl: string): Promise<RenderedEmail | null>;
};

async function firstName(db: Db, userId: string | null) {
  if (!userId) return null;
  const [u] = await db.select({ firstName: users.firstName }).from(users).where(eq(users.id, userId)).limit(1);
  return u?.firstName ?? null;
}

export const TEMPLATES: Record<string, TemplateDef> = {
  electionReminder: {
    pref: 'electionReminders',
    scope: 'election_reminders',
    async render({ db, ctx }, msg, footer, preferencesUrl) {
      const data = (msg.templateData ?? {}) as { electionId?: string; deadlineId?: string; daysBefore?: number };
      if (!data.electionId || !data.deadlineId) return null;
      const [row] = await db
        .select({ election: elections, deadline: electionDeadlines })
        .from(electionDeadlines)
        .innerJoin(elections, eq(elections.id, electionDeadlines.electionId))
        .where(and(eq(electionDeadlines.id, data.deadlineId), eq(elections.id, data.electionId), eq(elections.status, 'published')))
        .limit(1);
      if (!row) return null; // unpublished or deleted since it was scheduled
      const urls = await readSetting<Record<string, string>>(db, 'states.voterInfoUrls', {});
      return electionReminder(
        ctx,
        {
          state: row.election.state,
          electionName: row.election.name,
          electionDate: row.election.electionDate,
          deadline: { kind: row.deadline.kind as DeadlineKind, date: row.deadline.date, timeNote: row.deadline.timeNote },
          daysBefore: Number(data.daysBefore ?? 0),
          voterInfoUrl: row.election.infoUrl || urls[row.election.state] || DEFAULT_VOTER_INFO_URL,
          firstName: await firstName(db, msg.userId),
        },
        footer,
        preferencesUrl,
      );
    },
  },
  addressNudge: {
    pref: 'actionAlerts',
    scope: 'action_alerts',
    async render({ db, ctx }, msg, footer, preferencesUrl) {
      return addressNudge(ctx, { firstName: await firstName(db, msg.userId) }, footer, preferencesUrl);
    },
  },
};

const isRetryable = (err: unknown) => {
  const e = err as { statusCode?: number; status?: number; code?: string; responseCode?: number };
  const status = e.statusCode ?? e.status; // ACS (RestError)
  if (typeof status === 'number') return status === 429 || status >= 500;
  if (typeof e.responseCode === 'number') return e.responseCode >= 400 && e.responseCode < 500; // SMTP 4xx = try later
  return ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EAI_AGAIN', 'ESOCKET'].includes(String(e.code));
};

async function finish(db: Db, id: string, status: Message['status'], extra: Partial<Message> = {}) {
  await db
    .update(emailMessages)
    .set({ status, ...extra, updatedAt: sql`now()` })
    .where(eq(emailMessages.id, id));
}

/**
 * Sends one queued message. Idempotent: the message is claimed with `UPDATE ... WHERE status = 'queued'`, so a
 * duplicate queue message (or a concurrent worker) finds nothing to do. Non-transactional mail checks suppression
 * and the user's preference first. Retryable transport errors give the claim back and throw; on the last attempt
 * (`finalAttempt`) the message is marked failed instead.
 */
export async function sendQueuedEmail(deps: SendDeps, id: string, { finalAttempt = false } = {}): Promise<SendOutcome> {
  const { db } = deps;
  const [msg] = await db
    .update(emailMessages)
    .set({ status: 'sending', attempts: sql`${emailMessages.attempts} + 1`, updatedAt: sql`now()` })
    .where(and(eq(emailMessages.id, id), eq(emailMessages.status, 'queued')))
    .returning();
  if (!msg) return 'not_queued';
  try {
    return await sendClaimed(deps, msg, finalAttempt);
  } catch (err) {
    if (err instanceof RetryableSendError) throw err;
    // An unexpected error (say, the database) after the claim: give it back, or the queue's redelivery would find the
    // row in `sending` and drop it. A retry that repeats an accepted ACS send reuses its operation id (the row id).
    await finish(db, id, 'queued', { error: String((err as Error).message ?? err).slice(0, 500) }).catch(() => {});
    throw err;
  }
}

type ClaimedMessage = typeof emailMessages.$inferSelect;

async function sendClaimed(deps: SendDeps, msg: ClaimedMessage, finalAttempt: boolean): Promise<SendOutcome> {
  const { db } = deps;
  const id = msg.id;
  if (!msg.toEmail) {
    await finish(db, id, 'skipped', { error: 'no_recipient' });
    return 'skipped';
  }
  const def = TEMPLATES[msg.template];
  if (!def) {
    await finish(db, id, 'failed', { error: `unknown_template:${msg.template}` });
    return 'failed';
  }

  if (msg.category !== 'transactional') {
    const [suppressed] = await db
      .select({ reason: emailSuppressions.reason })
      .from(emailSuppressions)
      .where(eq(emailSuppressions.emailHash, emailHash(msg.toEmail)))
      .limit(1);
    if (suppressed) {
      await finish(db, id, 'suppressed', { error: suppressed.reason });
      return 'suppressed';
    }
    if (!msg.userId) {
      await finish(db, id, 'skipped', { error: 'no_user' });
      return 'skipped';
    }
    const [user] = await db
      .select({ status: users.status, prefs: userEmailPrefs })
      .from(users)
      .leftJoin(userEmailPrefs, eq(userEmailPrefs.userId, users.id))
      .where(eq(users.id, msg.userId))
      .limit(1);
    // A missing prefs row means the defaults, which are all on.
    if (!user || user.status !== 'active' || (user.prefs && !user.prefs[def.pref])) {
      await finish(db, id, 'skipped', { error: !user || user.status !== 'active' ? 'inactive_user' : 'preference_off' });
      return 'skipped';
    }
  }

  const footer = await readSetting<FooterSettings>(db, 'email.footer', { orgName: deps.ctx.siteName, postalAddress: '' });
  if (msg.category !== 'transactional' && !footer.postalAddress?.trim()) {
    await finish(db, id, 'failed', { error: 'footer_missing_postal_address' });
    return 'failed';
  }

  const token = msg.userId ? signUnsubscribeToken(deps.unsubscribeSecret, { userId: msg.userId, scope: def.scope }) : null;
  const preferencesUrl = token ? `${deps.ctx.webOrigin}/unsubscribe?t=${encodeURIComponent(token)}` : `${deps.ctx.webOrigin}/account`;
  let rendered: RenderedEmail | null;
  try {
    rendered = await def.render(deps, msg, footer, preferencesUrl);
  } catch (err) {
    await finish(db, id, 'failed', { error: `render: ${(err as Error).message}`.slice(0, 500) });
    return 'failed';
  }
  if (!rendered) {
    await finish(db, id, 'skipped', { error: 'stale' });
    return 'skipped';
  }

  const headers: Record<string, string> = {};
  if (token && msg.category !== 'transactional') {
    headers['List-Unsubscribe'] = `<${deps.apiOrigin}/v1/email/unsubscribe?t=${encodeURIComponent(token)}>`;
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
  }

  try {
    const { providerMessageId } = await deps.transport.send({ id: msg.id, to: msg.toEmail, ...rendered, headers, category: msg.category });
    await finish(db, id, 'sent', { providerMessageId, sentAt: new Date(), error: null });
    return 'sent';
  } catch (err) {
    const message = String((err as Error).message ?? err).slice(0, 500);
    if (isRetryable(err) && !finalAttempt) {
      await finish(db, id, 'queued', { error: message });
      throw new RetryableSendError(message);
    }
    await finish(db, id, 'failed', { error: message });
    return 'failed';
  }
}

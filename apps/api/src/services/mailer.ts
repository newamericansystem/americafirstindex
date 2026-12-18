import { inArray, and, eq } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { emailSuppressions, type Db } from '@afi/db';
import {
  accountDeleted,
  createTransport,
  emailChanged,
  signInLink,
  verifySignup,
  type EmailContext,
  type EmailTransport,
  type RenderedEmail,
} from '@afi/email';
import { logTransactional } from '@afi/email/pipeline';
import type { Config } from '../config.ts';
import { emailHash } from '../lib/hash.ts';

export const SITE_NAME = 'America First Index';

/** Reasons that block even transactional mail: the address bounced or its owner reported us. */
const HARD_SUPPRESSIONS = ['hard_bounce', 'complaint'] as const;

export type MailerOptions = {
  db: Db;
  config: Pick<Config, 'APP_ENV' | 'PUBLIC_WEB_ORIGIN' | 'SMTP_URL' | 'ACS_CONNECTION_STRING' | 'MAIL_FROM'>;
  log: FastifyBaseLogger;
  /** Tests pass a MemoryTransport; null disables sending. Defaults to createTransport(config). */
  transport?: EmailTransport | null;
};

/**
 * Sends the account emails. Failures are logged, never thrown: sign-up and sign-in always answer 202, and a mail
 * outage must not reveal which addresses have accounts. Logs never include the address or the link.
 */
type SendOpts = { keepAddress?: boolean; userId?: string | null };

export function createMailer({ db, config, log, transport }: MailerOptions) {
  const webOrigin = config.PUBLIC_WEB_ORIGIN.replace(/\/$/, '');
  const t = transport !== undefined ? transport : createTransport(config);
  if (!t) log.error('Email transport is not configured (ACS_CONNECTION_STRING/MAIL_FROM); account emails are not sent');
  const ctx: EmailContext = { siteName: SITE_NAME, webOrigin, logoUrl: `${webOrigin}/brand/logo.jpg` };

  async function isHardSuppressed(email: string) {
    const [row] = await db
      .select({ reason: emailSuppressions.reason })
      .from(emailSuppressions)
      .where(and(eq(emailSuppressions.emailHash, emailHash(email)), inArray(emailSuppressions.reason, [...HARD_SUPPRESSIONS])))
      .limit(1);
    return !!row;
  }

  /**
   * Records the send in `email_messages`; never throws. `keepAddress: false` logs no address (account deleted). The
   * user id lets account deletion clear rows sent to the user's earlier addresses too.
   */
  async function record(template: string, to: string, opts: SendOpts, status: 'sent' | 'suppressed' | 'failed', extra: { providerMessageId?: string; error?: string } = {}) {
    const { keepAddress = true, userId = null } = opts;
    try {
      await logTransactional(db, { userId: keepAddress ? userId : null, toEmail: keepAddress ? to : null, template, status, ...extra });
    } catch (err) {
      log.error({ template, err: (err as Error).message }, 'email log insert failed');
    }
  }

  async function send(template: string, to: string, msg: RenderedEmail, opts: SendOpts = {}) {
    if (!t) return;
    try {
      if (await isHardSuppressed(to)) {
        log.warn({ template }, 'email suppressed');
        await record(template, to, opts, 'suppressed');
        return;
      }
      const { providerMessageId } = await t.send({ to, ...msg, category: 'transactional' });
      log.info({ template, providerMessageId }, 'email sent');
      await record(template, to, opts, 'sent', { providerMessageId });
    } catch (err) {
      log.error({ template, err: (err as Error).message }, 'email send failed');
      await record(template, to, opts, 'failed', { error: String((err as Error).message).slice(0, 500) });
    }
  }

  const link = (path: string, token: string) => `${webOrigin}${path}?token=${encodeURIComponent(token)}`;

  return {
    verifyLink: (token: string) => link('/auth/verify', token),
    sendVerifySignup: (to: string, token: string, firstName?: string | null, userId?: string) =>
      send('verifySignup', to, verifySignup(ctx, { url: link('/auth/verify', token), firstName }), { userId }),
    sendSignInLink: (to: string, token: string, firstName?: string | null, userId?: string) =>
      send('signInLink', to, signInLink(ctx, { url: link('/auth/verify', token), firstName }), { userId }),
    sendEmailChangeConfirm: (to: string, token: string, userId?: string) =>
      send('emailChanged.confirm', to, emailChanged(ctx, { kind: 'confirm', url: link('/auth/verify', token) }), { userId }),
    sendEmailChangeNotice: (to: string, newEmailMasked: string, userId?: string) =>
      send('emailChanged.notice', to, emailChanged(ctx, { kind: 'notice', newEmailMasked }), { userId }),
    sendAccountDeleted: (to: string) => send('accountDeleted', to, accountDeleted(ctx), { keepAddress: false }),
  };
}

export type Mailer = ReturnType<typeof createMailer>;

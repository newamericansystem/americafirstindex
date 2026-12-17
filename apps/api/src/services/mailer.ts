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

  async function send(template: string, to: string, msg: RenderedEmail) {
    if (!t) return;
    try {
      if (await isHardSuppressed(to)) {
        log.warn({ template }, 'email suppressed');
        return;
      }
      const { providerMessageId } = await t.send({ to, ...msg, category: 'transactional' });
      log.info({ template, providerMessageId }, 'email sent');
    } catch (err) {
      log.error({ template, err: (err as Error).message }, 'email send failed');
    }
  }

  const link = (path: string, token: string) => `${webOrigin}${path}?token=${encodeURIComponent(token)}`;

  return {
    verifyLink: (token: string) => link('/auth/verify', token),
    sendVerifySignup: (to: string, token: string, firstName?: string | null) =>
      send('verifySignup', to, verifySignup(ctx, { url: link('/auth/verify', token), firstName })),
    sendSignInLink: (to: string, token: string, firstName?: string | null) =>
      send('signInLink', to, signInLink(ctx, { url: link('/auth/verify', token), firstName })),
    sendEmailChangeConfirm: (to: string, token: string) =>
      send('emailChanged.confirm', to, emailChanged(ctx, { kind: 'confirm', url: link('/auth/verify', token) })),
    sendEmailChangeNotice: (to: string, newEmailMasked: string) =>
      send('emailChanged.notice', to, emailChanged(ctx, { kind: 'notice', newEmailMasked })),
    sendAccountDeleted: (to: string) => send('accountDeleted', to, accountDeleted(ctx)),
  };
}

export type Mailer = ReturnType<typeof createMailer>;

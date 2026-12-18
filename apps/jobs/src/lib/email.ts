import { createTransport, usableSecret, type EmailTransport } from '@afi/email';
import { createEmailQueue, type EmailQueue, type SendDeps } from '@afi/email/pipeline';
import { getDb } from './db.ts';

const SITE_NAME = 'America First Index';
let transport: EmailTransport | null | undefined;
let queue: EmailQueue | null | undefined;

const trim = (s: string) => s.replace(/\/$/, '');

/**
 * Everything `sendQueuedEmail` needs, or a reason it can't run. Throws nothing so callers decide whether a missing
 * setting is fatal (sendEmail retries) or a skip (the CLI).
 */
export function sendDeps(): { deps: SendDeps } | { missing: string } {
  if (transport === undefined) {
    transport = createTransport({
      APP_ENV: (process.env.APP_ENV as 'local' | 'dev' | 'prod') ?? 'local',
      SMTP_URL: process.env.SMTP_URL,
      ACS_CONNECTION_STRING: process.env.ACS_CONNECTION_STRING,
      MAIL_FROM: process.env.MAIL_FROM,
    });
  }
  if (!transport) return { missing: 'ACS_CONNECTION_STRING/MAIL_FROM' };
  const unsubscribeSecret = usableSecret(process.env.UNSUBSCRIBE_SECRET);
  if (!unsubscribeSecret) return { missing: 'UNSUBSCRIBE_SECRET' };
  const webOrigin = trim(process.env.PUBLIC_WEB_ORIGIN || 'http://localhost:5173');
  return {
    deps: {
      db: getDb(),
      transport,
      ctx: { siteName: SITE_NAME, webOrigin, logoUrl: `${webOrigin}/brand/logo.jpg` },
      unsubscribeSecret,
      apiOrigin: trim(process.env.API_ORIGIN || 'http://localhost:4000'),
    },
  };
}

/** The `email-outbound` queue: Azurite locally, the jobs storage account by managed identity in Azure. */
export function emailQueue(): EmailQueue | null {
  if (queue === undefined) {
    queue = createEmailQueue({
      AZURE_STORAGE_CONNECTION_STRING: process.env.AZURE_STORAGE_CONNECTION_STRING,
      STORAGE_ACCOUNT_NAME: process.env.STORAGE_ACCOUNT_NAME || process.env.AzureWebJobsStorage__accountName,
    });
  }
  return queue;
}

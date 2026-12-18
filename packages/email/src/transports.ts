import { randomUUID } from 'node:crypto';
import { EmailClient } from '@azure/communication-email';
import nodemailer, { type Transporter } from 'nodemailer';
import type { EmailTransport, OutboundEmail } from './types.ts';

/**
 * Azure Communication Services. Starts the send and returns its operation id without waiting for delivery
 * (`pollUntilDone` would add seconds to every API response). Delivery events arrive through Event Grid (step 10).
 */
export class AcsTransport implements EmailTransport {
  private readonly client: EmailClient;

  constructor(
    connectionString: string,
    private readonly from: string,
  ) {
    this.client = new EmailClient(connectionString);
  }

  async send(msg: OutboundEmail) {
    const operationId = msg.id ?? randomUUID();
    await this.client.beginSend(
      {
        senderAddress: this.from,
        content: { subject: msg.subject, html: msg.html, plainText: msg.text },
        recipients: { to: [{ address: msg.to }] },
        headers: msg.headers,
        disableUserEngagementTracking: true,
      },
      { operationId },
    );
    return { providerMessageId: operationId };
  }
}

/** SMTP, for Mailpit locally. */
export class SmtpTransport implements EmailTransport {
  private readonly transporter: Transporter;

  constructor(
    url: string,
    private readonly from: string,
  ) {
    this.transporter = nodemailer.createTransport(url);
  }

  async send(msg: OutboundEmail) {
    const info = await this.transporter.sendMail({
      from: this.from,
      to: msg.to,
      subject: msg.subject,
      html: msg.html,
      text: msg.text,
      headers: { ...msg.headers, 'X-AFI-Category': msg.category },
    });
    return { providerMessageId: String(info.messageId) };
  }
}

/** Keeps messages in memory; for tests. */
export class MemoryTransport implements EmailTransport {
  readonly sent: OutboundEmail[] = [];

  async send(msg: OutboundEmail) {
    this.sent.push(msg);
    return { providerMessageId: `memory-${this.sent.length}` };
  }

  /** Messages sent to an address, oldest first. */
  to(address: string) {
    return this.sent.filter((m) => m.to.toLowerCase() === address.toLowerCase());
  }

  clear() {
    this.sent.length = 0;
  }
}

export type TransportEnv = {
  APP_ENV: 'local' | 'dev' | 'prod';
  SMTP_URL?: string;
  ACS_CONNECTION_STRING?: string;
  MAIL_FROM?: string;
};

const LOCAL_FROM = 'America First Index <noreply@localhost>';

/**
 * SMTP (Mailpit) when `APP_ENV=local`, ACS otherwise. Returns null when the chosen transport is not configured,
 * including an unresolved Key Vault reference, so callers can log and skip instead of crashing at startup.
 */
export function createTransport(env: TransportEnv): EmailTransport | null {
  if (env.APP_ENV === 'local') {
    return new SmtpTransport(env.SMTP_URL ?? 'smtp://localhost:1025', env.MAIL_FROM ?? LOCAL_FROM);
  }
  const conn = env.ACS_CONNECTION_STRING;
  if (!conn || conn.startsWith('@Microsoft.KeyVault') || !env.MAIL_FROM) return null;
  return new AcsTransport(conn, env.MAIL_FROM);
}

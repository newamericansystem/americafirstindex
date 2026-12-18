import { and, eq, inArray, sql } from 'drizzle-orm';
import { emailMessages, emailSuppressions, type Db } from '@afi/db';
import { emailHash } from './unsubscribe.ts';

/** `data` of a `Microsoft.Communication.EmailDeliveryReportReceived` Event Grid event. */
export type DeliveryReport = {
  messageId?: string;
  recipient?: string;
  status?: string; // Delivered | Bounced | Suppressed | Failed | Quarantined | FilteredSpam | Expanded
  deliveryStatusDetails?: { statusMessage?: string };
};

export type DeliveryOutcome = 'delivered' | 'bounced' | 'suppressed' | 'failed' | 'ignored' | 'unknown_message';

const STATUS_MAP: Record<string, 'delivered' | 'bounced' | 'suppressed' | 'failed'> = {
  Delivered: 'delivered',
  Bounced: 'bounced',
  Suppressed: 'suppressed', // on ACS's own suppression list
  Failed: 'failed',
  Quarantined: 'failed',
  FilteredSpam: 'failed',
};

/**
 * Applies one ACS delivery report: matches `messageId` to `provider_message_id` (the operation id `beginSend`
 * returned) and moves the row to delivered, bounced or failed. A bounce suppresses the address by hash as
 * `hard_bounce`. Only rows still `sent`/`delivered` move, so late or repeated reports can't undo a bounce.
 */
export async function applyDeliveryReport(db: Db, report: DeliveryReport): Promise<DeliveryOutcome> {
  const status = report.status ? STATUS_MAP[report.status] : undefined;
  if (!report.messageId || !status) return 'ignored';
  return db.transaction(async (tx) => {
    const rows = await tx
      .update(emailMessages)
      .set({
        status,
        error: status === 'delivered' ? null : (report.deliveryStatusDetails?.statusMessage ?? report.status ?? null)?.slice(0, 500),
        updatedAt: sql`now()`,
      })
      .where(and(eq(emailMessages.providerMessageId, report.messageId!), inArray(emailMessages.status, ['sent', 'delivered'])))
      .returning({ toEmail: emailMessages.toEmail });
    if (!rows.length) {
      const [known] = await tx
        .select({ id: emailMessages.id })
        .from(emailMessages)
        .where(eq(emailMessages.providerMessageId, report.messageId!))
        .limit(1);
      if (!known) return 'unknown_message';
    }
    if (status === 'bounced') {
      const address = report.recipient || rows[0]?.toEmail;
      if (address) {
        // A bounce outranks an unsubscribe: it also blocks transactional mail.
        await tx
          .insert(emailSuppressions)
          .values({ emailHash: emailHash(address), reason: 'hard_bounce' })
          .onConflictDoUpdate({ target: emailSuppressions.emailHash, set: { reason: 'hard_bounce' }, where: sql`${emailSuppressions.reason} IN ('unsubscribed', 'deleted')` });
      }
    }
    return status;
  });
}

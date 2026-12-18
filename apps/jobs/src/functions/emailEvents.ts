import { app, type EventGridEvent, type InvocationContext } from '@azure/functions';
import { applyDeliveryReport, type DeliveryReport } from '@afi/email/pipeline';
import { toLogger } from '../lib/congress.ts';
import { getDb } from '../lib/db.ts';

const DELIVERY_REPORT = 'Microsoft.Communication.EmailDeliveryReportReceived';

/**
 * ACS delivery reports through the Event Grid subscription `deploy-env.yml` creates. Updates the message's status
 * and suppresses hard bounces. Logs carry the message id and status, never the recipient.
 */
export async function emailEvents(event: EventGridEvent, context: InvocationContext): Promise<void> {
  const log = toLogger(context);
  if (event.eventType !== DELIVERY_REPORT) {
    log.info('emailEvents: ignored event', { eventType: event.eventType });
    return;
  }
  const report = (event.data ?? {}) as DeliveryReport;
  const outcome = await applyDeliveryReport(getDb(), report);
  log.info('emailEvents', { messageId: report.messageId, status: report.status, outcome });
}

app.eventGrid('emailEvents', { handler: emailEvents });

import { app, type InvocationContext } from '@azure/functions';
import { RetryableSendError, sendQueuedEmail } from '@afi/email/pipeline';
import { toLogger } from '../lib/congress.ts';
import { sendDeps } from '../lib/email.ts';

/** Must match `extensions.queues.maxDequeueCount` in host.json. */
const MAX_DEQUEUE = 5;

/**
 * Reads `{ "id": "<email_messages.id>" }` from `email-outbound` and sends that message. Throwing makes the queue
 * redeliver after its visibility timeout; after `maxDequeueCount` tries the message goes to `email-outbound-poison`.
 */
export async function sendEmail(message: unknown, context: InvocationContext): Promise<void> {
  const log = toLogger(context);
  const id = (message as { id?: unknown } | null)?.id;
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) {
    log.error('sendEmail: malformed message dropped');
    return;
  }
  const setup = sendDeps();
  // Missing configuration: throw so the message is retried (and lands in the poison queue if it stays broken).
  if ('missing' in setup) throw new Error(`sendEmail: ${setup.missing} is not set`);
  const dequeueCount = Number(context.triggerMetadata?.dequeueCount ?? 1);
  try {
    const outcome = await sendQueuedEmail(setup.deps, id, { finalAttempt: dequeueCount >= MAX_DEQUEUE });
    log.info('sendEmail', { id, outcome, dequeueCount });
  } catch (err) {
    if (err instanceof RetryableSendError) log.warn('sendEmail: will retry', { id, dequeueCount, error: err.message });
    throw err;
  }
}

app.storageQueue('sendEmail', {
  queueName: 'email-outbound',
  connection: 'AzureWebJobsStorage',
  handler: sendEmail,
});

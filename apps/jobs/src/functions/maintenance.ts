import { app, type InvocationContext } from '@azure/functions';
import { toLogger } from '../lib/congress.ts';
import { tasks } from '../tasks.ts';

/** Tasks admins can start from the admin panel (`POST /v1/admin/maintenance/*`). */
const QUEUED_TASKS = ['reresolveUsers'] as const;
type QueuedTask = (typeof QUEUED_TASKS)[number];

/** Reads `{ "task": "reresolveUsers" }` messages from the `maintenance` queue. */
export async function maintenance(message: unknown, context: InvocationContext): Promise<void> {
  const task = (message as { task?: unknown } | null)?.task;
  if (typeof task !== 'string' || !(QUEUED_TASKS as readonly string[]).includes(task)) {
    context.error('maintenance: unknown task; message dropped', { task });
    return;
  }
  await tasks[task as QueuedTask](toLogger(context));
}

app.storageQueue('maintenance', {
  queueName: 'maintenance',
  connection: 'AzureWebJobsStorage',
  handler: maintenance,
});

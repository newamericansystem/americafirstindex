import { app, type InvocationContext, type Timer } from '@azure/functions';
import { toLogger } from '../lib/congress.ts';
import { tasks } from '../tasks.ts';

export async function cleanupAuth(_timer: Timer, context: InvocationContext): Promise<void> {
  await tasks.cleanupAuth(toLogger(context));
}

app.timer('cleanupAuth', {
  schedule: '0 0 9 * * *',
  handler: cleanupAuth,
});

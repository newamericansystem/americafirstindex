import { app, type InvocationContext, type Timer } from '@azure/functions';
import { toLogger } from '../lib/congress.ts';
import { tasks } from '../tasks.ts';

export async function syncLda(_timer: Timer, context: InvocationContext): Promise<void> {
  const log = toLogger(context);
  try {
    await tasks.syncLda(log);
  } catch (err) {
    log.error('syncLda failed', { error: (err as Error).message });
    throw err;
  }
}

// Daily 08:00 UTC.
app.timer('syncLda', {
  schedule: '0 0 8 * * *',
  handler: syncLda,
});

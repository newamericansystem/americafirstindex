import { app, type InvocationContext, type Timer } from '@azure/functions';
import { toLogger } from '../lib/congress.ts';
import { tasks } from '../tasks.ts';

export async function syncStateBills(_timer: Timer, context: InvocationContext): Promise<void> {
  const log = toLogger(context);
  try {
    await tasks.syncStateBills(log);
  } catch (err) {
    log.error('syncStateBills failed', { error: (err as Error).message });
    throw err;
  }
}

// Daily 07:00 UTC.
app.timer('syncStateBills', {
  schedule: '0 0 7 * * *',
  handler: syncStateBills,
});

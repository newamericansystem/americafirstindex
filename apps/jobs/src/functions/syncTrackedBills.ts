import { app, type InvocationContext, type Timer } from '@azure/functions';
import { toLogger } from '../lib/congress.ts';
import { tasks } from '../tasks.ts';

export async function syncTrackedBills(_timer: Timer, context: InvocationContext): Promise<void> {
  const log = toLogger(context);
  try {
    await tasks.syncTrackedBills(log);
  } catch (err) {
    log.error('syncTrackedBills failed', { error: (err as Error).message });
    throw err;
  }
}

// Hourly at :15.
app.timer('syncTrackedBills', {
  schedule: '0 15 * * * *',
  handler: syncTrackedBills,
});

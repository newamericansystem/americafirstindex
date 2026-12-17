import { app, type InvocationContext, type Timer } from '@azure/functions';
import { toLogger } from '../lib/congress.ts';
import { tasks } from '../tasks.ts';

export async function syncStateLegislators(_timer: Timer, context: InvocationContext): Promise<void> {
  const log = toLogger(context);
  try {
    await tasks.syncStateLegislators(log);
  } catch (err) {
    log.error('syncStateLegislators failed', { error: (err as Error).message });
    throw err;
  }
}

// Weekly, Mondays 10:00 UTC.
app.timer('syncStateLegislators', {
  schedule: '0 0 10 * * 1',
  handler: syncStateLegislators,
});

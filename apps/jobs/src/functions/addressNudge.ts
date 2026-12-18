import { app, type InvocationContext, type Timer } from '@azure/functions';
import { toLogger } from '../lib/congress.ts';
import { tasks } from '../tasks.ts';

export async function addressNudge(_timer: Timer, context: InvocationContext): Promise<void> {
  const log = toLogger(context);
  try {
    await tasks.addressNudge(log);
  } catch (err) {
    log.error('addressNudge failed', { error: (err as Error).message });
    throw err;
  }
}

// Tuesdays 16:00 UTC (late morning in the continental US).
app.timer('addressNudge', {
  schedule: '0 0 16 * * 2',
  handler: addressNudge,
});

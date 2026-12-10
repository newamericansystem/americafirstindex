import { app, type InvocationContext, type Timer } from '@azure/functions';
import { toLogger } from '../lib/congress.ts';
import { tasks } from '../tasks.ts';

export async function syncMemberBills(_timer: Timer, context: InvocationContext): Promise<void> {
  const log = toLogger(context);
  try {
    await tasks.syncMemberBills(log);
  } catch (err) {
    log.error('syncMemberBills failed', { error: (err as Error).message });
    throw err;
  }
}

app.timer('syncMemberBills', {
  schedule: '0 30 8 * * *',
  handler: syncMemberBills,
});

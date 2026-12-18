import { app, type InvocationContext, type Timer } from '@azure/functions';
import { toLogger } from '../lib/congress.ts';
import { tasks } from '../tasks.ts';

export async function syncMemberCommittees(_timer: Timer, context: InvocationContext): Promise<void> {
  const log = toLogger(context);
  try {
    await tasks.syncMemberCommittees(log);
  } catch (err) {
    log.error('syncMemberCommittees failed', { error: (err as Error).message });
    throw err;
  }
}

// Weekly, Sundays 09:00 UTC (before Monday's LDA matching).
app.timer('syncMemberCommittees', {
  schedule: '0 0 9 * * 0',
  handler: syncMemberCommittees,
});

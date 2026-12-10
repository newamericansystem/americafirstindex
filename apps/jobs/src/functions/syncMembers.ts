import { app, type InvocationContext, type Timer } from '@azure/functions';
import { toLogger } from '../lib/congress.ts';
import { tasks } from '../tasks.ts';

export async function syncMembers(_timer: Timer, context: InvocationContext): Promise<void> {
  const log = toLogger(context);
  try {
    await tasks.syncMembers(log);
  } catch (err) {
    log.error('syncMembers failed', { error: (err as Error).message });
    throw err;
  }
}

app.timer('syncMembers', {
  schedule: '0 0 8 * * *',
  handler: syncMembers,
});

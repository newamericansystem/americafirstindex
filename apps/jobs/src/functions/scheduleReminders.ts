import { app, type InvocationContext, type Timer } from '@azure/functions';
import { toLogger } from '../lib/congress.ts';
import { tasks } from '../tasks.ts';

export async function scheduleReminders(_timer: Timer, context: InvocationContext): Promise<void> {
  const log = toLogger(context);
  try {
    await tasks.scheduleReminders(log);
  } catch (err) {
    log.error('scheduleReminders failed', { error: (err as Error).message });
    throw err;
  }
}

// Hourly at :05. Stop reminders without a deploy: app setting AzureWebJobs.scheduleReminders.Disabled=true.
app.timer('scheduleReminders', {
  schedule: '0 5 * * * *',
  handler: scheduleReminders,
});

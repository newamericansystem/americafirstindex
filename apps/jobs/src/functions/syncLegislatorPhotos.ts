import { app, type InvocationContext, type Timer } from '@azure/functions';
import { toLogger } from '../lib/congress.ts';
import { tasks } from '../tasks.ts';

export async function syncLegislatorPhotos(_timer: Timer, context: InvocationContext): Promise<void> {
  const log = toLogger(context);
  try {
    await tasks.syncLegislatorPhotos(log);
  } catch (err) {
    log.error('syncLegislatorPhotos failed', { error: (err as Error).message });
    throw err;
  }
}

// Daily at 11:00 UTC (after Monday's 10:00 legislator sync); each run stops after ~20 minutes, so the first ~7,000
// photos take a few days and later runs only fetch photos whose URL changed.
app.timer('syncLegislatorPhotos', {
  schedule: '0 0 11 * * *',
  handler: syncLegislatorPhotos,
});

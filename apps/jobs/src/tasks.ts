import { syncMemberBills, syncMembers, type Logger } from '@afi/congress';
import { getCongressClient, intSetting } from './lib/congress.ts';
import { cleanupAuth, reresolveUsers } from '@afi/db/accounts-maintenance';
import { getDb } from './lib/db.ts';
import { syncLegislatorPhotos, syncStateLegislators } from '@afi/openstates';
import { mediaStore } from './lib/media.ts';

/** Handlers shared by the timer functions and the local CLI. */
export const tasks = {
  async syncMembers(log: Logger) {
    const result = await syncMembers(getDb(), getCongressClient(), {
      log,
      detailBatch: intSetting('MEMBER_DETAIL_BATCH', 150),
    });
    log.info('syncMembers finished', result);
    return result;
  },

  async syncMemberBills(log: Logger) {
    const result = await syncMemberBills(getDb(), getCongressClient(), {
      log,
      batch: intSetting('MEMBER_BILLS_BATCH', 200),
    });
    log.info('syncMemberBills finished', result);
    return result;
  },

  /** Open States bulk CSVs need no key; OPENSTATES_API_KEY is only a fallback. `STATES=TX,WY` limits a backfill. */
  async syncStateLegislators(log: Logger) {
    const states = process.env.STATES?.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
    if (!process.env.OPENSTATES_API_KEY) log.info('OPENSTATES_API_KEY not set; using Open States bulk files only');
    const { unmatched, ...result } = await syncStateLegislators(getDb(), {
      log,
      states: states?.length ? states : undefined,
      apiKey: process.env.OPENSTATES_API_KEY,
    });
    log.info('syncStateLegislators finished', { ...result, unmatched: unmatched.length });
    return { ...result, unmatched };
  },

  /** Copies state legislators' photos into the media container as thumbnails (see `syncLegislatorPhotos`). */
  async syncLegislatorPhotos(log: Logger) {
    const store = mediaStore();
    if (!store) {
      log.warn('syncLegislatorPhotos skipped: no STORAGE_ACCOUNT_NAME or AZURE_STORAGE_CONNECTION_STRING');
      return { copied: 0, failed: 0, remaining: 0 };
    }
    const result = await syncLegislatorPhotos(getDb(), { log, store });
    log.info('syncLegislatorPhotos finished', result);
    return result;
  },

  async cleanupAuth(log: Logger) {
    const result = await cleanupAuth(getDb());
    log.info('cleanupAuth finished', result);
    return result;
  },

  async reresolveUsers(log: Logger) {
    const result = await reresolveUsers(getDb());
    log.info('reresolveUsers finished', result);
    return result;
  },
} satisfies Record<string, (log: Logger) => Promise<unknown>>;

export type TaskName = keyof typeof tasks;

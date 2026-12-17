import { syncMemberBills, syncMembers, type Logger } from '@afi/congress';
import { getCongressClient, intSetting } from './lib/congress.ts';
import { cleanupAuth, reresolveUsers } from '@afi/db/accounts-maintenance';
import { getDb } from './lib/db.ts';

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

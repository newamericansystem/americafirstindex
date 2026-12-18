import { syncMemberBills, syncMembers, type Logger } from '@afi/congress';
import { getCongressClient, intSetting, secret } from './lib/congress.ts';
import { cleanupAuth, reresolveUsers } from '@afi/db/accounts-maintenance';
import { getDb } from './lib/db.ts';
import { OpenStatesClient, refreshStateBill, syncLegislatorPhotos, syncStateBills, syncStateLegislators } from '@afi/openstates';
import { FecClient, LdaClient, syncLda, syncMemberCommittees } from '@afi/lda';
import { refreshFederalBill } from '@afi/congress';
import { bills, trackedBills } from '@afi/db';
import { parseFederalBillId } from '@afi/shared';
import { eq, ne } from 'drizzle-orm';
import { mediaStore } from './lib/media.ts';
import { emailQueue, sendDeps } from './lib/email.ts';
import { addressNudge, requeueStale, scheduleReminders, sendQueuedEmail } from '@afi/email/pipeline';
import { emailMessages } from '@afi/db';
import { asc } from 'drizzle-orm';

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

  /** Open States bills for each state (`STATES=TX,WY` limits a backfill); resumes where the last run stopped. */
  async syncStateBills(log: Logger) {
    const apiKey = secret('OPENSTATES_API_KEY');
    if (!apiKey) {
      log.warn('syncStateBills skipped: OPENSTATES_API_KEY is not set');
      return null;
    }
    const states = process.env.STATES?.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
    const client = new OpenStatesClient({
      apiKey,
      perMinute: intSetting('OPENSTATES_REQUESTS_PER_MINUTE', 10),
      maxRequests: intSetting('OPENSTATES_MAX_REQUESTS', 450),
    });
    const result = await syncStateBills(getDb(), client, { log, states: states?.length ? states : undefined });
    log.info('syncStateBills finished', { ...result, requestsLeft: client.budgetLeft() });
    return result;
  },

  /** Refreshes every tracked (not archived) bill from Congress.gov or Open States. */
  async syncTrackedBills(log: Logger) {
    const db = getDb();
    const rows = await db
      .select({ id: bills.id, jurisdiction: bills.jurisdiction, sourceId: bills.sourceId })
      .from(trackedBills)
      .innerJoin(bills, eq(bills.id, trackedBills.billId))
      .where(ne(trackedBills.status, 'archived'));
    const openStatesKey = secret('OPENSTATES_API_KEY');
    const openStates = openStatesKey
      ? new OpenStatesClient({ apiKey: openStatesKey, perMinute: intSetting('OPENSTATES_REQUESTS_PER_MINUTE', 10), maxRequests: 100 })
      : null;
    const result = { refreshed: 0, missing: 0, skipped: 0, errors: 0 };
    for (const row of rows) {
      try {
        let found: boolean | null = null;
        const federal = parseFederalBillId(row.id);
        if (federal) found = await refreshFederalBill(db, getCongressClient(), federal);
        else if (openStates && row.sourceId) found = !!(await refreshStateBill(db, openStates, { state: row.jurisdiction, sourceId: row.sourceId }));
        if (found === null) result.skipped++;
        else if (found) result.refreshed++;
        else {
          result.missing++;
          log.warn('tracked bill not found upstream', { billId: row.id });
        }
      } catch (err) {
        result.errors++;
        log.warn('tracked bill refresh failed', { billId: row.id, error: (err as Error).message });
      }
    }
    log.info('syncTrackedBills finished', result);
    return result;
  },

  /** FEC committees of current members (bioguide → FEC IDs from congress-legislators), for LD-203 matching. */
  async syncMemberCommittees(log: Logger) {
    const apiKey = secret('CONGRESS_API_KEY'); // an api.data.gov key; OpenFEC accepts it
    if (!apiKey) throw new Error('CONGRESS_API_KEY is not set');
    const fec = new FecClient({ apiKey, perMinute: intSetting('FEC_REQUESTS_PER_MINUTE', 15) });
    const result = await syncMemberCommittees(getDb(), fec, { log });
    log.info('syncMemberCommittees finished', result);
    if (result.coverage < 90) log.warn('under 90% of current members have an FEC committee', { coverage: result.coverage });
    return result;
  },

  /** LD-203 contributions and LD-1/LD-2 filings posted since the last run, then contribution matching. */
  async syncLda(log: Logger) {
    const apiKey = secret('LDA_API_KEY');
    if (!apiKey) log.warn('LDA_API_KEY is not set; using the anonymous rate limit (15 requests a minute)');
    const client = new LdaClient({ apiKey });
    const minutes = intSetting('LDA_MAX_MINUTES', 25);
    const result = await syncLda(getDb(), client, {
      log,
      maxRequests: intSetting('LDA_MAX_REQUESTS', 2_400),
      deadline: new Date(Date.now() + minutes * 60_000),
    });
    log.info('syncLda finished', result);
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

  /** Hourly: queues election reminders for time zones where it is now the send hour; re-enqueues stale messages. */
  async scheduleReminders(log: Logger) {
    const queue = emailQueue();
    if (!queue) {
      log.warn('scheduleReminders skipped: no storage configured for the email queue');
      return null;
    }
    const result = await scheduleReminders(getDb(), queue, { log });
    const requeued = await requeueStale(getDb(), queue);
    log.info('scheduleReminders finished', { queued: result.queued, requeued });
    return { ...result, requeued };
  },

  /** Weekly: the one-time "add your address" email to ZIP-only users. */
  async addressNudge(log: Logger) {
    const queue = emailQueue();
    if (!queue) {
      log.warn('addressNudge skipped: no storage configured for the email queue');
      return null;
    }
    return addressNudge(getDb(), queue, { log });
  },

  /**
   * Local CLI only: sends every `queued` message straight from the database, for when the Functions host
   * (and its queue trigger) isn't running. Same code path as the `sendEmail` function.
   */
  async sendQueued(log: Logger) {
    const setup = sendDeps();
    if ('missing' in setup) {
      log.warn(`sendQueued skipped: ${setup.missing} is not set`);
      return null;
    }
    const rows = await getDb()
      .select({ id: emailMessages.id })
      .from(emailMessages)
      .where(eq(emailMessages.status, 'queued'))
      .orderBy(asc(emailMessages.createdAt))
      .limit(500);
    const outcomes: Record<string, number> = {};
    for (const { id } of rows) {
      const outcome = await sendQueuedEmail(setup.deps, id, { finalAttempt: true });
      outcomes[outcome] = (outcomes[outcome] ?? 0) + 1;
    }
    log.info('sendQueued finished', outcomes);
    return outcomes;
  },
} satisfies Record<string, (log: Logger) => Promise<unknown>>;

export type TaskName = keyof typeof tasks;

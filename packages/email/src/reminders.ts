import { sql } from 'drizzle-orm';
import type { Db } from '@afi/db';
import { addDays, DEADLINE_KINDS, localDateHour, type DeadlineKind } from '@afi/shared';
import { enqueueEmails, readSetting, type NewEmail } from './enqueue.ts';
import type { EmailQueue } from './queue.ts';

export type ReminderScheduleEntry = { kind: DeadlineKind; daysBefore: number[] };
type Logger = { info(msg: string, data?: Record<string, unknown>): void; warn(msg: string, data?: Record<string, unknown>): void };

export const DEFAULT_REMINDER_SCHEDULE: ReminderScheduleEntry[] = [
  { kind: 'registration', daysBefore: [14, 3] },
  { kind: 'absentee_request', daysBefore: [7] },
  { kind: 'early_voting_start', daysBefore: [0] },
  { kind: 'election_day', daysBefore: [1, 0] },
];

/** Suppression hash computed in SQL; must equal `emailHash()` (sha256 hex of the trimmed, lowercased address). */
const SQL_EMAIL_HASH = sql`encode(sha256(convert_to(lower(trim(u.email::text)), 'UTF8')), 'hex')`;

function validSchedule(value: unknown, log: Logger): ReminderScheduleEntry[] {
  if (!Array.isArray(value)) return DEFAULT_REMINDER_SCHEDULE;
  return value.filter((e): e is ReminderScheduleEntry => {
    const ok =
      e &&
      (DEADLINE_KINDS as readonly string[]).includes(e.kind) &&
      Array.isArray(e.daysBefore) &&
      e.daysBefore.every((d: unknown) => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 60);
    if (!ok) log.warn('reminders.schedule: entry ignored', { entry: e });
    return ok;
  });
}

/**
 * Hourly: for every time zone of active users where it is now `reminders.sendHourLocal`, queue one
 * `electionReminder` per (deadline, daysBefore, user) for published deadlines `daysBefore` days from the local date.
 * The dedupe key `reminder:{deadlineId}:{daysBefore}:{userId}` makes re-runs within the hour (or a retried run) safe.
 */
export async function scheduleReminders(db: Db, queue: EmailQueue, { now = new Date(), log }: { now?: Date; log: Logger }) {
  const schedule = validSchedule(await readSetting<unknown>(db, 'reminders.schedule', DEFAULT_REMINDER_SCHEDULE), log);
  const sendHour = Number(await readSetting<unknown>(db, 'reminders.sendHourLocal', 9));
  const zones = await db.execute<{ timezone: string }>(
    sql`SELECT DISTINCT timezone FROM users WHERE status = 'active' AND timezone IS NOT NULL ORDER BY timezone`,
  );
  const counts: Record<string, number> = {};
  let total = 0;
  for (const { timezone } of zones.rows) {
    let local: { date: string; hour: number };
    try {
      local = localDateHour(timezone, now);
    } catch {
      log.warn('scheduleReminders: unknown time zone', { timezone });
      continue;
    }
    if (local.hour !== sendHour) continue;
    for (const entry of schedule) {
      for (const daysBefore of entry.daysBefore) {
        const target = addDays(local.date, daysBefore);
        const deadlines = await db.execute<{ deadline_id: string; election_id: string }>(sql`
          SELECT d.id AS deadline_id, e.id AS election_id
          FROM election_deadlines d JOIN elections e ON e.id = d.election_id
          WHERE e.status = 'published' AND d.kind = ${entry.kind} AND d.date = ${target}`);
        for (const d of deadlines.rows) {
          const recipients = await db.execute<{ id: string; email: string }>(sql`
            SELECT u.id, u.email::text AS email
            FROM users u
            JOIN elections e ON e.id = ${d.election_id}
            LEFT JOIN user_email_prefs p ON p.user_id = u.id
            WHERE u.status = 'active' AND u.timezone = ${timezone} AND u.state = e.state
              AND (e.scope <> 'districts' OR u.cd_key = ANY(e.boundary_keys) OR u.sldu_key = ANY(e.boundary_keys)
                   OR u.sldl_key = ANY(e.boundary_keys) OR u.county_key = ANY(e.boundary_keys) OR u.vtd_key = ANY(e.boundary_keys))
              AND coalesce(p.election_reminders, true)
              AND NOT EXISTS (SELECT 1 FROM email_suppressions s WHERE s.email_hash = ${SQL_EMAIL_HASH})`);
          const messages: NewEmail[] = recipients.rows.map((u) => ({
            userId: u.id,
            toEmail: u.email,
            category: 'reminder',
            template: 'electionReminder',
            templateData: { electionId: d.election_id, deadlineId: d.deadline_id, daysBefore },
            dedupeKey: `reminder:${d.deadline_id}:${daysBefore}:${u.id}`,
          }));
          const queued = await enqueueEmails(db, queue, messages);
          const key = `${timezone}|${d.deadline_id}|${daysBefore}`;
          counts[key] = queued;
          total += queued;
          log.info('scheduleReminders: queued', { timezone, deadlineId: d.deadline_id, kind: entry.kind, daysBefore, recipients: messages.length, queued });
        }
      }
    }
  }
  return { queued: total, counts };
}

/**
 * Weekly: one email, ever, to active users who signed up 7+ days ago with only a ZIP code, asking them to add an
 * address for precinct-level information. Respects the action-alerts preference and suppressions.
 */
export async function addressNudge(db: Db, queue: EmailQueue, { log }: { log: Logger }) {
  const rows = await db.execute<{ id: string; email: string }>(sql`
    SELECT u.id, u.email::text AS email
    FROM users u LEFT JOIN user_email_prefs p ON p.user_id = u.id
    WHERE u.status = 'active' AND u.location_precision = 'zip' AND u.created_at <= now() - interval '7 days'
      AND coalesce(p.action_alerts, true)
      AND NOT EXISTS (SELECT 1 FROM email_suppressions s WHERE s.email_hash = ${SQL_EMAIL_HASH})
      AND NOT EXISTS (SELECT 1 FROM email_messages m WHERE m.dedupe_key = 'address-nudge:' || u.id::text)`);
  const queued = await enqueueEmails(
    db,
    queue,
    rows.rows.map((u) => ({
      userId: u.id,
      toEmail: u.email,
      category: 'reminder' as const,
      template: 'addressNudge',
      dedupeKey: `address-nudge:${u.id}`,
    })),
  );
  log.info('addressNudge: queued', { eligible: rows.rows.length, queued });
  return { queued };
}

import { afterAll, beforeEach, describe, expect, it, inject, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { createDb, electionDeadlines, elections, emailMessages, emailSuppressions, siteSettings, userEmailPrefs, users } from '@afi/db';
import { MemoryTransport, emailHash, verifyUnsubscribeToken } from '../src/index.ts';
import {
  MemoryEmailQueue,
  RetryableSendError,
  addressNudge,
  applyDeliveryReport,
  enqueueEmails,
  requeueStale,
  scheduleReminders,
  sendQueuedEmail,
  type SendDeps,
} from '../src/pipeline.ts';

const { pool, db } = createDb(inject('databaseUrl'), { max: 2 });
afterAll(() => pool.end());

const SECRET = 'x'.repeat(40);
const log = { info: vi.fn(), warn: vi.fn() };
let transport: MemoryTransport;
let deps: SendDeps;

const ctx = { siteName: 'America First Index', webOrigin: 'https://web.test', logoUrl: null };

beforeEach(async () => {
  await db.execute(sql`TRUNCATE users, elections, email_messages, email_suppressions CASCADE`);
  await db.execute(sql`DELETE FROM site_settings WHERE key IN ('reminders.sendHourLocal', 'reminders.schedule')`);
  await db
    .insert(siteSettings)
    .values([
      { key: 'reminders.sendHourLocal', value: 9 },
      { key: 'reminders.schedule', value: [{ kind: 'registration', daysBefore: [14, 3] }, { kind: 'election_day', daysBefore: [1, 0] }] },
    ]);
  transport = new MemoryTransport();
  deps = { db, transport, ctx, unsubscribeSecret: SECRET, apiOrigin: 'https://api.test' };
});

async function addUser(email: string, over: Partial<typeof users.$inferInsert> = {}) {
  const [u] = await db
    .insert(users)
    .values({ email, zip: '78701', state: 'TX', cdKey: 'TX-21', status: 'active', timezone: 'America/Chicago', ...over })
    .returning();
  return u!;
}

async function addElection(over: Partial<typeof elections.$inferInsert> = {}, deadlines: { kind: 'registration' | 'election_day'; date: string }[] = []) {
  const [e] = await db
    .insert(elections)
    .values({ state: 'TX', name: 'TEST Primary', kind: 'primary', electionDate: '2027-03-02', cycle: 2027, status: 'published', sourceUrl: 'https://example.org', ...over })
    .returning();
  const ds = deadlines.length
    ? await db.insert(electionDeadlines).values(deadlines.map((d) => ({ electionId: e!.id, ...d }))).returning()
    : [];
  return { election: e!, deadlines: ds };
}

async function queueOne(userId: string, email: string, template = 'addressNudge', data: Record<string, unknown> | null = null) {
  const q = new MemoryEmailQueue();
  await enqueueEmails(db, q, [{ userId, toEmail: email, category: 'reminder', template, templateData: data, dedupeKey: `t:${userId}:${template}` }]);
  return q.ids[0]!;
}

describe('sendQueuedEmail', () => {
  it('sends with List-Unsubscribe headers, the postal address and a working preferences link', async () => {
    const u = await addUser('pat@example.com', { firstName: 'Pat' });
    const id = await queueOne(u.id, u.email);
    expect(await sendQueuedEmail(deps, id)).toBe('sent');
    const [m] = transport.sent;
    expect(m!.subject).toBe('Add your address to see your precinct and local opportunities');
    expect(m!.headers!['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    const token = /t=([^>]+)>/.exec(m!.headers!['List-Unsubscribe']!)![1]!;
    expect(verifyUnsubscribeToken(SECRET, decodeURIComponent(token))).toEqual({ userId: u.id, scope: 'action_alerts' });
    expect(m!.text).toContain('5900 BALCONES DRIVE SUITE 23684');
    expect(m!.html).toContain('https://web.test/unsubscribe?t=');
    const [row] = await db.select().from(emailMessages).where(eq(emailMessages.id, id));
    expect(row).toMatchObject({ status: 'sent', providerMessageId: 'memory-1', attempts: 1 });
  });

  it('is idempotent: the same queue message twice sends once', async () => {
    const u = await addUser('pat@example.com');
    const id = await queueOne(u.id, u.email);
    const results = await Promise.all([sendQueuedEmail(deps, id), sendQueuedEmail(deps, id)]);
    expect(results.sort()).toEqual(['not_queued', 'sent']);
    expect(transport.sent).toHaveLength(1);
  });

  it('skips when the preference is off and suppresses a suppressed address', async () => {
    const a = await addUser('a@example.com');
    const b = await addUser('b@example.com');
    await db.insert(userEmailPrefs).values({ userId: a.id, actionAlerts: false });
    await db.insert(emailSuppressions).values({ emailHash: emailHash(' B@Example.com'), reason: 'unsubscribed' });
    expect(await sendQueuedEmail(deps, await queueOne(a.id, a.email))).toBe('skipped');
    expect(await sendQueuedEmail(deps, await queueOne(b.id, b.email))).toBe('suppressed');
    expect(transport.sent).toHaveLength(0);
  });

  it('gives the claim back on a retryable error and fails on the final attempt', async () => {
    const u = await addUser('pat@example.com');
    const id = await queueOne(u.id, u.email);
    const flaky = { send: vi.fn().mockRejectedValue(Object.assign(new Error('throttled'), { statusCode: 429 })) };
    await expect(sendQueuedEmail({ ...deps, transport: flaky }, id)).rejects.toBeInstanceOf(RetryableSendError);
    let [row] = await db.select().from(emailMessages).where(eq(emailMessages.id, id));
    expect(row).toMatchObject({ status: 'queued', attempts: 1 });
    expect(await sendQueuedEmail({ ...deps, transport: flaky }, id, { finalAttempt: true })).toBe('failed');
    [row] = await db.select().from(emailMessages).where(eq(emailMessages.id, id));
    expect(row).toMatchObject({ status: 'failed', attempts: 2 });
  });

  it('sends with the row id, so a retried ACS send reuses its operation id', async () => {
    const u = await addUser('pat@example.com');
    const id = await queueOne(u.id, u.email);
    const spy = { send: vi.fn().mockResolvedValue({ providerMessageId: 'op' }) };
    expect(await sendQueuedEmail({ ...deps, transport: spy }, id)).toBe('sent');
    expect(spy.send.mock.calls[0]![0]).toMatchObject({ id });
  });

  it('gives the claim back when an unexpected error follows the claim', async () => {
    const u = await addUser('pat@example.com');
    const id = await queueOne(u.id, u.email);
    const broken = { send: vi.fn().mockRejectedValue(new Error('unused')) };
    // The footer read fails after the claim.
    const failingDb = new Proxy(db, {
      get(target, prop, recv) {
        if (prop === 'select') return () => { throw new Error('connection reset'); };
        return Reflect.get(target, prop, recv);
      },
    });
    await expect(sendQueuedEmail({ ...deps, db: failingDb, transport: broken }, id)).rejects.toThrow('connection reset');
    const [row] = await db.select().from(emailMessages).where(eq(emailMessages.id, id));
    expect(row).toMatchObject({ status: 'queued', attempts: 1, error: 'connection reset' });
    expect(await sendQueuedEmail(deps, id)).toBe('sent');
  });

  it('requeueStale recovers rows stuck in sending and gives up after five attempts', async () => {
    const u = await addUser('pat@example.com');
    const stuck = await queueOne(u.id, u.email);
    const hopeless = await queueOne(u.id, u.email, 'electionReminder', {});
    await db.execute(sql`UPDATE email_messages SET status = 'sending', updated_at = now() - interval '20 minutes', attempts = 1 WHERE id = ${stuck}`);
    await db.execute(sql`UPDATE email_messages SET status = 'sending', updated_at = now() - interval '20 minutes', attempts = 5 WHERE id = ${hopeless}`);
    const q = new MemoryEmailQueue();
    expect(await requeueStale(db, q)).toBe(1);
    expect(q.ids).toEqual([stuck]);
    const rows = await db.select().from(emailMessages);
    expect(rows.find((r) => r.id === stuck)).toMatchObject({ status: 'queued', error: 'stuck_sending' });
    expect(rows.find((r) => r.id === hopeless)).toMatchObject({ status: 'failed', error: 'stuck_sending' });
  });

  it('skips a reminder whose election was unpublished after scheduling', async () => {
    const u = await addUser('pat@example.com');
    const { election, deadlines } = await addElection({}, [{ kind: 'registration', date: '2027-02-01' }]);
    const id = await queueOne(u.id, u.email, 'electionReminder', { electionId: election.id, deadlineId: deadlines[0]!.id, daysBefore: 3 });
    await db.update(elections).set({ status: 'draft' }).where(eq(elections.id, election.id));
    expect(await sendQueuedEmail(deps, id)).toBe('skipped');
  });
});

describe('scheduleReminders', () => {
  // 2027-01-29 15:00 UTC = 09:00 in Chicago (CST, UTC-6) = 10:00 in New York.
  const nineInChicago = new Date('2027-01-29T15:00:00Z');

  it('queues reminders only for time zones at the send hour, and re-runs queue nothing new', async () => {
    const tx = await addUser('tx@example.com');
    await addUser('ny@example.com', { state: 'TX', timezone: 'America/New_York' });
    const { deadlines } = await addElection({}, [{ kind: 'registration', date: '2027-02-01' }]); // 3 days after the 29th
    const q = new MemoryEmailQueue();
    const first = await scheduleReminders(db, q, { now: nineInChicago, log });
    expect(first.queued).toBe(1);
    const [row] = await db.select().from(emailMessages);
    expect(row).toMatchObject({ userId: tx.id, dedupeKey: `reminder:${deadlines[0]!.id}:3:${tx.id}`, template: 'electionReminder' });
    expect((await scheduleReminders(db, q, { now: nineInChicago, log })).queued).toBe(0);
    expect(q.ids).toHaveLength(1);

    // Other UTC hours queue nothing for Chicago.
    for (const hour of ['16', '03', '21']) {
      expect((await scheduleReminders(db, new MemoryEmailQueue(), { now: new Date(`2027-01-29T${hour}:00:00Z`), log })).queued).toBe(0);
    }
    // 14:00 UTC is 09:00 in New York: the New York user's reminder goes out then.
    expect((await scheduleReminders(db, new MemoryEmailQueue(), { now: new Date('2027-01-29T14:00:00Z'), log })).queued).toBe(1);
  });

  it('matches district-scoped special elections by boundary key, and honors prefs, suppression and status', async () => {
    const inDistrict = await addUser('in@example.com', { sldlKey: 'TX-L-49' });
    await addUser('out@example.com', { sldlKey: 'TX-L-50' });
    const optedOut = await addUser('off@example.com', { sldlKey: 'TX-L-49' });
    await db.insert(userEmailPrefs).values({ userId: optedOut.id, electionReminders: false });
    const suppressed = await addUser('sup@example.com', { sldlKey: 'TX-L-49' });
    await db.insert(emailSuppressions).values({ emailHash: emailHash(suppressed.email), reason: 'unsubscribed' });
    await addUser('pending@example.com', { sldlKey: 'TX-L-49', status: 'pending' });
    await addUser('ok@example.com', { state: 'OK', timezone: 'America/Chicago', sldlKey: 'TX-L-49' });
    await addElection({ kind: 'special', scope: 'districts', boundaryKeys: ['TX-L-49'] }, [{ kind: 'election_day', date: '2027-01-30' }]);
    await addElection({ status: 'draft' }, [{ kind: 'election_day', date: '2027-01-30' }]);

    const q = new MemoryEmailQueue();
    expect((await scheduleReminders(db, q, { now: nineInChicago, log })).queued).toBe(1);
    const rows = await db.select().from(emailMessages);
    expect(rows.map((r) => r.userId)).toEqual([inDistrict.id]);
    expect(rows[0]!.templateData).toMatchObject({ daysBefore: 1 });
  });
});

describe('addressNudge', () => {
  it('emails ZIP-only users once, after a week', async () => {
    const old = await addUser('old@example.com', { createdAt: new Date(Date.now() - 8 * 86_400_000) });
    await addUser('new@example.com');
    await addUser('addr@example.com', { locationPrecision: 'address', createdAt: new Date(Date.now() - 8 * 86_400_000) });
    const q = new MemoryEmailQueue();
    expect((await addressNudge(db, q, { log })).queued).toBe(1);
    expect((await addressNudge(db, q, { log })).queued).toBe(0);
    const [row] = await db.select().from(emailMessages);
    expect(row).toMatchObject({ userId: old.id, dedupeKey: `address-nudge:${old.id}` });
  });
});

describe('applyDeliveryReport', () => {
  it('marks delivered, and a bounce suppresses the address', async () => {
    const u = await addUser('pat@example.com');
    const id = await queueOne(u.id, u.email);
    await sendQueuedEmail(deps, id);
    expect(await applyDeliveryReport(db, { messageId: 'memory-1', status: 'Delivered', recipient: u.email })).toBe('delivered');
    expect(await applyDeliveryReport(db, { messageId: 'memory-1', status: 'Bounced', recipient: u.email })).toBe('bounced');
    const [row] = await db.select().from(emailMessages).where(eq(emailMessages.id, id));
    expect(row!.status).toBe('bounced');
    const [s] = await db.select().from(emailSuppressions);
    expect(s).toMatchObject({ emailHash: emailHash(u.email), reason: 'hard_bounce' });
    // A late "Delivered" can't undo the bounce.
    await applyDeliveryReport(db, { messageId: 'memory-1', status: 'Delivered' });
    expect((await db.select().from(emailMessages).where(eq(emailMessages.id, id)))[0]!.status).toBe('bounced');
    expect(await applyDeliveryReport(db, { messageId: 'nope', status: 'Delivered' })).toBe('unknown_message');
    expect(await applyDeliveryReport(db, { messageId: 'memory-1', status: 'Expanded' })).toBe('ignored');
  });
});

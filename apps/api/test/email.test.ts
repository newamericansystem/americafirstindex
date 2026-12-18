import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq, sql } from 'drizzle-orm';
import { emailMessages, emailSuppressions, userEmailPrefs, users } from '@afi/db';
import { MemoryTransport, signUnsubscribeToken } from '@afi/email';
import { buildApp } from '../src/app.ts';
import { deleteUser } from '../src/services/accounts.ts';
import { emailHash } from '../src/lib/hash.ts';
import { adminJwks, adminTestConfig, adminToken, bearer } from './helpers.ts';

const SECRET = 'u'.repeat(48);
let app: FastifyInstance;
let transport: MemoryTransport;
let userId: string;

beforeAll(async () => {
  transport = new MemoryTransport();
  app = await buildApp({ config: adminTestConfig({ UNSUBSCRIBE_SECRET: SECRET }), logger: false, congressClient: null, openStatesClient: null, adminJwks, emailTransport: transport });
});
afterAll(() => app.close());

beforeEach(async () => {
  await app.db.execute(sql`TRUNCATE users, email_messages, email_suppressions, audit_log CASCADE`);
  transport.clear();
  const [u] = await app.db.insert(users).values({ email: 'pat@example.com', zip: '78701', status: 'active' }).returning();
  userId = u!.id;
});

const token = (scope: Parameters<typeof signUnsubscribeToken>[1]['scope'] = 'election_reminders', id = userId) =>
  encodeURIComponent(signUnsubscribeToken(SECRET, { userId: id, scope }));

async function prefs() {
  const [p] = await app.db.select().from(userEmailPrefs).where(eq(userEmailPrefs.userId, userId));
  return p;
}

describe('one-click unsubscribe', () => {
  it('accepts the RFC 8058 form post from a mail client (no Origin, no CSRF header)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/v1/email/unsubscribe?t=${token()}`,
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      payload: 'List-Unsubscribe=One-Click',
    });
    expect(res.statusCode).toBe(200);
    expect(await prefs()).toMatchObject({ electionReminders: false, actionAlerts: true, newsletter: true });
  });

  it('"all" turns everything off and suppresses the address', async () => {
    await app.inject({ method: 'POST', url: `/v1/email/unsubscribe?t=${token('all')}`, headers: { 'content-type': 'text/plain' }, payload: '' });
    expect(await prefs()).toMatchObject({ electionReminders: false, actionAlerts: false, newsletter: false });
    const [s] = await app.db.select().from(emailSuppressions);
    expect(s).toMatchObject({ emailHash: emailHash('pat@example.com'), reason: 'unsubscribed' });
  });

  it('answers 200 for bad tokens and unknown users, changing nothing', async () => {
    for (const t of ['garbage', token('all', '00000000-0000-0000-0000-000000000000')]) {
      expect((await app.inject({ method: 'POST', url: `/v1/email/unsubscribe?t=${t}` })).statusCode).toBe(200);
    }
    // A missing or over-long token is just another bad token.
    expect((await app.inject({ method: 'POST', url: '/v1/email/unsubscribe' })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/v1/email/unsubscribe?t=${'x'.repeat(600)}` })).statusCode).toBe(200);
    expect(await app.db.select().from(emailSuppressions)).toHaveLength(0);
  });
});

describe('preferences page API', () => {
  it('reads masked preferences and updates them; turning one back on lifts an unsubscribe-all', async () => {
    const got = (await app.inject(`/v1/email/preferences?t=${token()}`)).json();
    expect(got).toEqual({ email: 'p***@example.com', scope: 'election_reminders', electionReminders: true, actionAlerts: true, newsletter: true, unsubscribedAll: false });

    const put = (payload: object) => app.inject({ method: 'PUT', url: `/v1/email/preferences?t=${token()}`, payload });
    expect((await put({ unsubscribeAll: true })).statusCode).toBe(204);
    expect((await app.inject(`/v1/email/preferences?t=${token()}`)).json()).toMatchObject({ unsubscribedAll: true, newsletter: false });

    expect((await put({ newsletter: true })).statusCode).toBe(204);
    expect((await app.inject(`/v1/email/preferences?t=${token()}`)).json()).toMatchObject({ unsubscribedAll: false, newsletter: true, actionAlerts: false });
    expect((await put({ surprise: true })).statusCode).toBe(400);
  });

  it('keeps a bounce suppression when preferences are turned back on', async () => {
    await app.db.insert(emailSuppressions).values({ emailHash: emailHash('pat@example.com'), reason: 'hard_bounce' });
    await app.inject({ method: 'PUT', url: `/v1/email/preferences?t=${token()}`, payload: { electionReminders: true } });
    expect(await app.db.select().from(emailSuppressions)).toHaveLength(1);
  });

  it('404s on a tampered token', async () => {
    const t = signUnsubscribeToken(SECRET, { userId, scope: 'newsletter' });
    expect((await app.inject(`/v1/email/preferences?t=${encodeURIComponent(t.slice(0, -3) + 'AAA')}`)).statusCode).toBe(404);
  });
});

describe('email log and deletion', () => {
  it('logs transactional sends, and deleting a user clears their addresses from the log', async () => {
    await app.mailer.sendSignInLink('pat@example.com', 'tok');
    await app.db.insert(emailMessages).values({ userId, toEmail: 'pat@example.com', category: 'reminder', template: 'addressNudge', templateData: { a: 1 }, dedupeKey: 'x' });
    let rows = await app.db.select().from(emailMessages);
    expect(rows.map((r) => [r.category, r.status, r.toEmail])).toEqual(
      expect.arrayContaining([
        ['transactional', 'sent', 'pat@example.com'],
        ['reminder', 'queued', 'pat@example.com'],
      ]),
    );
    await deleteUser(app.db, userId, { type: 'user', id: userId }, null);
    await app.mailer.sendAccountDeleted('pat@example.com');
    rows = await app.db.select().from(emailMessages);
    expect(rows).toHaveLength(3);
    expect(rows.every((r) => r.toEmail === null && r.templateData === null)).toBe(true);
  });

  it('serves the log, stats and suppressions to Mailers; only Admins remove suppressions, never complaints', async () => {
    await app.mailer.sendSignInLink('pat@example.com', 'tok');
    const mailer = bearer(await adminToken({ roles: ['Mailer'] }));
    const admin = bearer(await adminToken({ roles: ['Admin'] }));
    const editor = bearer(await adminToken({ roles: ['Editor'] }));
    expect((await app.inject({ url: '/v1/admin/email/messages', headers: editor })).statusCode).toBe(403);
    const log = (await app.inject({ url: '/v1/admin/email/messages?category=transactional&email=PAT@example.com', headers: mailer })).json();
    expect(log.items).toHaveLength(1);
    expect(log.items[0]).toMatchObject({ template: 'signInLink', status: 'sent' });
    const stats = (await app.inject({ url: '/v1/admin/email/stats', headers: mailer })).json();
    expect(stats).toMatchObject({ total: 1, byStatus: { sent: 1 }, byCategory: { transactional: { sent: 1 } } });

    await app.db.insert(emailSuppressions).values([
      { emailHash: emailHash('pat@example.com'), reason: 'hard_bounce' },
      { emailHash: emailHash('spam@example.com'), reason: 'complaint' },
    ]);
    const found = (await app.inject({ url: '/v1/admin/email/suppressions?email=Pat@Example.com', headers: mailer })).json();
    expect(found.suppression).toMatchObject({ reason: 'hard_bounce' });
    expect((await app.inject({ method: 'DELETE', url: `/v1/admin/email/suppressions/${found.emailHash}`, headers: mailer })).statusCode).toBe(403);
    expect((await app.inject({ method: 'DELETE', url: `/v1/admin/email/suppressions/${emailHash('spam@example.com')}`, headers: admin })).statusCode).toBe(400);
    expect((await app.inject({ method: 'DELETE', url: `/v1/admin/email/suppressions/${found.emailHash}`, headers: admin })).statusCode).toBe(204);
  });
});

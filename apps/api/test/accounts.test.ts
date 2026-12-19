import { Writable } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq, sql } from 'drizzle-orm';
import { auditLog, authTokens, consents, emailMessages, emailSuppressions, sessions, userEmailPrefs, users } from '@afi/db';
import { cleanupAuth, reresolveUsers } from '@afi/db/accounts-maintenance';
import { MemoryTransport } from '@afi/email';
import { buildApp } from '../src/app.ts';
import { emailHash, sha256Hex } from '../src/lib/hash.ts';
import type { MaintenanceTask } from '../src/services/queue.ts';
import { adminJwks, adminTestConfig, adminToken, bearer, CSRF } from './helpers.ts';
import { ADDRESS, INSIDE_11111, seed, setVersion } from './fixtures/boundaries.ts';

const mail = new MemoryTransport();
const queued: MaintenanceTask[] = [];
const logLines: string[] = [];
/** Every raw token and session id the tests saw, to check none reached the logs. */
const secrets: string[] = [];
let app: FastifyInstance;

/** Census Geocoder stub: every address lands inside zip 11111 (TX-1, precinct TX-V-48001-1). */
const geocodeFetch = (async (input: string | URL | Request) => {
  const url = String(input);
  if (url.startsWith('https://geocoding.geo.census.gov/')) {
    return Response.json({ result: { addressMatches: [{ coordinates: { x: INSIDE_11111.lon, y: INSIDE_11111.lat } }] } });
  }
  throw new Error(`unexpected fetch ${url}`);
}) as typeof fetch;

beforeAll(async () => {
  app = await buildApp({
    config: adminTestConfig({ LOCATION_TOKEN_SECRET: 'k'.repeat(40), ALLOWED_ORIGINS: 'https://*.azurestaticapps.net' }),
    congressClient: null,
    adminJwks,
    emailTransport: mail,
    lookupFetch: geocodeFetch,
    maintenanceQueue: { enqueue: async (task) => void queued.push(task) },
    logStream: new Writable({
      write(chunk, _enc, cb) {
        logLines.push(String(chunk));
        cb();
      },
    }),
  });
  await seed(app);
  await app.db.execute(sql`TRUNCATE users, email_suppressions CASCADE`);
});

afterAll(async () => {
  await app.db.execute(sql`TRUNCATE users, email_suppressions CASCADE`);
  await app.db.execute(sql`DELETE FROM site_settings WHERE key = 'boundaries.version'`);
  await app.close();
});

beforeEach(() => mail.clear());

// Each request gets its own client IP unless a test pins one, so the per-IP sign-up limits don't interfere.
let ipCounter = 0;
const nextIp = () => `10.0.${Math.floor(++ipCounter / 250)}.${ipCounter % 250}`;
let emailCounter = 0;
const newEmail = (tag = 'v') => `${tag}${++emailCounter}@example.com`;

const PREFS = { electionReminders: true, actionAlerts: false, newsletter: false };

type Req = { cookie?: string; ip?: string; headers?: Record<string, string> };

function send(method: 'POST' | 'PATCH' | 'DELETE' | 'GET', url: string, payload?: unknown, { cookie, ip, headers }: Req = {}) {
  return app.inject({
    method,
    url,
    payload: payload as Record<string, unknown> | undefined,
    headers: {
      ...(method === 'GET' ? {} : CSRF),
      'x-forwarded-for': ip ?? nextIp(),
      'user-agent': 'vitest-agent',
      ...(cookie ? { cookie: `afi_sid=${cookie}` } : {}),
      ...headers,
    },
  });
}

const signup = (body: Record<string, unknown>, req?: Req) =>
  send('POST', '/v1/auth/signup', { prefs: PREFS, acceptTerms: true, ...body }, req);

/** The raw token from the newest email to `to`. */
function tokenFor(to: string): string {
  const msg = mail.to(to).at(-1);
  if (!msg) throw new Error(`no email to ${to}`);
  const m = /token=([A-Za-z0-9_-]+)/.exec(msg.text);
  if (!m) throw new Error('no token in email');
  secrets.push(m[1]!);
  return m[1]!;
}

async function verify(token: string) {
  return send('POST', '/v1/auth/verify', { token });
}

function sidFrom(res: Awaited<ReturnType<typeof verify>>) {
  const sid = res.cookies.find((c) => c.name === 'afi_sid')?.value;
  if (sid) secrets.push(sid);
  return sid;
}

/** Signs up and confirms; returns the session cookie value and user id. */
async function activeUser(body: Record<string, unknown> = {}) {
  const email = newEmail('active');
  expect((await signup({ email, zip: '11111', ...body })).statusCode).toBe(202);
  const res = await verify(tokenFor(email));
  expect(res.statusCode).toBe(200);
  return { email, sid: sidFrom(res)!, id: res.json().user.id as string };
}

const userByEmail = async (email: string) => (await app.db.select().from(users).where(eq(users.email, email)))[0];

describe('POST /v1/auth/signup', () => {
  it('creates a pending user with prefs and consents, and sends a confirmation link to the web app', async () => {
    const email = newEmail();
    const res = await signup({ email: email.toUpperCase(), zip: '11111', firstName: 'Pat', source: { src: 'fair-2026', utm_source: 'qr', referrer_host: 'Example.org', kiosk: true } });
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({ status: 'check_email' });

    const user = await userByEmail(email);
    expect(user).toMatchObject({
      email,
      firstName: 'Pat',
      status: 'pending',
      zip: '11111',
      cdKey: 'TX-1',
      sldlKey: 'TX-L-1',
      countyKey: '48001',
      vtdKey: null,
      locationPrecision: 'zip',
      timezone: 'America/Chicago',
      signupSource: { src: 'fair-2026', utm_source: 'qr', kiosk: true, referrer_host: 'example.org' },
    });
    expect(user!.state!.trim()).toBe('TX');
    const [prefs] = await app.db.select().from(userEmailPrefs).where(eq(userEmailPrefs.userId, user!.id));
    expect(prefs).toMatchObject(PREFS);
    const rows = await app.db.select().from(consents).where(eq(consents.userId, user!.id));
    expect(rows.map((c) => [c.kind, c.version, c.granted]).sort()).toEqual([
      ['email_updates', null, true],
      ['privacy', '2026-12-17', true],
      ['terms', '2026-12-17', true],
    ]);
    expect(rows.every((c) => c.ip && c.userAgent === 'vitest-agent')).toBe(true);

    const [msg] = mail.to(email);
    expect(msg!.subject).toMatch(/Confirm your email/);
    expect(msg!.text).toContain('http://localhost:5173/auth/verify?token=');
    const [tokenRow] = await app.db.select().from(authTokens).where(eq(authTokens.userId, user!.id));
    expect(tokenRow!.purpose).toBe('verify_signup');
    expect(tokenRow!.tokenHash).toBe(sha256Hex(tokenFor(email)));
    expect(tokenRow!.expiresAt.getTime() - Date.now()).toBeGreaterThan(23.9 * 3600_000);
  });

  it('sends a sign-in link to an existing active user and changes nothing', async () => {
    const { email } = await activeUser();
    mail.clear();
    const res = await signup({ email, zip: '22222', selectedCdKey: 'TX-2', firstName: 'Mallory' });
    expect(res.statusCode).toBe(202);
    expect(mail.to(email)).toHaveLength(1);
    expect(mail.to(email)[0]!.subject).toMatch(/sign-in link/);
    expect(await userByEmail(email)).toMatchObject({ zip: '11111', cdKey: 'TX-1', firstName: null });
  });

  it('updates a pending user and resends the confirmation, revoking the old link', async () => {
    const email = newEmail();
    await signup({ email, zip: '11111' });
    const first = tokenFor(email);
    const res = await signup({ email, zip: '22222', selectedCdKey: 'TX-2', prefs: { electionReminders: false, actionAlerts: true, newsletter: true } });
    expect(res.statusCode).toBe(202);
    expect(mail.to(email)).toHaveLength(2);
    const user = await userByEmail(email);
    expect(user).toMatchObject({ zip: '22222', cdKey: 'TX-2', locationPrecision: 'user_selected', status: 'pending' });
    const [prefs] = await app.db.select().from(userEmailPrefs).where(eq(userEmailPrefs.userId, user!.id));
    expect(prefs).toMatchObject({ electionReminders: false, actionAlerts: true, newsletter: true });
    expect((await verify(first)).statusCode).toBe(400);
    expect((await verify(tokenFor(email))).statusCode).toBe(200);
  });

  it('answers 202 to the honeypot and does nothing', async () => {
    const email = newEmail();
    const res = await signup({ email, zip: '11111', website: 'http://spam.example' });
    expect(res.statusCode).toBe(202);
    expect(await userByEmail(email)).toBeUndefined();
    expect(mail.sent).toHaveLength(0);
  });

  it('requires a location that resolves a state', async () => {
    expect((await signup({ email: newEmail() })).json().error.code).toBe('location_required');
    expect((await signup({ email: newEmail(), zip: '99999' })).json().error.code).toBe('location_required');
    expect((await signup({ email: newEmail(), zip: '11111', acceptTerms: false })).statusCode).toBe(400);
  });

  it('stores the keys and precision from a valid locationToken without re-entering anything', async () => {
    const lookup = await send('POST', '/v1/lookup', { point: INSIDE_11111 });
    const { locationToken } = lookup.json();
    const email = newEmail();
    expect((await signup({ email, locationToken })).statusCode).toBe(202);
    expect(await userByEmail(email)).toMatchObject({
      zip: '11111',
      cdKey: 'TX-1',
      vtdKey: 'TX-V-48001-1',
      locationPrecision: 'device',
    });
  });

  it('rejects a locationToken from an older boundaries version with a prompt to re-enter the location', async () => {
    const { locationToken } = (await send('POST', '/v1/lookup', { zip: '11111' })).json();
    await setVersion(app, 'v2');
    await new Promise((r) => setTimeout(r, 0));
    try {
      // The lookup service caches the version for 30 s; a fresh app sees the change.
      const fresh = await buildApp({ config: adminTestConfig({ LOCATION_TOKEN_SECRET: 'k'.repeat(40) }), congressClient: null, logger: false, emailTransport: mail });
      try {
        const res = await fresh.inject({
          method: 'POST',
          url: '/v1/auth/signup',
          headers: CSRF,
          payload: { email: newEmail(), locationToken, prefs: PREFS, acceptTerms: true },
        });
        expect(res.statusCode).toBe(400);
        expect(res.json().error.code).toBe('location_expired');
        // With a zip as well, the zip is used instead.
        const email = newEmail();
        const withZip = await fresh.inject({
          method: 'POST',
          url: '/v1/auth/signup',
          headers: CSRF,
          payload: { email, locationToken, zip: '11111', prefs: PREFS, acceptTerms: true },
        });
        expect(withZip.statusCode).toBe(202);
      } finally {
        await fresh.close();
      }
    } finally {
      await setVersion(app, 'v1');
    }
  });

  it('resolves an address once without storing or logging it', async () => {
    const email = newEmail();
    expect((await signup({ email, address: ADDRESS })).statusCode).toBe(202);
    const user = await userByEmail(email);
    expect(user).toMatchObject({ vtdKey: 'TX-V-48001-1', locationPrecision: 'address', zip: '11111' });
    expect(JSON.stringify(user)).not.toContain(ADDRESS.line1);
    expect(logLines.join('')).not.toContain(ADDRESS.line1);
  });
});

describe('POST /v1/auth/sign-in', () => {
  it('sends a sign-in link to active users, a confirmation to pending ones, and nothing to strangers; always 202', async () => {
    const { email } = await activeUser();
    const pending = newEmail();
    await signup({ email: pending, zip: '11111' });
    mail.clear();
    for (const e of [email, pending, newEmail('nobody')]) {
      expect((await send('POST', '/v1/auth/sign-in', { email: e })).statusCode).toBe(202);
    }
    expect(mail.sent.map((m) => [m.to, m.subject.split(' ')[0]])).toEqual([
      [email, 'Your'],
      [pending, 'Confirm'],
    ]);
    const [row] = await app.db
      .select()
      .from(authTokens)
      .where(eq(authTokens.tokenHash, sha256Hex(tokenFor(email))));
    expect(row!.purpose).toBe('sign_in');
    expect(row!.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(15 * 60_000);
  });
});

describe('POST /v1/auth/verify', () => {
  it('activates the account, records consent, and sets a secure session cookie', async () => {
    const email = newEmail();
    await signup({ email, zip: '11111' });
    const res = await verify(tokenFor(email));
    expect(res.statusCode).toBe(200);
    expect(res.json().user).toMatchObject({ email, zip: '11111', state: 'TX', districts: { cd: { key: 'TX-1' } } });
    const cookie = res.cookies.find((c) => c.name === 'afi_sid')!;
    expect(cookie).toMatchObject({ httpOnly: true, sameSite: 'Lax', path: '/', maxAge: 2592000 });
    expect(cookie.domain).toBeUndefined();
    const user = await userByEmail(email);
    expect(user).toMatchObject({ status: 'active' });
    expect(user!.emailVerifiedAt).toBeInstanceOf(Date);
    expect(user!.lastLoginAt).toBeInstanceOf(Date);
    const kinds = (await app.db.select().from(consents).where(eq(consents.userId, user!.id))).map((c) => c.kind);
    expect(kinds).toContain('email_confirmed');
    // Only the hash of the session id is stored.
    const [s] = await app.db.select().from(sessions).where(eq(sessions.userId, user!.id));
    expect(s!.idHash).toBe(sha256Hex(cookie.value));
  });

  it('refuses reused, expired, and unknown tokens', async () => {
    const email = newEmail();
    await signup({ email, zip: '11111' });
    const token = tokenFor(email);
    expect((await verify(token)).statusCode).toBe(200);
    const reused = await verify(token);
    expect(reused.statusCode).toBe(400);
    expect(reused.json().error.code).toBe('invalid_or_expired_token');

    await send('POST', '/v1/auth/sign-in', { email });
    const signIn = tokenFor(email);
    await app.db.update(authTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(authTokens.tokenHash, sha256Hex(signIn)));
    expect((await verify(signIn)).statusCode).toBe(400);
    expect((await verify('A'.repeat(43))).statusCode).toBe(400);
  });

  it('clears unsubscribe and deletion suppressions but never a hard bounce', async () => {
    const soft = newEmail();
    await app.db.insert(emailSuppressions).values({ emailHash: emailHash(soft), reason: 'deleted' });
    await signup({ email: soft, zip: '11111' });
    expect((await verify(tokenFor(soft))).statusCode).toBe(200);
    expect(await app.db.select().from(emailSuppressions).where(eq(emailSuppressions.emailHash, emailHash(soft)))).toHaveLength(0);

    const bounced = newEmail();
    await app.db.insert(emailSuppressions).values({ emailHash: emailHash(bounced), reason: 'hard_bounce' });
    await signup({ email: bounced, zip: '11111' });
    expect(mail.to(bounced)).toHaveLength(0); // never emailed
    expect(await app.db.select().from(emailSuppressions).where(eq(emailSuppressions.emailHash, emailHash(bounced)))).toHaveLength(1);
  });
});

describe('sessions', () => {
  it('GET /v1/me needs a live session', async () => {
    expect((await send('GET', '/v1/me')).statusCode).toBe(401);
    expect((await send('GET', '/v1/me', undefined, { cookie: 'not-a-session' })).statusCode).toBe(401);
    const { sid, email } = await activeUser({ zip: '11111' });
    const res = await send('GET', '/v1/me', undefined, { cookie: sid });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.json()).toMatchObject({
      email,
      zip: '11111',
      state: 'TX',
      districts: {
        cd: { key: 'TX-1', name: "Texas's 1st Congressional District" },
        sldu: { key: 'TX-U-1', name: 'State Senate District 1' },
        county: { key: '48001', name: 'Anderson County' },
        vtd: null,
      },
      locationPrecision: 'zip',
      needsReconfirm: false,
      prefs: PREFS,
    });
  });

  it('slides the expiry at most once a day and refuses expired sessions', async () => {
    const { sid } = await activeUser();
    const idHash = sha256Hex(sid);
    const fresh = await send('GET', '/v1/me', undefined, { cookie: sid });
    expect(fresh.cookies.find((c) => c.name === 'afi_sid')).toBeUndefined();

    const old = new Date(Date.now() - 2 * 24 * 3600_000);
    await app.db.update(sessions).set({ lastSeenAt: old, expiresAt: new Date(Date.now() + 3600_000) }).where(eq(sessions.idHash, idHash));
    const slid = await send('GET', '/v1/me', undefined, { cookie: sid });
    expect(slid.statusCode).toBe(200);
    expect(slid.cookies.find((c) => c.name === 'afi_sid')).toMatchObject({ value: sid, maxAge: 2592000 });
    const [s] = await app.db.select().from(sessions).where(eq(sessions.idHash, idHash));
    expect(s!.expiresAt.getTime() - Date.now()).toBeGreaterThan(29 * 24 * 3600_000);
    expect(s!.lastSeenAt.getTime()).toBeGreaterThan(old.getTime());

    await app.db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.idHash, idHash));
    expect((await send('GET', '/v1/me', undefined, { cookie: sid })).statusCode).toBe(401);
  });

  it('signs out by deleting the session and clearing the cookie', async () => {
    const { sid } = await activeUser();
    const res = await send('POST', '/v1/auth/sign-out', undefined, { cookie: sid });
    expect(res.statusCode).toBe(204);
    expect(res.cookies.find((c) => c.name === 'afi_sid')?.value).toBe('');
    expect(await app.db.select().from(sessions).where(eq(sessions.idHash, sha256Hex(sid)))).toHaveLength(0);
    expect((await send('GET', '/v1/me', undefined, { cookie: sid })).statusCode).toBe(401);
  });
});

describe('CSRF', () => {
  const body = () => ({ email: newEmail(), zip: '11111', prefs: PREFS, acceptTerms: true });

  it('requires the x-afi-csrf header and an allowed Origin on unsafe public requests', async () => {
    const noHeader = await app.inject({ method: 'POST', url: '/v1/auth/signup', payload: body(), headers: { origin: 'http://localhost:5173' } });
    expect(noHeader.statusCode).toBe(403);
    const noOrigin = await app.inject({ method: 'POST', url: '/v1/auth/signup', payload: body(), headers: { 'x-afi-csrf': '1' } });
    expect(noOrigin.statusCode).toBe(403);
    const evil = await app.inject({ method: 'POST', url: '/v1/auth/signup', payload: body(), headers: { 'x-afi-csrf': '1', origin: 'https://evil.example' } });
    expect(evil.statusCode).toBe(403);
    const preview = await app.inject({
      method: 'POST',
      url: '/v1/auth/signup',
      payload: body(),
      headers: { 'x-afi-csrf': '1', origin: 'https://pr-12.azurestaticapps.net', 'x-forwarded-for': nextIp() },
    });
    expect(preview.statusCode).toBe(202);
  });

  it('protects every unsafe /v1 route, including signed-in ones, but not GETs or the admin API', async () => {
    const { sid } = await activeUser();
    const patch = await app.inject({ method: 'PATCH', url: '/v1/me', payload: { firstName: 'X' }, headers: { cookie: `afi_sid=${sid}` } });
    expect(patch.statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/v1/me', headers: { cookie: `afi_sid=${sid}` } })).statusCode).toBe(200);
    const admin = await app.inject({ method: 'POST', url: '/v1/admin/maintenance/reresolve-users', headers: bearer(await adminToken({ roles: ['Admin'] })) });
    expect(admin.statusCode).toBe(202);
  });
});

describe('rate limits', () => {
  it('limits sign-up and sign-in to 5 a minute per IP', async () => {
    const ip = nextIp();
    for (let i = 0; i < 5; i++) {
      expect((await send('POST', '/v1/auth/sign-in', { email: newEmail('rl') }, { ip })).statusCode).toBe(202);
    }
    const limited = await signup({ email: newEmail('rl'), zip: '11111' }, { ip });
    expect(limited.statusCode).toBe(429);
    expect(limited.json().error.code).toBe('rate_limited');
  });

  it('limits each email address to 5 an hour across IPs', async () => {
    const email = newEmail('rl');
    for (let i = 0; i < 5; i++) expect((await send('POST', '/v1/auth/sign-in', { email: email.toUpperCase() })).statusCode).toBe(202);
    expect((await send('POST', '/v1/auth/sign-in', { email })).statusCode).toBe(429);
  });
});

describe('PATCH /v1/me', () => {
  it('re-resolves the location, clears needsReconfirm, and updates prefs and name', async () => {
    const { sid, email } = await activeUser();
    await app.db.update(users).set({ needsReconfirm: true }).where(eq(users.email, email));
    const res = await send('PATCH', '/v1/me', { zip: '22222', selectedCdKey: 'TX-2', firstName: 'Sam', prefs: { newsletter: true } }, { cookie: sid });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      firstName: 'Sam',
      zip: '22222',
      districts: { cd: { key: 'TX-2' }, sldl: null },
      locationPrecision: 'user_selected',
      needsReconfirm: false,
      prefs: { ...PREFS, newsletter: true },
    });

    const byAddress = await send('PATCH', '/v1/me', { address: ADDRESS }, { cookie: sid });
    expect(byAddress.json()).toMatchObject({ locationPrecision: 'address', districts: { vtd: { key: 'TX-V-48001-1', name: 'Precinct 1' } } });

    const { locationToken } = (await send('POST', '/v1/lookup', { zip: '11111' })).json();
    const byToken = await send('PATCH', '/v1/me', { locationToken }, { cookie: sid });
    expect(byToken.json()).toMatchObject({ locationPrecision: 'zip', districts: { cd: { key: 'TX-1' }, vtd: null } });

    expect((await send('PATCH', '/v1/me', { email: 'x@y.z' }, { cookie: sid })).statusCode).toBe(400);
    expect((await send('PATCH', '/v1/me', { firstName: 'X' })).statusCode).toBe(401);
  });
});

describe('POST /v1/me/email', () => {
  it('sends a link to the new address and a notice to the old one; the link switches the address', async () => {
    const { sid, email, id } = await activeUser();
    const next = newEmail('new');
    const res = await send('POST', '/v1/me/email', { newEmail: next }, { cookie: sid });
    expect(res.statusCode).toBe(202);
    expect(mail.to(next)[0]!.subject).toMatch(/Confirm your new email/);
    const notice = mail.to(email).at(-1)!;
    expect(notice.subject).toMatch(/Email change requested/);
    expect(notice.text).not.toContain(next);
    expect(notice.text).toContain(`n***@example.com`);

    const done = await verify(tokenFor(next));
    expect(done.statusCode).toBe(200);
    expect(done.json().user).toMatchObject({ id, email: next });
  });

  it('deleting the account afterwards clears the log rows sent to the old address too', async () => {
    const { sid, email } = await activeUser();
    const next = newEmail('moved');
    await send('POST', '/v1/me/email', { newEmail: next }, { cookie: sid });
    expect((await verify(tokenFor(next))).statusCode).toBe(200);
    const [after] = await app.db.select().from(users).where(eq(users.email, next));
    expect((await app.db.select().from(emailMessages).where(eq(emailMessages.toEmail, email))).length).toBeGreaterThan(0);
    const del = await send('DELETE', '/v1/me', { confirm: 'DELETE' }, { cookie: sid });
    expect(del.statusCode).toBe(204);
    expect(after).toBeDefined();
    expect(await app.db.select().from(emailMessages).where(eq(emailMessages.toEmail, email))).toHaveLength(0);
    expect(await app.db.select().from(emailMessages).where(eq(emailMessages.toEmail, next))).toHaveLength(0);
  });

  it('answers 409 when the new address belongs to another account', async () => {
    const a = await activeUser();
    const b = await activeUser();
    await send('POST', '/v1/me/email', { newEmail: b.email }, { cookie: a.sid });
    const res = await verify(tokenFor(b.email));
    expect(res.statusCode).toBe(409);
    expect(await userByEmail(a.email)).toBeDefined();
  });
});

describe('GET /v1/me/export', () => {
  it('downloads the profile, prefs, consents, and session metadata, never session ids', async () => {
    const { sid, email } = await activeUser({ firstName: 'Ex' });
    const res = await send('GET', '/v1/me/export', undefined, { cookie: sid });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="america-first-index-data-\d{4}-\d{2}-\d{2}\.json"$/);
    const data = res.json();
    expect(data.profile).toMatchObject({ email, firstName: 'Ex', zip: '11111', state: 'TX', status: 'active' });
    expect(data.emailPreferences).toMatchObject(PREFS);
    expect(data.consents.map((c: { kind: string }) => c.kind).sort()).toEqual(['email_confirmed', 'email_updates', 'privacy', 'terms']);
    expect(data.sessions).toHaveLength(1);
    expect(data.sessions[0]).toEqual({ createdAt: expect.any(String), lastSeenAt: expect.any(String), expiresAt: expect.any(String), userAgent: 'vitest-agent' });
    expect(res.body).not.toContain(sha256Hex(sid));
    expect(res.body).not.toContain(sid);
  });
});

describe('DELETE /v1/me', () => {
  it('requires typing DELETE', async () => {
    const { sid } = await activeUser();
    expect((await send('DELETE', '/v1/me', { confirm: 'delete' }, { cookie: sid })).statusCode).toBe(400);
  });

  it('hard-deletes the user and everything that cascades, suppresses the address, audits by id, and says goodbye', async () => {
    const { sid, email, id } = await activeUser();
    await send('POST', '/v1/auth/sign-in', { email }); // an outstanding token
    mail.clear();
    const res = await send('DELETE', '/v1/me', { confirm: 'DELETE' }, { cookie: sid });
    expect(res.statusCode).toBe(204);
    expect(res.cookies.find((c) => c.name === 'afi_sid')?.value).toBe('');

    expect(await userByEmail(email)).toBeUndefined();
    for (const [table, col] of [
      [userEmailPrefs, userEmailPrefs.userId],
      [consents, consents.userId],
      [authTokens, authTokens.userId],
      [sessions, sessions.userId],
    ] as const) {
      expect(await app.db.select().from(table).where(eq(col, id))).toHaveLength(0);
    }
    const [sup] = await app.db.select().from(emailSuppressions).where(eq(emailSuppressions.emailHash, emailHash(email)));
    expect(sup!.reason).toBe('deleted');
    const [entry] = await app.db.select().from(auditLog).where(eq(auditLog.entityId, id));
    expect(entry).toMatchObject({ actorType: 'user', actorId: id, actorEmail: null, action: 'user.delete', entity: 'user' });
    expect(JSON.stringify(entry)).not.toContain(email);
    expect(mail.to(email).map((m) => m.subject)).toEqual(['Your America First Index account was deleted']);

    // Signing up again is a fresh double opt-in that lifts the suppression.
    await signup({ email, zip: '11111' });
    expect((await verify(tokenFor(email))).statusCode).toBe(200);
    expect(await app.db.select().from(emailSuppressions).where(eq(emailSuppressions.emailHash, emailHash(email)))).toHaveLength(0);
  });
});

describe('admin', () => {
  const adminHeaders = async (roles = ['Admin']) => bearer(await adminToken({ roles }));

  it('lists and searches users with counts, Admin only', async () => {
    const { email } = await activeUser({ source: { src: 'rally' } });
    expect((await app.inject({ method: 'GET', url: '/v1/admin/users', headers: await adminHeaders(['Editor']) })).statusCode).toBe(403);
    const res = await app.inject({ method: 'GET', url: `/v1/admin/users?email=${encodeURIComponent(email.slice(0, 8))}`, headers: await adminHeaders() });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.items.map((u: { email: string }) => u.email)).toContain(email);
    expect(body.counts.total).toBeGreaterThan(0);
    expect(body.counts.active + body.counts.pending).toBe(body.counts.total);
    expect(body.counts.byState).toContainEqual({ state: 'TX', n: expect.any(Number) });
    expect(body.counts.bySrc).toContainEqual({ src: 'rally', n: 1 });

    const filtered = await app.inject({ method: 'GET', url: '/v1/admin/users?status=pending&state=WY', headers: await adminHeaders() });
    expect(filtered.json().items).toEqual([]);
  });

  it('deletes a user with the same logic as self-deletion, audited with the admin as actor', async () => {
    const { email, id } = await activeUser();
    mail.clear();
    const res = await app.inject({ method: 'DELETE', url: `/v1/admin/users/${id}`, headers: await adminHeaders() });
    expect(res.statusCode).toBe(204);
    expect(await userByEmail(email)).toBeUndefined();
    const [entry] = await app.db.select().from(auditLog).where(eq(auditLog.entityId, id));
    expect(entry).toMatchObject({ actorType: 'admin', action: 'user.delete' });
    expect(mail.to(email)).toHaveLength(1);
    expect((await app.inject({ method: 'DELETE', url: `/v1/admin/users/${id}`, headers: await adminHeaders() })).statusCode).toBe(404);
  });

  it('queues district re-resolution', async () => {
    queued.length = 0;
    const res = await app.inject({ method: 'POST', url: '/v1/admin/maintenance/reresolve-users', headers: await adminHeaders() });
    expect(res.statusCode).toBe(202);
    expect(queued).toEqual(['reresolveUsers']);
  });
});

describe('jobs', () => {
  it('cleanupAuth removes stale tokens, expired sessions, and week-old pending sign-ups', async () => {
    const { id, sid } = await activeUser();
    const stalePending = newEmail();
    await signup({ email: stalePending, zip: '11111' });
    const recentPending = newEmail();
    await signup({ email: recentPending, zip: '11111' });
    await app.db.update(users).set({ createdAt: new Date(Date.now() - 8 * 24 * 3600_000) }).where(eq(users.email, stalePending));
    await app.db.update(sessions).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(sessions.idHash, sha256Hex(sid)));
    await app.db.update(authTokens).set({ expiresAt: new Date(Date.now() - 2 * 24 * 3600_000) }).where(eq(authTokens.userId, id));

    const result = await cleanupAuth(app.db);
    expect(result.pendingUsers).toBeGreaterThanOrEqual(1);
    expect(await userByEmail(stalePending)).toBeUndefined();
    expect(await userByEmail(recentPending)).toBeDefined();
    expect(await app.db.select().from(sessions).where(eq(sessions.idHash, sha256Hex(sid)))).toHaveLength(0);
    expect(await app.db.select().from(authTokens).where(eq(authTokens.userId, id))).toHaveLength(0);
  });

  it('reresolveUsers recomputes zip users and flags precise users whose districts disappeared', async () => {
    const zipUser = await activeUser({ zip: '11111' });
    const precise = await activeUser({ address: ADDRESS });
    const intact = await activeUser({ address: ADDRESS });
    // Pretend a reload renamed TX-L-1's key for the precise user, and the zip user's record is outdated.
    await app.db.update(users).set({ cdKey: 'TX-9', sldlKey: null }).where(eq(users.id, zipUser.id));
    await app.db.update(users).set({ sldlKey: 'TX-L-99' }).where(eq(users.id, precise.id));

    const stats = await reresolveUsers(app.db, { batchSize: 2 });
    expect(stats.checked).toBeGreaterThanOrEqual(3);
    expect(await userByEmail(zipUser.email)).toMatchObject({ cdKey: 'TX-1', sldlKey: 'TX-L-1', needsReconfirm: false });
    expect(await userByEmail(precise.email)).toMatchObject({
      cdKey: 'TX-1',
      sldlKey: 'TX-L-1',
      vtdKey: null,
      locationPrecision: 'zip',
      needsReconfirm: true,
    });
    expect(await userByEmail(intact.email)).toMatchObject({ vtdKey: 'TX-V-48001-1', locationPrecision: 'address', needsReconfirm: false });

    const me = await send('GET', '/v1/me', undefined, { cookie: precise.sid });
    expect(me.json().needsReconfirm).toBe(true);
  });
});

describe('logging', () => {
  it('never logs raw tokens, session ids, or addresses', () => {
    const logs = logLines.join('');
    expect(logs.length).toBeGreaterThan(0);
    expect(secrets.length).toBeGreaterThan(10);
    for (const secret of secrets) expect(logs).not.toContain(secret);
    expect(logs).not.toContain(ADDRESS.line1);
    expect(logs).not.toMatch(/afi_sid=/);
  });
});

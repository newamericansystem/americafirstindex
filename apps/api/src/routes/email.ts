import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { emailSuppressions, userEmailPrefs, users } from '@afi/db';
import { usableSecret, verifyUnsubscribeToken, type UnsubscribeClaims } from '@afi/email';
import { EmailPrefsUpdate } from '@afi/shared/schemas';
import { audit, type DbOrTx } from '../lib/audit.ts';
import { emailHash, maskEmail } from '../lib/hash.ts';
import { HttpError, notFound } from '../lib/http-errors.ts';

const TokenQuery = z.object({ t: z.string().max(512) });
const PREF_COLUMNS = { election_reminders: 'electionReminders', action_alerts: 'actionAlerts', newsletter: 'newsletter' } as const;

type Prefs = { electionReminders: boolean; actionAlerts: boolean; newsletter: boolean };

async function upsertPrefs(tx: DbOrTx, userId: string, values: Partial<Prefs>) {
  await tx
    .insert(userEmailPrefs)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: userEmailPrefs.userId, set: { ...values, updatedAt: sql`now()` } });
}

/** Turns everything off and suppresses the address as `unsubscribed` (a bounce or complaint is kept as is). */
async function unsubscribeAll(tx: DbOrTx, userId: string, email: string) {
  await upsertPrefs(tx, userId, { electionReminders: false, actionAlerts: false, newsletter: false });
  await tx.insert(emailSuppressions).values({ emailHash: emailHash(email), reason: 'unsubscribed' }).onConflictDoNothing();
}

/**
 * Email links (step 10), authorized by the signed token in `?t=` rather than a session; exempt from the CSRF header
 * rule because mail clients call the one-click endpoint (see `isTokenAuthed`). Unknown users get the same answers
 * as known ones where that matters, so the endpoints can't be used to probe for accounts.
 */
const emailRoutes: FastifyPluginAsync = async (app) => {
  const secret = usableSecret(app.config.UNSUBSCRIBE_SECRET);
  if (!secret) app.log.warn('UNSUBSCRIBE_SECRET is not set; /v1/email routes answer 503');

  // RFC 8058 bodies are form-encoded ("List-Unsubscribe=One-Click", sometimes multipart); the content is ignored.
  app.addContentTypeParser(['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain'], { parseAs: 'string', bodyLimit: 4096 }, (_req, body, done) =>
    done(null, body),
  );

  const claims = (req: FastifyRequest): UnsubscribeClaims | null => {
    if (!secret) throw new HttpError(503, 'email_disabled', 'Email preferences are not available right now');
    return verifyUnsubscribeToken(secret, TokenQuery.parse(req.query).t);
  };

  const rate = { config: { rateLimit: { max: 30, timeWindow: '1 minute' } } };

  /**
   * One-click unsubscribe. Always 200, even for an unknown user or a missing, malformed or forged token, as RFC 8058
   * senders expect. The one exception is a missing secret (503): that is our misconfiguration, and a mail client's
   * retry can still succeed once it is fixed, whereas a 200 would tell the reader they were unsubscribed.
   */
  app.post('/v1/email/unsubscribe', rate, async (req, reply) => {
    reply.header('cache-control', 'no-store');
    if (!secret) throw new HttpError(503, 'email_disabled', 'Email preferences are not available right now');
    const q = TokenQuery.safeParse(req.query);
    const c = q.success ? verifyUnsubscribeToken(secret, q.data.t) : null;
    if (!c) return { ok: true };
    await app.db.transaction(async (tx) => {
      const [user] = await tx.select({ email: users.email }).from(users).where(eq(users.id, c.userId)).limit(1);
      if (!user) return;
      if (c.scope === 'all') await unsubscribeAll(tx, c.userId, user.email);
      else await upsertPrefs(tx, c.userId, { [PREF_COLUMNS[c.scope]]: false });
      await audit(tx, { actor: { type: 'user', id: c.userId }, action: 'email.unsubscribe', entity: 'user', entityId: c.userId, diff: { scope: c.scope }, ip: req.ip });
    });
    return { ok: true };
  });

  /** The preferences behind a token, with the address masked. */
  app.get('/v1/email/preferences', rate, async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const c = claims(req);
    if (!c) throw notFound('This link is not valid. Sign in to manage your email preferences.');
    const [row] = await app.db
      .select({ email: users.email, prefs: userEmailPrefs })
      .from(users)
      .leftJoin(userEmailPrefs, eq(userEmailPrefs.userId, users.id))
      .where(eq(users.id, c.userId))
      .limit(1);
    if (!row) throw notFound('This link is not valid. Sign in to manage your email preferences.');
    const [suppressed] = await app.db
      .select({ reason: emailSuppressions.reason })
      .from(emailSuppressions)
      .where(eq(emailSuppressions.emailHash, emailHash(row.email)))
      .limit(1);
    return {
      email: maskEmail(row.email),
      scope: c.scope,
      electionReminders: row.prefs?.electionReminders ?? true,
      actionAlerts: row.prefs?.actionAlerts ?? true,
      newsletter: row.prefs?.newsletter ?? true,
      unsubscribedAll: !!suppressed,
    };
  });

  /** Updates preferences; `unsubscribeAll: true` turns everything off and suppresses the address. */
  app.put('/v1/email/preferences', rate, async (req, reply) => {
    reply.header('cache-control', 'no-store');
    const c = claims(req);
    if (!c) throw notFound('This link is not valid. Sign in to manage your email preferences.');
    const body = EmailPrefsUpdate.parse(req.body);
    await app.db.transaction(async (tx) => {
      const [user] = await tx.select({ email: users.email }).from(users).where(eq(users.id, c.userId)).for('update').limit(1);
      if (!user) throw notFound('This link is not valid. Sign in to manage your email preferences.');
      if (body.unsubscribeAll) {
        await unsubscribeAll(tx, c.userId, user.email);
      } else {
        const { unsubscribeAll: _all, ...prefs } = body;
        if (Object.keys(prefs).length) await upsertPrefs(tx, c.userId, prefs);
        // Turning anything back on lifts an earlier "unsubscribe from all" (never a bounce or complaint).
        if (Object.values(prefs).some(Boolean)) {
          await tx.delete(emailSuppressions).where(sql`${emailSuppressions.emailHash} = ${emailHash(user.email)} AND ${emailSuppressions.reason} = 'unsubscribed'`);
        }
      }
      await audit(tx, { actor: { type: 'user', id: c.userId }, action: 'email.preferences', entity: 'user', entityId: c.userId, diff: body, ip: req.ip });
    });
    reply.code(204);
  });
};

export default emailRoutes;

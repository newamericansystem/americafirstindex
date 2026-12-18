import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { consents, userEmailPrefs, users } from '@afi/db';
import { SignInBody, SignupBody, VerifyBody } from '@afi/shared/schemas';
import type { SignupBodyValue } from '@afi/shared/schemas';
import { isUniqueViolation } from '../lib/db-errors.ts';
import { emailHash } from '../lib/hash.ts';
import { conflict, HttpError } from '../lib/http-errors.ts';
import { clearSessionCookie, setSessionCookie } from '../plugins/user-auth.ts';
import {
  clearSoftSuppressions,
  consumeToken,
  createSession,
  deleteSession,
  issueToken,
  locationColumns,
  policyVersions,
  resolveLocation,
  revokeUnusedTokens,
  serializeMe,
} from '../services/accounts.ts';

const CHECK_EMAIL = { status: 'check_email' } as const;

const invalidToken = () =>
  new HttpError(400, 'invalid_or_expired_token', 'This link has expired or was already used. Request a new one.');

const auth: FastifyPluginAsync = async (app) => {
  // Shared by sign-up and sign-in: 5/min and 20/hour per IP, plus 5/hour per email address.
  // createRateLimit (see routes/lookup.ts): the per-email key needs the parsed body, so these run in preHandler.
  const ipLimits = [
    app.createRateLimit({ max: 5, timeWindow: '1 minute', keyGenerator: (req) => `auth-min:${req.ip}` }),
    app.createRateLimit({ max: 20, timeWindow: '1 hour', keyGenerator: (req) => `auth-hour:${req.ip}` }),
  ];
  const emailLimit = app.createRateLimit({
    max: 5,
    timeWindow: '1 hour',
    keyGenerator: (req) => {
      const email = (req.body as { email?: unknown } | undefined)?.email;
      return `auth-email:${typeof email === 'string' ? emailHash(email) : req.ip}`;
    },
  });

  async function limitAuth(req: FastifyRequest, reply: FastifyReply) {
    for (const limit of [...ipLimits, emailLimit]) {
      const result = await limit(req);
      if (!result.isAllowed && result.isExceeded) {
        reply.header('retry-after', result.ttlInSeconds);
        throw new HttpError(429, 'rate_limited', `Too many requests; retry in ${result.ttlInSeconds} seconds`);
      }
    }
  }

  const noStore = async (_req: FastifyRequest, reply: FastifyReply) => {
    reply.header('cache-control', 'no-store');
  };

  async function signupNew(body: SignupBodyValue, loc: Awaited<ReturnType<typeof resolveLocation>>, req: FastifyRequest) {
    const versions = await policyVersions(app.db);
    const consentMeta = { ip: req.ip, userAgent: req.headers['user-agent']?.slice(0, 500) ?? null };
    const source = body.source && Object.keys(body.source).length ? body.source : null;
    let token: string;
    let userId: string;
    try {
      ({ token, userId } = await app.db.transaction(async (tx) => {
        const [user] = await tx
          .insert(users)
          .values({ email: body.email, firstName: body.firstName ?? null, signupSource: source, ...locationColumns(loc) })
          .returning({ id: users.id });
        await tx.insert(userEmailPrefs).values({ userId: user!.id, ...body.prefs });
        const emailUpdates = body.prefs.electionReminders || body.prefs.actionAlerts || body.prefs.newsletter;
        await tx.insert(consents).values([
          { userId: user!.id, kind: 'terms', version: versions.terms, granted: true, ...consentMeta },
          { userId: user!.id, kind: 'privacy', version: versions.privacy, granted: true, ...consentMeta },
          { userId: user!.id, kind: 'email_updates', version: null, granted: emailUpdates, ...consentMeta },
        ]);
        return { token: await issueToken(tx, user!.id, 'verify_signup'), userId: user!.id };
      }));
    } catch (err) {
      // Two sign-ups for one address at once: the other request created it and sent the email.
      if (isUniqueViolation(err)) return;
      throw err;
    }
    await app.mailer.sendVerifySignup(body.email, token, body.firstName, userId);
  }

  app.post('/v1/auth/signup', { preHandler: [noStore, limitAuth] }, async (req, reply) => {
    const raw = req.body as { website?: unknown } | undefined;
    // Honeypot: answer exactly as for a real sign-up and do nothing.
    if (raw && typeof raw.website === 'string' && raw.website.trim() !== '') return reply.code(202).send(CHECK_EMAIL);

    const body = SignupBody.parse(req.body);
    const loc = await resolveLocation(app.lookup, body);
    const [existing] = await app.db.select().from(users).where(eq(users.email, body.email)).limit(1);

    if (!existing) {
      await signupNew(body, loc, req);
    } else if (existing.status === 'active') {
      // Never change an active account from an unauthenticated form; just help them sign in.
      await app.mailer.sendSignInLink(existing.email, await issueToken(app.db, existing.id, 'sign_in'), existing.firstName, existing.id);
    } else {
      const token = await app.db.transaction(async (tx) => {
        await tx
          .update(users)
          .set({ ...locationColumns(loc), firstName: body.firstName ?? existing.firstName, updatedAt: new Date() })
          .where(eq(users.id, existing.id));
        await tx
          .insert(userEmailPrefs)
          .values({ userId: existing.id, ...body.prefs })
          .onConflictDoUpdate({ target: userEmailPrefs.userId, set: { ...body.prefs, updatedAt: new Date() } });
        await revokeUnusedTokens(tx, existing.id, 'verify_signup');
        return issueToken(tx, existing.id, 'verify_signup');
      });
      await app.mailer.sendVerifySignup(existing.email, token, body.firstName ?? existing.firstName, existing.id);
    }
    return reply.code(202).send(CHECK_EMAIL);
  });

  app.post('/v1/auth/sign-in', { preHandler: [noStore, limitAuth] }, async (req, reply) => {
    const { email } = SignInBody.parse(req.body);
    const [user] = await app.db.select().from(users).where(eq(users.email, email)).limit(1);
    if (user?.status === 'active') {
      await app.mailer.sendSignInLink(user.email, await issueToken(app.db, user.id, 'sign_in'), user.firstName, user.id);
    } else if (user) {
      await revokeUnusedTokens(app.db, user.id, 'verify_signup');
      await app.mailer.sendVerifySignup(user.email, await issueToken(app.db, user.id, 'verify_signup'), user.firstName, user.id);
    }
    return reply.code(202).send(CHECK_EMAIL);
  });

  app.post('/v1/auth/verify', { preHandler: noStore, config: { rateLimit: { max: 30, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { token } = VerifyBody.parse(req.body);
    const userId = await app.db.transaction(async (tx) => {
      const row = await consumeToken(tx, token);
      if (!row) throw invalidToken();
      const now = new Date();
      const [user] = await tx.select().from(users).where(eq(users.id, row.userId)).for('update');
      if (!user) throw invalidToken();

      if (row.purpose === 'verify_signup') {
        if (user.status !== 'active') {
          await tx.update(users).set({ status: 'active', emailVerifiedAt: now, updatedAt: now }).where(eq(users.id, user.id));
          await tx.insert(consents).values({
            userId: user.id,
            kind: 'email_confirmed',
            version: null,
            granted: true,
            ip: req.ip,
            userAgent: req.headers['user-agent']?.slice(0, 500) ?? null,
          });
        }
        await clearSoftSuppressions(tx, user.email);
      } else if (row.purpose === 'change_email') {
        if (!row.newEmail) throw invalidToken();
        try {
          await tx.update(users).set({ email: row.newEmail, emailVerifiedAt: now, updatedAt: now }).where(eq(users.id, user.id));
        } catch (err) {
          if (isUniqueViolation(err)) throw conflict('That email address is already used by another account.');
          throw err;
        }
      }
      await tx.update(users).set({ lastLoginAt: now }).where(eq(users.id, user.id));
      return user.id;
    });

    const sid = await createSession(app.db, userId, req.headers['user-agent']);
    setSessionCookie(reply, app.config, sid);
    const [user] = await app.db.select().from(users).where(eq(users.id, userId));
    return { user: await serializeMe(app.db, user!) };
  });

  app.post('/v1/auth/sign-out', { preHandler: noStore }, async (req, reply) => {
    if (req.sessionId) await deleteSession(app.db, req.sessionId);
    clearSessionCookie(reply, app.config);
    return reply.code(204).send();
  });
};

export default auth;

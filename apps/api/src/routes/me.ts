import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { eq } from 'drizzle-orm';
import { userEmailPrefs, users } from '@afi/db';
import { DeleteMeBody, EmailChangeBody, MePatchBody } from '@afi/shared/schemas';
import { maskEmail } from '../lib/hash.ts';
import { badRequest, HttpError } from '../lib/http-errors.ts';
import { clearSessionCookie } from '../plugins/user-auth.ts';
import {
  deleteUser,
  exportUser,
  getPrefs,
  hasLocationInput,
  issueToken,
  locationColumns,
  resolveLocation,
  revokeUnusedTokens,
  serializeMe,
} from '../services/accounts.ts';

const signedIn = { config: { requireUser: true } } as const;

const me: FastifyPluginAsync = async (app) => {
  app.addHook('onRequest', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
  });

  app.get('/v1/me', signedIn, async (req) => serializeMe(app.db, req.user!));

  app.patch('/v1/me', signedIn, async (req) => {
    const body = MePatchBody.parse(req.body);
    const user = req.user!;
    const now = new Date();
    const changes: Partial<typeof users.$inferInsert> = {};
    if (body.firstName !== undefined) changes.firstName = body.firstName || null;
    // The address, if any, is used for this lookup and then discarded.
    if (hasLocationInput(body)) Object.assign(changes, locationColumns(await resolveLocation(app.lookup, body)));

    await app.db.transaction(async (tx) => {
      if (Object.keys(changes).length) {
        await tx.update(users).set({ ...changes, updatedAt: now }).where(eq(users.id, user.id));
      }
      if (body.prefs && Object.keys(body.prefs).length) {
        const current = await getPrefs(tx, user.id);
        const next = {
          electionReminders: body.prefs.electionReminders ?? current.electionReminders,
          actionAlerts: body.prefs.actionAlerts ?? current.actionAlerts,
          newsletter: body.prefs.newsletter ?? current.newsletter,
        };
        await tx
          .insert(userEmailPrefs)
          .values({ userId: user.id, ...next })
          .onConflictDoUpdate({ target: userEmailPrefs.userId, set: { ...next, updatedAt: now } });
      }
    });
    const [updated] = await app.db.select().from(users).where(eq(users.id, user.id));
    return serializeMe(app.db, updated!);
  });

  const emailChangeLimit = app.createRateLimit({
    max: 5,
    timeWindow: '1 hour',
    keyGenerator: (req) => `email-change:${req.user?.id ?? req.ip}`,
  });
  const limitEmailChange = async (req: FastifyRequest, reply: FastifyReply) => {
    const result = await emailChangeLimit(req);
    if (!result.isAllowed && result.isExceeded) {
      reply.header('retry-after', result.ttlInSeconds);
      throw new HttpError(429, 'rate_limited', `Too many requests; retry in ${result.ttlInSeconds} seconds`);
    }
  };

  // Always 202, whether or not the new address already has an account: the confirm link answers 409 in that case.
  app.post('/v1/me/email', { ...signedIn, preHandler: limitEmailChange }, async (req, reply) => {
    const { newEmail } = EmailChangeBody.parse(req.body);
    const user = req.user!;
    if (newEmail === user.email.toLowerCase()) throw badRequest('That is already your email address.');
    await revokeUnusedTokens(app.db, user.id, 'change_email');
    const token = await issueToken(app.db, user.id, 'change_email', newEmail);
    await app.mailer.sendEmailChangeConfirm(newEmail, token, user.id);
    await app.mailer.sendEmailChangeNotice(user.email, maskEmail(newEmail), user.id);
    return reply.code(202).send({ status: 'check_email' });
  });

  app.get('/v1/me/export', signedIn, async (req, reply) => {
    const data = await exportUser(app.db, req.user!);
    const date = new Date().toISOString().slice(0, 10);
    reply.header('content-disposition', `attachment; filename="america-first-index-data-${date}.json"`);
    reply.type('application/json; charset=utf-8');
    return JSON.stringify(data, null, 2);
  });

  app.delete('/v1/me', signedIn, async (req, reply) => {
    DeleteMeBody.parse(req.body);
    const user = req.user!;
    const email = await deleteUser(app.db, user.id, { type: 'user', id: user.id }, req.ip);
    clearSessionCookie(reply, app.config);
    if (email) await app.mailer.sendAccountDeleted(email);
    return reply.code(204).send();
  });
};

export default me;

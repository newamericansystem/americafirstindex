import fp from 'fastify-plugin';
import type { FastifyReply, FastifyRequest } from 'fastify';
import type { CookieSerializeOptions } from '@fastify/cookie';
import type { Config } from '../config.ts';
import { forbidden, unauthorized } from '../lib/http-errors.ts';
import { SESSION_TTL_MS, sessionUser, type UserRow } from '../services/accounts.ts';
import { createOriginMatcher } from './cors.ts';

export const SESSION_COOKIE = 'afi_sid';
export const CSRF_HEADER = 'x-afi-csrf';

declare module 'fastify' {
  interface FastifyRequest {
    /** The signed-in volunteer, from the `afi_sid` cookie; null when signed out. */
    user: UserRow | null;
    /** The raw session id from the cookie when it matched a live session. */
    sessionId: string | null;
  }
  interface FastifyContextConfig {
    /** Answer 401 unless a volunteer is signed in. */
    requireUser?: boolean;
  }
}

/**
 * `afi_sid`: host-only (no Domain), HttpOnly, 30 days. Dev serves PR previews from another site, so it needs
 * SameSite=None; prod and local stay Lax. Local runs on http, so Secure is off there only.
 */
export function userSessionCookie(config: Pick<Config, 'APP_ENV'>): CookieSerializeOptions {
  return {
    httpOnly: true,
    path: '/',
    secure: config.APP_ENV !== 'local',
    sameSite: config.APP_ENV === 'dev' ? 'none' : 'lax',
    maxAge: SESSION_TTL_MS / 1000,
  };
}

export function setSessionCookie(reply: FastifyReply, config: Pick<Config, 'APP_ENV'>, raw: string) {
  reply.setCookie(SESSION_COOKIE, raw, userSessionCookie(config));
}

export function clearSessionCookie(reply: FastifyReply, config: Pick<Config, 'APP_ENV'>) {
  const { maxAge: _m, ...opts } = userSessionCookie(config);
  reply.clearCookie(SESSION_COOKIE, opts);
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/** Public `/v1/*` routes; `/v1/admin` uses bearer tokens and never reads cookies. */
const isPublicApi = (url: string) => url.startsWith('/v1/') && !url.startsWith('/v1/admin/') && url !== '/v1/admin';

/**
 * Volunteer sessions and CSRF protection for the public API.
 *
 * CSRF: every unsafe request needs `x-afi-csrf: 1` and an allowed `Origin`. The custom header forces a CORS
 * preflight, which other sites fail, and the Origin check covers browsers that would skip it.
 */
/**
 * Email links: authorized by a signed token in the query, never by cookies, and called by mail clients (RFC 8058
 * one-click) that send no Origin or custom header. A forged cross-site request can do nothing a token holder can't.
 */
const isTokenAuthed = (url: string) => url.startsWith('/v1/email/');

export default fp<{ config: Config }>(async (app, { config }) => {
  const isAllowedOrigin = createOriginMatcher(config);
  app.decorateRequest('user', null);
  app.decorateRequest('sessionId', null);

  app.addHook('onRequest', async (req: FastifyRequest) => {
    if (SAFE_METHODS.has(req.method) || !isPublicApi(req.url) || isTokenAuthed(req.url)) return;
    const origin = req.headers.origin;
    if (req.headers[CSRF_HEADER] !== '1' || !origin || !isAllowedOrigin(origin)) {
      throw forbidden('Cross-site request blocked');
    }
  });

  app.addHook('preHandler', async (req, reply) => {
    if (!isPublicApi(req.url)) return;
    const raw = req.cookies[SESSION_COOKIE];
    if (raw) {
      const found = await sessionUser(app.db, raw);
      if (found) {
        req.user = found.user;
        req.sessionId = raw;
        if (found.slid) setSessionCookie(reply, config, raw);
      }
    }
    if (req.routeOptions.config.requireUser && !req.user) throw unauthorized();
  });
});

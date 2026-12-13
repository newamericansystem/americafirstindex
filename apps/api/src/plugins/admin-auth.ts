import type { FastifyPluginAsync, FastifyRequest } from 'fastify';
import fp from 'fastify-plugin';
import { createRemoteJWKSet, errors as joseErrors, jwtVerify, type JWTVerifyGetKey } from 'jose';
import { forbidden, HttpError, unauthorized } from '../lib/http-errors.ts';
import type { AuditEntry } from '../lib/audit.ts';

export const ADMIN_ROLES = ['Admin', 'Editor', 'Mailer'] as const;
export type AdminRole = (typeof ADMIN_ROLES)[number];
export const ADMIN_SCOPE = 'access_as_admin';

export type AdminUser = { id: string; email: string | null; name: string | null; roles: AdminRole[] };
export type AdminTokenVerifier = (authorization?: string) => Promise<AdminUser>;

declare module 'fastify' {
  interface FastifyRequest {
    admin: AdminUser | null;
  }
  interface FastifyContextConfig {
    /** Roles allowed to call an admin route (`Admin` always passes); 'any' admits any signed-in user. */
    adminRoles?: readonly AdminRole[] | 'any';
  }
}

/** Verifies Entra ID v2 access tokens issued for the admin API. Pass `jwks` in tests to avoid calling Entra. */
export function createAdminTokenVerifier({
  tenantId,
  audience,
  jwks,
}: {
  tenantId: string;
  audience: string;
  jwks?: JWTVerifyGetKey;
}): AdminTokenVerifier {
  const keys = jwks ?? createRemoteJWKSet(new URL(`https://login.microsoftonline.com/${tenantId}/discovery/v2.0/keys`));
  const issuer = `https://login.microsoftonline.com/${tenantId}/v2.0`;

  return async (authorization) => {
    if (!authorization?.startsWith('Bearer ')) throw unauthorized();
    let payload;
    try {
      ({ payload } = await jwtVerify(authorization.slice(7).trim(), keys, {
        issuer,
        audience, // v2 tokens use the API's client ID as aud
        algorithms: ['RS256'],
        clockTolerance: 60,
        requiredClaims: ['oid'],
      }));
    } catch (err) {
      if (err instanceof joseErrors.JOSEError) throw unauthorized('Invalid or expired token');
      throw err;
    }
    if (payload.scp !== undefined && !String(payload.scp).split(' ').includes(ADMIN_SCOPE)) {
      throw forbidden('Token lacks the admin scope');
    }
    const claimed = Array.isArray(payload.roles) ? payload.roles : [];
    const str = (v: unknown) => (typeof v === 'string' && v ? v : null);
    return {
      id: String(payload.oid),
      email: str(payload.preferred_username) ?? str(payload.email) ?? str(payload.upn),
      name: str(payload.name),
      roles: ADMIN_ROLES.filter((r) => claimed.includes(r)),
    };
  };
}

export function hasRole(user: AdminUser, required: readonly AdminRole[]) {
  return user.roles.includes('Admin') || required.some((r) => user.roles.includes(r));
}

/** Per signed-in user, after authentication; all admin routes share one budget. */
const ADMIN_RATE_LIMIT = {
  max: 600,
  timeWindow: '1 minute',
  hook: 'preHandler' as const,
  groupId: 'admin',
  keyGenerator: (req: FastifyRequest) => req.admin?.id ?? req.ip,
};

/** Route options for an admin route. With no roles, any signed-in user may call it. */
export function requireRole(...roles: AdminRole[]) {
  return { config: { adminRoles: roles.length ? roles : ('any' as const), rateLimit: ADMIN_RATE_LIMIT } };
}

export function adminActor(req: FastifyRequest): AuditEntry['actor'] {
  const admin = req.admin!;
  return { type: 'admin', id: admin.id, email: admin.email };
}

/**
 * Register inside the `/v1/admin` scope only. Every route there must declare its roles with
 * `requireRole(...)`; routes without them are refused.
 */
const adminAuth: FastifyPluginAsync<{ verify: AdminTokenVerifier | null }> = async (app, { verify }) => {
  app.decorateRequest('admin', null);

  app.addHook('onRequest', async (_req, reply) => {
    reply.header('cache-control', 'no-store');
  });

  app.addHook('preHandler', async (req) => {
    if (!verify) throw new HttpError(503, 'admin_disabled', 'Admin sign-in is not configured for this environment');
    req.admin = await verify(req.headers.authorization);
    const required = req.routeOptions.config.adminRoles;
    if (!required) throw forbidden();
    if (required !== 'any' && !hasRole(req.admin, required)) {
      throw forbidden(`Requires the ${required.join(' or ')} role`);
    }
  });
};

export default fp(adminAuth);

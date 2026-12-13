import Fastify, { type FastifyInstance } from 'fastify';
import { CongressClient, type CongressSource } from '@afi/congress';
import type { Config } from './config.ts';
import { createDbClient, type Db } from './db/client.ts';
import corsPlugin from './plugins/cors.ts';
import securityPlugin from './plugins/security.ts';
import cookiesPlugin from './plugins/cookies.ts';
import errorsPlugin from './plugins/errors.ts';
import healthRoutes from './routes/health.ts';
import configRoutes from './routes/config.ts';
import memberRoutes from './routes/members.ts';
import endorsementRoutes from './routes/endorsements.ts';
import ratingRoutes from './routes/ratings.ts';
import adminRoutes from './routes/admin/index.ts';
import { createAdminTokenVerifier, type AdminTokenVerifier } from './plugins/admin-auth.ts';
import { createMediaService, type MediaService } from './services/media.ts';
import type { JWTVerifyGetKey } from 'jose';

declare module 'fastify' {
  interface FastifyInstance {
    config: Config;
    db: Db;
    /** Null when no Congress.gov key is configured (local dev); routes then serve stored data only. */
    congress: CongressSource | null;
    /** Null when no storage account or Azurite connection is configured. */
    media: MediaService | null;
  }
}

export type BuildAppOptions = {
  config: Config;
  logger?: boolean;
  congressClient?: CongressSource | null;
  /** Signing keys for admin tokens; tests pass a local JWKS instead of Entra's. */
  adminJwks?: JWTVerifyGetKey;
};

function adminVerifier(config: Config, jwks?: JWTVerifyGetKey): AdminTokenVerifier | null {
  const tenantId = config.ENTRA_TENANT_ID;
  const audience = config.ENTRA_ADMIN_API_CLIENT_ID;
  return tenantId && audience ? createAdminTokenVerifier({ tenantId, audience, jwks }) : null;
}

function defaultCongressClient(app: FastifyInstance, config: Config): CongressSource | null {
  const apiKey = config.CONGRESS_API_KEY;
  if (!apiKey) return null;
  // App Service passes an unresolvable Key Vault reference through as its literal text.
  if (apiKey.startsWith('@Microsoft.KeyVault')) {
    app.log.error('CONGRESS_API_KEY Key Vault reference did not resolve; serving stored Congress data only');
    return null;
  }
  return new CongressClient({ apiKey });
}

export async function buildApp({ config, logger = true, congressClient, adminJwks }: BuildAppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    trustProxy: true,
    logger: logger && {
      level: config.NODE_ENV === 'production' ? 'info' : 'debug',
      redact: {
        paths: ['req.headers.authorization', 'req.headers.cookie', 'email', '*.email', '*.*.email'],
        censor: '[redacted]',
      },
    },
  });

  const { pool, db } = createDbClient(config.DATABASE_URL);
  app.decorate('config', config);
  app.decorate('db', db);
  app.decorate('congress', congressClient !== undefined ? congressClient : defaultCongressClient(app, config));
  app.decorate('media', createMediaService(config));
  app.addHook('onClose', async () => {
    await pool.end();
  });

  await app.register(errorsPlugin);
  await app.register(securityPlugin);
  await app.register(corsPlugin, { config });
  await app.register(cookiesPlugin, { config });

  await app.register(healthRoutes);
  await app.register(configRoutes);
  await app.register(memberRoutes);
  await app.register(endorsementRoutes);
  await app.register(ratingRoutes);
  await app.register(adminRoutes, { prefix: '/v1/admin', verify: adminVerifier(config, adminJwks) });

  return app;
}

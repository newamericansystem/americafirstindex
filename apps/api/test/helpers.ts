import { inject } from 'vitest';
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from 'jose';
import { buildApp } from '../src/app.ts';
import { loadConfig, type Config } from '../src/config.ts';

export const TENANT_ID = '00000000-0000-0000-0000-00000000000a';
export const ADMIN_API_CLIENT_ID = '00000000-0000-0000-0000-00000000000b';
export const ADMIN_ISSUER = `https://login.microsoftonline.com/${TENANT_ID}/v2.0`;

const signingKey = await generateKeyPair('RS256');
/** Stands in for Entra's JWKS so tests never call login.microsoftonline.com. */
export const adminJwks = createLocalJWKSet({
  keys: [{ ...(await exportJWK(signingKey.publicKey)), kid: 'test-key', alg: 'RS256' }],
});

/** A v2 access token for the admin API, as Entra would issue it; override any claim to test failures. */
export async function adminToken(
  claims: JWTPayload & { roles?: string[] } = {},
  { expiresIn = '10m', key = signingKey.privateKey }: { expiresIn?: string | number; key?: Parameters<SignJWT['sign']>[0] } = {},
) {
  return new SignJWT({
    iss: ADMIN_ISSUER,
    aud: ADMIN_API_CLIENT_ID,
    oid: 'oid-editor',
    preferred_username: 'editor@example.org',
    name: 'Ed Itor',
    scp: 'access_as_admin',
    roles: ['Editor'],
    ver: '2.0',
    ...claims,
  })
    .setProtectedHeader({ alg: 'RS256', kid: 'test-key' })
    .setIssuedAt()
    .setExpirationTime(expiresIn)
    .sign(key);
}

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

/** multipart/form-data body and headers for `app.inject`. */
export async function multipartBody(fields: Record<string, string | { data: Buffer; filename: string; type: string }>) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) {
    if (typeof value === 'string') form.append(name, value);
    else form.append(name, new Blob([new Uint8Array(value.data)], { type: value.type }), value.filename);
  }
  const req = new Request('http://localhost/', { method: 'POST', body: form });
  return { payload: Buffer.from(await req.arrayBuffer()), headers: { 'content-type': req.headers.get('content-type')! } };
}

/** Config with admin sign-in enabled and storage pointed at the test Azurite. */
export function adminTestConfig(overrides: Parameters<typeof testConfig>[0] = {}): Config {
  return storageTestConfig({ ENTRA_TENANT_ID: TENANT_ID, ENTRA_ADMIN_API_CLIENT_ID: ADMIN_API_CLIENT_ID, ...overrides });
}

export function testConfig(overrides: Partial<Record<keyof Config, string>> = {}): Config {
  return loadConfig({
    NODE_ENV: 'test',
    APP_ENV: 'local',
    DATABASE_URL: inject('databaseUrl'),
    SESSION_SECRET: 'x'.repeat(64),
    PUBLIC_WEB_ORIGIN: 'http://localhost:5173',
    ...overrides,
  });
}

/** Config whose media service points at the test Azurite instance. */
export function storageTestConfig(overrides: Parameters<typeof testConfig>[0] = {}): Config {
  return testConfig({ AZURE_STORAGE_CONNECTION_STRING: inject('azuriteConnectionString'), ...overrides });
}

export function testApp(overrides: Parameters<typeof testConfig>[0] = {}) {
  return buildApp({ config: testConfig(overrides), logger: false });
}

/** Headers every unsafe public request needs (see plugins/user-auth.ts). */
export const CSRF = { 'x-afi-csrf': '1', origin: 'http://localhost:5173' } as const;

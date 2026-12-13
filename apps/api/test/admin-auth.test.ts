import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { generateKeyPair } from 'jose';
import { buildApp } from '../src/app.ts';
import { adminJwks, adminTestConfig, adminToken, bearer, storageTestConfig } from './helpers.ts';

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildApp({ config: adminTestConfig(), logger: false, congressClient: null, adminJwks });
});
afterAll(() => app.close());

const get = async (url: string, token?: string) =>
  app.inject({ url, headers: token ? bearer(token) : {} });

describe('admin token verification', () => {
  it('accepts a valid token and returns the signed-in user', async () => {
    const res = await get('/v1/admin/me', await adminToken());
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['set-cookie']).toBeUndefined();
    expect(res.json()).toEqual({ id: 'oid-editor', email: 'editor@example.org', name: 'Ed Itor', roles: ['Editor'] });
  });

  it('drops roles it does not know', async () => {
    const res = await get('/v1/admin/me', await adminToken({ roles: ['Mailer', 'Owner'] }));
    expect(res.json().roles).toEqual(['Mailer']);
  });

  it.each([
    ['no token', async () => undefined],
    ['an expired token', async () => adminToken({}, { expiresIn: Math.floor(Date.now() / 1000) - 120 })],
    ['the wrong audience', async () => adminToken({ aud: 'api://someone-else' })],
    ['the wrong issuer', async () => adminToken({ iss: 'https://login.microsoftonline.com/other-tenant/v2.0' })],
    ['a token signed by another key', async () => adminToken({}, { key: (await generateKeyPair('RS256')).privateKey })],
    ['a token without oid', async () => adminToken({ oid: undefined })],
    ['garbage', async () => 'not-a-jwt'],
  ])('rejects %s with 401', async (_name, token) => {
    const res = await get('/v1/admin/me', await token());
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('unauthorized');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('rejects a delegated token without the admin scope', async () => {
    const res = await get('/v1/admin/me', await adminToken({ scp: 'User.Read' }));
    expect(res.statusCode).toBe(403);
  });
});

describe('role enforcement', () => {
  const cases: [string, string, Record<string, number>][] = [
    ['GET', '/v1/admin/dashboard', { none: 200, Mailer: 200, Editor: 200, Admin: 200 }],
    ['GET', '/v1/admin/endorsements', { none: 403, Mailer: 403, Editor: 200, Admin: 200 }],
    ['GET', '/v1/admin/ratings/periods', { none: 403, Mailer: 403, Editor: 200, Admin: 200 }],
    ['GET', '/v1/admin/audit', { none: 403, Mailer: 403, Editor: 403, Admin: 200 }],
  ];
  for (const [method, url, expected] of cases) {
    for (const [role, status] of Object.entries(expected)) {
      it(`${method} ${url} as ${role} → ${status}`, async () => {
        const token = await adminToken({ roles: role === 'none' ? [] : [role], oid: `oid-${role}` });
        const res = await app.inject({ method: method as 'GET', url, headers: bearer(token) });
        expect(res.statusCode).toBe(status);
      });
    }
  }

  it('lets a user without roles see who they are, and nothing else', async () => {
    const token = await adminToken({ roles: [] });
    expect((await get('/v1/admin/me', token)).json().roles).toEqual([]);
    const res = await get('/v1/admin/endorsements', token);
    expect(res.json().error).toEqual({ code: 'forbidden', message: 'Requires the Editor role' });
  });
});

describe('admin rate limit', () => {
  it('allows 600 requests per minute per user, independent of IP', async () => {
    const limited = await buildApp({ config: adminTestConfig(), logger: false, congressClient: null, adminJwks });
    try {
      const busy = bearer(await adminToken({ oid: 'oid-busy' }));
      const codes = [];
      for (let i = 0; i < 601; i++) {
        codes.push((await limited.inject({ url: '/v1/admin/me', headers: busy, remoteAddress: `10.0.${i % 250}.1` })).statusCode);
      }
      expect(codes.slice(0, 600).every((c) => c === 200)).toBe(true);
      expect(codes[600]).toBe(429);
      // Another user from the same IP is unaffected.
      const other = await limited.inject({ url: '/v1/admin/me', headers: bearer(await adminToken({ oid: 'oid-other' })), remoteAddress: '10.0.0.1' });
      expect(other.statusCode).toBe(200);
    } finally {
      await limited.close();
    }
  });
});

describe('without Entra configuration', () => {
  it('answers admin routes with 503', async () => {
    const plain = await buildApp({ config: storageTestConfig(), logger: false, congressClient: null });
    try {
      const res = await plain.inject({ url: '/v1/admin/me', headers: bearer(await adminToken()) });
      expect(res.statusCode).toBe(503);
      expect(res.json().error.code).toBe('admin_disabled');
    } finally {
      await plain.close();
    }
  });
});

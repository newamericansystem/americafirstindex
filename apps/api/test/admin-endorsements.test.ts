import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { desc, eq, sql } from 'drizzle-orm';
import sharp from 'sharp';
import { auditLog, members } from '@afi/db';
import { buildApp } from '../src/app.ts';
import { adminJwks, adminTestConfig, adminToken, bearer, multipartBody } from './helpers.ts';

let app: FastifyInstance;
let editor: Record<string, string>;

const draft = {
  distKey: 'TX-23',
  state: 'TX',
  electionCycle: 2026,
  candidateName: 'Brandon Herrera',
  party: 'Republican',
  roleLabel: 'Candidate for U.S. House',
  bio: 'Bio text.',
};

type Json = Record<string, unknown>;
const call = async (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: Json, headers = editor) =>
  app.inject({ method, url: `/v1/admin${url}`, headers, ...(payload ? { payload } : {}) });

const auditFor = async (entityId: string) =>
  app.db.select().from(auditLog).where(eq(auditLog.entityId, entityId)).orderBy(desc(auditLog.createdAt));

const publicList = async () => (await app.inject({ url: '/v1/endorsements' })).json() as Json[];

beforeAll(async () => {
  app = await buildApp({ config: adminTestConfig(), logger: false, congressClient: null, adminJwks });
  await app.db.execute(sql`TRUNCATE members, endorsements, audit_log CASCADE`);
  await app.db.insert(members).values({
    bioguideId: 'C001051', fullName: 'Sitting Member', party: 'Republican', state: 'TX', district: 32, distKey: 'TX-32',
    chamber: 'house', imageUrl: 'https://www.congress.gov/img/member/c001051_200.jpg',
  });
  editor = bearer(await adminToken());
});
afterAll(() => app.close());

describe('endorsement admin', () => {
  let id: string;
  let updatedAt: string;

  it('creates a draft, normalizes the seat, and audits it', async () => {
    const res = await call('POST', '/endorsements', { ...draft, distKey: 'tx-23 ', state: 'CA' });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body).toMatchObject({
      status: 'draft', officeLevel: 'us_house', state: 'TX', district: '23', distKey: 'TX-23',
      createdBy: 'editor@example.org', imageUrl: null, raceStatus: 'active',
    });
    ({ id, updatedAt } = body);

    const [entry] = await auditFor(id);
    expect(entry).toMatchObject({
      actorType: 'admin', actorId: 'oid-editor', actorEmail: 'editor@example.org', action: 'endorsement.create', entity: 'endorsement',
    });
    expect(entry!.diff).toMatchObject({ candidateName: { from: null, to: 'Brandon Herrera' }, distKey: { from: null, to: 'TX-23' } });
    expect(await publicList()).toEqual([]);
  });

  it.each([
    [{ ...draft, distKey: 'TX-39' }, 'distKey'],
    [{ ...draft, candidateName: '' }, 'candidateName'],
    [{ ...draft, websiteUrl: 'javascript:alert(1)' }, 'websiteUrl'],
    [{ ...draft, status: 'published' }, ''],
  ])('rejects invalid input %#', async (payload, path) => {
    const res = await call('POST', '/endorsements', payload);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('validation_error');
    if (path) expect(res.json().error.details.map((i: { path: string[] }) => i.path.join('.'))).toContain(path);
  });

  it('returns the record with a read-only incumbent summary', async () => {
    const vacant = (await call('GET', `/endorsements/${id}`)).json();
    expect(vacant).toMatchObject({ id, candidateName: 'Brandon Herrera', incumbent: null });

    const other = (await call('POST', '/endorsements', { ...draft, distKey: 'TX-32', candidateName: 'Challenger' })).json();
    const res = await call('GET', `/endorsements/${other.id}`);
    expect(res.json().incumbent).toEqual({
      bioguideId: 'C001051', name: 'Sitting Member', party: 'Republican', imageUrl: 'https://www.congress.gov/img/member/c001051_200.jpg',
    });
    expect((await call('GET', '/endorsements/not-a-uuid')).statusCode).toBe(400);
    expect((await call('GET', '/endorsements/00000000-0000-4000-8000-000000000000')).statusCode).toBe(404);
  });

  it('patches with optimistic concurrency and audits only changed fields', async () => {
    const res = await call('PATCH', `/endorsements/${id}`, { bio: 'New bio.', party: 'Republican', updatedAt });
    expect(res.statusCode).toBe(200);
    expect(res.json().bio).toBe('New bio.');
    const [entry] = await auditFor(id);
    expect(entry).toMatchObject({ action: 'endorsement.update', diff: { bio: { from: 'Bio text.', to: 'New bio.' } } });

    const stale = await call('PATCH', `/endorsements/${id}`, { bio: 'Overwrite', updatedAt });
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error.code).toBe('conflict');
    updatedAt = res.json().updatedAt;

    const missing = await call('PATCH', `/endorsements/${id}`, { bio: 'x' });
    expect(missing.statusCode).toBe(400);

    const badSeat = await call('PATCH', `/endorsements/${id}`, { distKey: 'TX-40', updatedAt });
    expect(badSeat.statusCode).toBe(400);
    expect(badSeat.json().error.message).toMatch(/U.S. House district/);
  });

  it('uploads a photo as WebP and sets photoPath', async () => {
    const jpeg = await sharp({ create: { width: 1200, height: 900, channels: 3, background: '#a33' } }).jpeg().toBuffer();
    const form = await multipartBody({ file: { data: jpeg, filename: 'herrera.jpg', type: 'image/jpeg' } });
    const res = await app.inject({ method: 'POST', url: `/v1/admin/endorsements/${id}/photo`, headers: { ...editor, ...form.headers }, payload: form.payload });
    expect(res.statusCode).toBe(200);
    expect(res.json().photoPath).toMatch(/^endorsements\/[0-9a-f]{16}\.webp$/);
    const img = await fetch(res.json().imageUrl);
    expect(img.headers.get('content-type')).toBe('image/webp');
    updatedAt = res.json().updatedAt;
    expect((await auditFor(id))[0]).toMatchObject({ action: 'endorsement.photo', diff: { filename: 'herrera.jpg' } });

    const gif = await multipartBody({ file: { data: Buffer.from('GIF89a'), filename: 'x.gif', type: 'image/gif' } });
    const bad = await app.inject({ method: 'POST', url: `/v1/admin/endorsements/${id}/photo`, headers: { ...editor, ...gif.headers }, payload: gif.payload });
    expect(bad.statusCode).toBe(415);
  });

  it('publishes so the public endpoint serves it, and keeps one published endorsement per seat', async () => {
    const res = await call('POST', `/endorsements/${id}/publish`);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ endorsement: { status: 'published', publishedAt: expect.any(String) }, warnings: [] });
    expect((await publicList()).map((e) => e.name)).toEqual(['Brandon Herrera']);

    const rival = (await call('POST', '/endorsements', { ...draft, candidateName: 'Rival' })).json();
    const clash = await call('POST', `/endorsements/${rival.id}/publish`);
    expect(clash.statusCode).toBe(409);
    expect(clash.json().error.message).toBe('Brandon Herrera is already published for TX-23 in 2026. Unpublish or archive it first.');

    // A different cycle is a different race.
    const next = (await call('PATCH', `/endorsements/${rival.id}`, { electionCycle: 2028, updatedAt: rival.updatedAt })).json();
    const ok = await call('POST', `/endorsements/${next.id}/publish`);
    expect(ok.statusCode).toBe(200);
    expect(ok.json().warnings).toEqual(['No photo: the card will show without one.']);

    // Moving a published endorsement onto a taken seat is refused too.
    const move = await call('PATCH', `/endorsements/${next.id}`, { electionCycle: 2026, updatedAt: ok.json().endorsement.updatedAt });
    expect(move.statusCode).toBe(409);
    expect(move.json().error.message).toMatch(/Brandon Herrera is already published for TX-23 in 2026/);

    expect((await call('POST', `/endorsements/${id}/publish`)).statusCode).toBe(409);
  });

  it('unpublishes and archives, auditing each step', async () => {
    const un = await call('POST', `/endorsements/${id}/unpublish`);
    expect(un.json().endorsement.status).toBe('draft');
    expect((await publicList()).map((e) => e.name)).not.toContain('Brandon Herrera');
    expect((await call('POST', `/endorsements/${id}/unpublish`)).statusCode).toBe(409);

    const archived = await call('POST', `/endorsements/${id}/archive`);
    expect(archived.json().endorsement.status).toBe('archived');

    const actions = (await auditFor(id)).map((a) => a.action);
    expect(actions.slice(0, 3)).toEqual(['endorsement.archive', 'endorsement.unpublish', 'endorsement.publish']);
    expect((await auditFor(id))[0]!.diff).toEqual({ status: { from: 'draft', to: 'archived' } });
  });

  it('lists all statuses with filters and cursor pagination', async () => {
    const all = (await call('GET', '/endorsements')).json();
    expect(all.items).toHaveLength(3);
    expect(all.nextCursor).toBeNull();
    expect((await call('GET', '/endorsements?status=archived')).json().items.map((e: Json) => e.id)).toEqual([id]);
    expect((await call('GET', '/endorsements?cycle=2028')).json().items).toHaveLength(1);

    const first = (await call('GET', '/endorsements?limit=2')).json();
    expect(first.items).toHaveLength(2);
    const second = (await call('GET', `/endorsements?limit=2&cursor=${first.nextCursor}`)).json();
    expect(second.items).toHaveLength(1);
    expect(second.nextCursor).toBeNull();
    const ids = [...first.items, ...second.items].map((e: Json) => e.id);
    expect(new Set(ids).size).toBe(3);
  });
});

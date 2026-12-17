import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { count, sql } from 'drizzle-orm';
import { members, ratingPeriods } from '@afi/db';
import { buildApp } from '../src/app.ts';
import { adminJwks, adminTestConfig, adminToken, bearer, multipartBody } from './helpers.ts';

const csv = readFileSync(new URL('../../../data/seed/ratings/house-initial.csv', import.meta.url), 'utf8');

let app: FastifyInstance;
let editor: Record<string, string>;
let admin: Record<string, string>;

async function importCsv(text: string, fields: Record<string, string> = { label: 'Test period' }) {
  const form = await multipartBody({ ...fields, file: { data: Buffer.from(text), filename: 'house.csv', type: 'text/csv' } });
  return app.inject({
    method: 'POST',
    url: '/v1/admin/ratings/periods/import',
    headers: { ...editor, ...form.headers },
    payload: form.payload,
  });
}

const periodCount = async () => (await app.db.select({ n: count() }).from(ratingPeriods))[0]!.n;

beforeAll(async () => {
  app = await buildApp({ config: adminTestConfig(), logger: false, congressClient: null, adminJwks });
  await app.db.execute(sql`TRUNCATE members, rating_periods, audit_log CASCADE`);
  await app.db.insert(members).values({
    bioguideId: 'B001302', fullName: 'Andy Biggs', state: 'AZ', district: 5, distKey: 'AZ-5', chamber: 'house',
  });
  editor = bearer(await adminToken());
  admin = bearer(await adminToken({ roles: ['Admin'], oid: 'oid-admin', preferred_username: 'admin@example.org' }));
});
afterAll(() => app.close());

describe('ratings admin', () => {
  let firstId: string;
  let secondId: string;

  it('returns 422 with line errors and writes nothing', async () => {
    const res = await importCsv('District,Final\nZZ-1,0.5\nTX-1,2\n');
    expect(res.statusCode).toBe(422);
    expect(res.json().error).toEqual({
      code: 'invalid_csv',
      message: 'The CSV has 2 errors; nothing was imported',
      details: {
        errors: [
          { line: 2, message: 'Invalid district "ZZ-1"' },
          { line: 3, message: 'Final: 2 is outside 0–1' },
        ],
        warnings: [],
      },
    });
    expect(await periodCount()).toBe(0);
  });

  it('requires a label and a file, and caps the CSV at 2 MB', async () => {
    expect((await importCsv(csv, {})).statusCode).toBe(400);
    const big = await importCsv('District,Final\n' + 'x'.repeat(2 * 1024 * 1024 + 1));
    expect(big.statusCode).toBe(413);
    expect(big.json().error.message).toBe('CSV files must be 2 MB or smaller');
    const form = await multipartBody({ label: 'No file' });
    const noFile = await app.inject({ method: 'POST', url: '/v1/admin/ratings/periods/import', headers: { ...editor, ...form.headers }, payload: form.payload });
    expect(noFile.statusCode).toBe(400);
    expect(await periodCount()).toBe(0);
  });

  it('imports a draft with a preview', async () => {
    const res = await importCsv(csv, { label: 'Initial ratings', methodologyNote: 'Scored on four areas.' });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    firstId = body.period.id;
    expect(body.period).toMatchObject({ status: 'draft', label: 'Initial ratings', methodologyNote: 'Scored on four areas.', rowCount: 219, sourceFilename: 'house.csv' });
    expect(body.period.sourceBlobPath).toBeUndefined();
    expect(body.preview).toMatchObject({ rowCount: 219, changes: { comparedTo: null } });
    expect(body.preview.unmatchedDistricts).toHaveLength(218);
  });

  it('exports the period in the original CSV format', async () => {
    const res = await app.inject({ url: `/v1/admin/ratings/periods/${firstId}/export.csv`, headers: editor });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe('attachment; filename="house-ratings-initial-ratings.csv"');
    const lines = (s: string) => s.trim().split(/\r?\n/);
    expect(lines(res.body)[0]).toBe(lines(csv)[0]);
    expect(lines(res.body).slice(1).sort()).toEqual(lines(csv).slice(1).sort());
  });

  it('publishes, then previews the next import against it', async () => {
    const pub = await app.inject({ method: 'POST', url: `/v1/admin/ratings/periods/${firstId}/publish`, headers: editor });
    expect(pub.statusCode).toBe(200);
    expect(pub.json().period.status).toBe('published');
    expect((await app.inject({ url: '/v1/ratings/house' })).json().period.id).toBe(firstId);

    const next = csv.replace('AZ-05,Freedom Caucus former chair,95,80,92,80,0.8675,-,0.8675', 'AZ-05,Freedom Caucus former chair,95,80,92,80,0.8675,-0.2000,0.6675');
    const res = await importCsv(next, { label: '2026 Year-End' });
    secondId = res.json().period.id;
    expect(res.json().preview.changes).toEqual({
      comparedTo: { id: firstId, label: 'Initial ratings' },
      added: [],
      removed: [],
      finalChanged: [{ distKey: 'AZ-5', from: 0.8675, to: 0.6675 }],
    });

    const detail = (await app.inject({ url: `/v1/admin/ratings/periods/${secondId}`, headers: editor })).json();
    expect(detail.period).toMatchObject({ id: secondId, status: 'draft', rowCount: 219 });
    expect(detail.preview.changes.finalChanged).toHaveLength(1);
    expect(detail.rows).toHaveLength(219);
    expect(detail.rows.find((r: { distKey: string }) => r.distKey === 'AZ-5')).toEqual({
      distKey: 'AZ-5', bioguideId: 'B001302', memberName: null, role: 'Freedom Caucus former chair',
      immigration: 95, economy: 80, social: 92, foreign: 80, aggregate: 0.8675, adjustment: -0.2, final: 0.6675,
    });
  });

  it('lists periods newest first with row counts', async () => {
    const res = await app.inject({ url: '/v1/admin/ratings/periods', headers: editor });
    expect(res.json().items.map((p: { label: string; status: string; rowCount: number }) => [p.label, p.status, p.rowCount])).toEqual([
      ['2026 Year-End', 'draft', 219],
      ['Initial ratings', 'published', 219],
    ]);
  });

  it('deletes drafts only', async () => {
    const del = (id: string) => app.inject({ method: 'DELETE', url: `/v1/admin/ratings/periods/${id}`, headers: editor });
    const published = await del(firstId);
    expect(published.statusCode).toBe(409);
    expect(published.json().error.message).toBe('Only draft periods can be deleted (this one is published)');
    expect((await del(secondId)).statusCode).toBe(204);
    expect((await del(secondId)).statusCode).toBe(404);
  });

  it('audits every write, viewable by Admins with filters and paging', async () => {
    const res = await app.inject({ url: '/v1/admin/audit?entity=rating_period', headers: admin });
    expect(res.statusCode).toBe(200);
    expect(res.json().items.map((a: { action: string }) => a.action)).toEqual([
      'ratings.delete',
      'ratings.import',
      'ratings.publish',
      'ratings.import',
    ]);
    expect(res.json().items[0]).toMatchObject({ actorType: 'admin', actorId: 'oid-editor', actorEmail: 'editor@example.org', entityId: secondId });

    const byEntity = await app.inject({ url: `/v1/admin/audit?entityId=${firstId}`, headers: admin });
    expect(byEntity.json().items).toHaveLength(2);
    const byActor = await app.inject({ url: '/v1/admin/audit?actor=EDITOR@example', headers: admin });
    expect(byActor.json().items).toHaveLength(4);
    expect((await app.inject({ url: '/v1/admin/audit?actor=nobody', headers: admin })).json().items).toEqual([]);

    const dash = (await app.inject({ url: '/v1/admin/dashboard', headers: admin })).json();
    expect(dash.ratings).toMatchObject({ current: { id: firstId, label: 'Initial ratings' }, drafts: 0 });
    expect(dash.recentActivity).toHaveLength(4);
    expect((await app.inject({ url: '/v1/admin/dashboard', headers: editor })).json().recentActivity).toBeNull();
  });
});

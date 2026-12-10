import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { count, eq, sql } from 'drizzle-orm';
import { auditLog, members, ratingPeriods } from '@afi/db';
import { buildApp } from '../src/app.ts';
import { createRatingsService, type RatingsService } from '../src/services/ratings.ts';
import { storageTestConfig } from './helpers.ts';

const csv = readFileSync(new URL('../../../data/seed/ratings/house-initial.csv', import.meta.url), 'utf8');
const actor = { type: 'admin' as const, id: 'oid-1', email: 'editor@example.org' };

let app: FastifyInstance;
let service: RatingsService;

const periodCount = async () => (await app.db.select({ n: count() }).from(ratingPeriods))[0]!.n;

beforeAll(async () => {
  app = await buildApp({ config: storageTestConfig(), logger: false, congressClient: null });
  service = createRatingsService({ db: app.db, media: app.media });
  await app.db.execute(sql`TRUNCATE members, rating_periods, audit_log CASCADE`);
  await app.db.insert(members).values([
    { bioguideId: 'R000614', fullName: 'Chip Roy', state: 'TX', district: 21, distKey: 'TX-21', chamber: 'house' },
    { bioguideId: 'B001302', fullName: 'Andy Biggs', state: 'AZ', district: 5, distKey: 'AZ-5', chamber: 'house' },
    { bioguideId: 'X000002', fullName: 'Former', state: 'TX', district: 26, distKey: 'TX-26', chamber: 'house', isCurrent: false },
  ]);
});
afterAll(() => app.close());

describe('ratings import and public routes', () => {
  let initialId: string;

  it('serves an empty map before any period is published', async () => {
    const res = await app.inject({ url: '/v1/ratings/house' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ period: null, ratings: {} });
  });

  it('returns line errors without writing anything', async () => {
    const result = await service.importRatingsCsv({ text: 'District,Final\nZZ-1,0.5\nTX-1,2', label: 'Bad', actor });
    expect(result).toEqual({
      ok: false,
      errors: [
        { line: 2, message: 'Invalid district "ZZ-1"' },
        { line: 3, message: 'Final: 2 is outside 0–1' },
      ],
      warnings: [],
    });
    expect(await periodCount()).toBe(0);
  });

  it('imports a draft period, resolves current members, and archives the source CSV', async () => {
    const result = await service.importRatingsCsv({ text: csv, filename: 'house.csv', label: 'Initial ratings', actor });
    if (!result.ok) throw new Error('import failed');
    initialId = result.period.id;
    expect(result.period).toMatchObject({ status: 'draft', label: 'Initial ratings', createdBy: 'editor@example.org' });
    expect(result.period.sourceBlobPath).toBe(`ratings/${initialId}.csv`);
    expect((await app.media!.getUpload(result.period.sourceBlobPath!)).toString('utf8')).toBe(csv);

    expect(result.preview.rowCount).toBe(219);
    expect(result.preview.changes).toEqual({ comparedTo: null, added: [], removed: [], finalChanged: [] });
    expect(result.preview.unmatchedDistricts).toHaveLength(217);
    expect(result.preview.unmatchedDistricts).toContain('TX-26'); // its only member is a former one
    expect(result.preview.unmatchedDistricts).not.toContain('TX-21');

    // Drafts are not public.
    expect((await app.inject({ url: '/v1/ratings/house' })).json().period).toBeNull();
  });

  it('publishes and serves the current period with an ETag', async () => {
    const published = await service.publishPeriod(initialId, actor);
    expect(published.status).toBe('published');
    expect(published.publishedAt).toBeInstanceOf(Date);
    await expect(service.publishPeriod(initialId, actor)).rejects.toMatchObject({ statusCode: 409 });

    const res = await app.inject({ url: '/v1/ratings/house' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=300');
    expect(res.headers.etag).toBe(`"${initialId}"`);
    const body = res.json();
    expect(body.period).toEqual({ id: initialId, label: 'Initial ratings', publishedAt: expect.any(String) });
    expect(Object.keys(body.ratings)).toHaveLength(219);
    expect(body.ratings['TX-26']).toEqual({
      role: 'ANCHOR — 100',
      final: 1,
      immigration: 100,
      economy: 100,
      social: 100,
      foreign: 100,
      aggregate: 1,
      adjustment: null,
      bioguideId: null,
    });
    expect(body.ratings['AZ-5']).toMatchObject({ final: 0.8675, bioguideId: 'B001302' });
    expect(body.ratings['CA-22']).toMatchObject({ adjustment: 0.05, final: 0.5575 });

    const cached = await app.inject({ url: '/v1/ratings/house', headers: { 'if-none-match': `"${initialId}"` } });
    expect(cached.statusCode).toBe(304);
    expect(cached.body).toBe('');

    const actions = await app.db.select({ action: auditLog.action }).from(auditLog).where(eq(auditLog.entityId, initialId));
    expect(actions.map((a) => a.action).sort()).toEqual(['ratings.import', 'ratings.publish']);
  });

  it('previews changes against the current period and keeps history', async () => {
    const next = [
      ...csv.split('\n').filter((l) => !l.startsWith('TX-26,')),
      'NY-26,New seat,50,50,50,50,0.5000,-,0.5000',
    ]
      .join('\n')
      .replace('AZ-05,Freedom Caucus former chair,95,80,92,80,0.8675,-,0.8675', 'AZ-05,Freedom Caucus former chair,95,80,92,80,0.8675,-0.1000,0.7675')
      // Below the 0.05 threshold, so not listed.
      .replace('TX-21,"FC, very AF",92,82,92,78,0.8660,-,0.8660', 'TX-21,"FC, very AF",92,82,92,78,0.8660,-,0.8900');
    const result = await service.importRatingsCsv({ text: next, label: '2026 Year-End', actor });
    if (!result.ok) throw new Error(JSON.stringify(result.errors));
    expect(result.preview.changes).toEqual({
      comparedTo: { id: initialId, label: 'Initial ratings' },
      added: ['NY-26'],
      removed: ['TX-26'],
      finalChanged: [{ distKey: 'AZ-5', from: 0.8675, to: 0.7675 }],
    });

    await service.publishPeriod(result.period.id, actor);
    const current = (await app.inject({ url: '/v1/ratings/house' })).json();
    expect(current.period.id).toBe(result.period.id);
    expect(current.ratings['TX-26']).toBeUndefined();

    const byDistrict = await app.inject({ url: '/v1/ratings/house/AZ-05/history' });
    expect(byDistrict.statusCode).toBe(200);
    expect(byDistrict.json().map((h: { label: string; final: number }) => [h.label, h.final])).toEqual([
      ['Initial ratings', 0.8675],
      ['2026 Year-End', 0.7675],
    ]);

    const byMember = await app.inject({ url: '/v1/ratings/members/b001302/history' });
    expect(byMember.json()).toEqual([
      expect.objectContaining({ periodId: initialId, distKey: 'AZ-5', bioguideId: 'B001302', role: 'Freedom Caucus former chair' }),
      expect.objectContaining({ periodId: result.period.id, adjustment: -0.1 }),
    ]);
  });

  it('validates history parameters', async () => {
    expect((await app.inject({ url: '/v1/ratings/house/ZZ-1/history' })).statusCode).toBe(400);
    expect((await app.inject({ url: '/v1/ratings/members/nope/history' })).statusCode).toBe(400);
    expect((await app.inject({ url: '/v1/ratings/house/TX-99/history' })).json()).toEqual([]);
  });
});

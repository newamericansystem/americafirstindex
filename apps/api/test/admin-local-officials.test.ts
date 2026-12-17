import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { eq, sql } from 'drizzle-orm';
import { auditLog, localOfficials, members, ratingPeriods, ratings } from '@afi/db';
import sharp from 'sharp';
import { buildApp } from '../src/app.ts';
import { adminJwks, adminTestConfig, adminToken, bearer, multipartBody } from './helpers.ts';
import { seed } from './fixtures/boundaries.ts';

let app: FastifyInstance;
let editor: Record<string, string>;

const HEADER = 'state,county_fips,office_title,office_category,name,party,term_ends,next_election_date,website_url';

async function upload(url: string, fields: Record<string, string>, file: { data: Buffer; filename: string; type: string }) {
  const form = await multipartBody({ ...fields, file });
  return app.inject({ method: 'POST', url, headers: { ...editor, ...form.headers }, payload: form.payload });
}

beforeAll(async () => {
  app = await buildApp({ config: adminTestConfig(), logger: false, congressClient: null, adminJwks });
  editor = bearer(await adminToken());
});
afterAll(async () => {
  // Other files assert the exact public settings.
  await app.db.execute(sql`DELETE FROM site_settings WHERE key = 'boundaries.version'`);
  await app.close();
});

beforeEach(async () => {
  await app.db.execute(sql`TRUNCATE local_officials, audit_log`);
  await seed(app);
});

describe('local officials admin', () => {
  it('requires the Editor role', async () => {
    const reader = bearer(await adminToken({ roles: ['Mailer'] }));
    expect((await app.inject({ method: 'GET', url: '/v1/admin/local-officials', headers: reader })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/v1/admin/local-officials' })).statusCode).toBe(401);
  });

  it('creates, filters, edits with optimistic concurrency, publishes and archives', async () => {
    const create = (payload: object) => app.inject({ method: 'POST', url: '/v1/admin/local-officials', headers: editor, payload });
    const res = await create({ state: 'TX', countyKey: '48001', officeTitle: 'Sheriff', officeCategory: 'county', name: 'Sally Sheriff' });
    expect(res.statusCode).toBe(201);
    const sheriff = res.json();
    expect(sheriff).toMatchObject({ status: 'draft', updatedBy: 'editor@example.org' });
    await create({ state: 'TX', officeTitle: 'Governor', officeCategory: 'statewide', name: 'Gail Governor' });
    await create({ state: 'WY', countyKey: '56001', officeTitle: 'Sheriff', name: 'Wyo Sheriff' });

    // A county that isn't loaded, or is in another state, is refused.
    expect((await create({ state: 'TX', countyKey: '48999', officeTitle: 'Sheriff', name: 'X' })).statusCode).toBe(400);
    expect((await create({ state: 'TX', countyKey: '56001', officeTitle: 'Sheriff', name: 'X' })).statusCode).toBe(400);

    const list = (q: string) => app.inject({ method: 'GET', url: `/v1/admin/local-officials${q}`, headers: editor }).then((r) => r.json());
    expect((await list('?state=TX')).items.map((o: { name: string }) => o.name)).toEqual(['Gail Governor', 'Sally Sheriff']);
    expect((await list('?countyKey=48001')).items).toHaveLength(1);
    expect((await list('?state=TX&statewide=1')).items.map((o: { name: string }) => o.name)).toEqual(['Gail Governor']);
    const page1 = await list('?limit=2');
    expect(page1.items).toHaveLength(2);
    const page2 = await list(`?limit=2&cursor=${page1.nextCursor}`);
    expect(page2.items.map((o: { name: string }) => o.name)).toEqual(['Wyo Sheriff']);

    const patch = (payload: object) =>
      app.inject({ method: 'PATCH', url: `/v1/admin/local-officials/${sheriff.id}`, headers: editor, payload });
    const edited = await patch({ updatedAt: sheriff.updatedAt, party: 'Republican', termEnds: '2028-12-31' });
    expect(edited.statusCode).toBe(200);
    expect(edited.json()).toMatchObject({ party: 'Republican', termEnds: '2028-12-31' });
    const stale = await patch({ updatedAt: sheriff.updatedAt, party: 'Independent' });
    expect(stale.statusCode).toBe(409);

    const post = (action: string) => app.inject({ method: 'POST', url: `/v1/admin/local-officials/${sheriff.id}/${action}`, headers: editor });
    expect((await post('publish')).json().status).toBe('published');
    expect((await post('publish')).statusCode).toBe(409);
    expect((await post('archive')).json().status).toBe('archived');
    expect((await post('unpublish')).statusCode).toBe(409);

    const actions = (await app.db.select().from(auditLog).where(eq(auditLog.entityId, sheriff.id))).map((a) => a.action);
    expect(actions.sort()).toEqual(['local_official.archive', 'local_official.create', 'local_official.publish', 'local_official.update']);
  });

  it('stores an uploaded photo in the media container', async () => {
    const [o] = await app.db.insert(localOfficials).values({ state: 'TX', officeTitle: 'Governor', name: 'Gail' }).returning();
    const png = await sharp({ create: { width: 20, height: 20, channels: 3, background: '#c00' } }).png().toBuffer();
    const res = await upload(`/v1/admin/local-officials/${o!.id}/photo`, {}, { data: png, filename: 'gail.png', type: 'image/png' });
    expect(res.statusCode).toBe(200);
    expect(res.json().imageUrl).toMatch(/\/media\/local-officials\/[0-9a-f]+\.webp$/);
  });

  it('previews a CSV import, then creates drafts on commit', async () => {
    const csv = [
      HEADER,
      'TX,001,Sheriff,county,Sally Sheriff,Republican,2028-12-31,2028-11-07,https://example.org/s',
      'TX,,Governor,,Gail Governor,Republican,,,',
    ].join('\n');
    const file = { data: Buffer.from(csv), filename: 'officials.csv', type: 'text/csv' };
    const preview = await upload('/v1/admin/local-officials/import', {}, file);
    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toMatchObject({ committed: false, rowCount: 2 });
    expect(preview.json().rows[0]).toMatchObject({ line: 2, countyKey: '48001', officeTitle: 'Sheriff' });
    expect(await app.db.select().from(localOfficials)).toHaveLength(0);

    const committed = await upload('/v1/admin/local-officials/import', { commit: '1' }, file);
    expect(committed.statusCode).toBe(201);
    const rows = await app.db.select().from(localOfficials);
    expect(rows.map((r) => [r.name, r.status, r.officeCategory])).toEqual(
      expect.arrayContaining([
        ['Sally Sheriff', 'draft', 'county'],
        ['Gail Governor', 'draft', 'statewide'],
      ]),
    );
  });

  it('rejects a CSV with any bad line and imports nothing', async () => {
    const csv = [HEADER, 'TX,001,Sheriff,county,A,,,,', 'TX,999,Sheriff,county,B,,,,', 'TX,001,,county,C,,,,'].join('\n');
    const res = await upload('/v1/admin/local-officials/import', { commit: '1' }, { data: Buffer.from(csv), filename: 'x.csv', type: 'text/csv' });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.details.errors.map((e: { line: number }) => e.line)).toEqual([3, 4]);
    expect(await app.db.select().from(localOfficials)).toHaveLength(0);
  });
});

describe('Senate ratings import', () => {
  it('matches members by name and state and reports unmatched rows', async () => {
    await app.db.execute(sql`TRUNCATE rating_periods CASCADE`);
    await app.db.insert(members).values([
      { bioguideId: 'C001098', fullName: 'Ted Cruz', firstName: 'Rafael', lastName: 'Cruz', state: 'TX', chamber: 'senate' },
      { bioguideId: 'C001056', fullName: 'John Cornyn', firstName: 'John', lastName: 'Cornyn', state: 'TX', chamber: 'senate' },
    ]);
    const csv = 'State,Member,Final\nTX,Ted Cruz,0.9\nTX,Sen. John Cornyn,0.55\nTX,Nobody Here,0.1\n';
    const res = await upload(
      '/v1/admin/ratings/periods/import',
      { label: '2026 Senate', chamber: 'senate' },
      { data: Buffer.from(csv), filename: 'senate.csv', type: 'text/csv' },
    );
    expect(res.statusCode).toBe(201);
    const { period, preview } = res.json();
    expect(period.chamber).toBe('senate');
    expect(preview.unmatchedDistricts).toEqual(['TX-S-nobody-here']);
    const rows = await app.db.select().from(ratings).where(eq(ratings.periodId, period.id));
    expect(Object.fromEntries(rows.map((r) => [r.memberName, r.bioguideId]))).toEqual({
      'Ted Cruz': 'C001098',
      'Sen. John Cornyn': 'C001056',
      'Nobody Here': null,
    });

    const list = await app.inject({ method: 'GET', url: '/v1/admin/ratings/periods?chamber=senate', headers: editor });
    expect(list.json().items.map((p: { label: string }) => p.label)).toEqual(['2026 Senate']);
    const house = await app.inject({ method: 'GET', url: '/v1/admin/ratings/periods', headers: editor });
    expect(house.json().items).toEqual([]);

    const exported = await app.inject({ method: 'GET', url: `/v1/admin/ratings/periods/${period.id}/export.csv`, headers: editor });
    expect(exported.body.split('\n')[0]).toBe('State,Member,Role,Immigration,Economy,Social,Foreign,Aggregate,Adjustment,Final');
    expect(exported.body).toContain('TX,Ted Cruz,');
    expect(await app.db.select().from(ratingPeriods)).toHaveLength(1);
  });
});

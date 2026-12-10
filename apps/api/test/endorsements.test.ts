import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { sql } from 'drizzle-orm';
import sharp from 'sharp';
import { endorsements, members } from '@afi/db';
import { buildApp } from '../src/app.ts';
import { storageTestConfig } from './helpers.ts';

let app: FastifyInstance;

const base = { state: 'TX', electionCycle: 2026, status: 'published' as const, publishedAt: new Date() };

beforeAll(async () => {
  app = await buildApp({ config: storageTestConfig(), logger: false, congressClient: null });
  await app.db.execute(sql`TRUNCATE members, endorsements CASCADE`);

  const photo = await app.media!.uploadImage({
    buffer: await sharp({ create: { width: 1000, height: 1000, channels: 3, background: '#336699' } }).jpeg().toBuffer(),
    contentType: 'image/jpeg',
    keyPrefix: 'endorsements',
  });
  await app.db.insert(endorsements).values([
    {
      ...base,
      district: '23',
      distKey: 'TX-23',
      candidateName: 'Brandon Herrera',
      party: 'Republican',
      roleLabel: 'Candidate for U.S. House',
      bio: 'Bio text.',
      raceStatus: 'won_primary',
      photoPath: photo.path,
      photoAlt: 'Brandon Herrera',
      websiteUrl: 'https://example.org',
      sortOrder: 2,
    },
    { ...base, district: '32', distKey: 'TX-32', candidateName: 'Jace Yarbrough', sortOrder: 1 },
    { ...base, officeLevel: 'us_senate', candidateName: 'Senate Hopeful', raceStatus: 'withdrawn', sortOrder: 3 },
    { ...base, electionCycle: 2024, district: '5', distKey: 'TX-5', candidateName: 'Old Cycle' },
    { ...base, status: 'draft', publishedAt: null, district: '1', distKey: 'TX-1', candidateName: 'Draft Person' },
  ]);
  // TX-32's sitting member; TX-23 is vacant.
  await app.db.insert(members).values({
    bioguideId: 'S000001', fullName: 'Sitting Member', state: 'TX', district: 32, distKey: 'TX-32', chamber: 'house',
  });
});
afterAll(() => app.close());

describe('GET /v1/endorsements', () => {
  it('lists published endorsements, newest cycle first, then by sort order', async () => {
    const res = await app.inject({ url: '/v1/endorsements' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=300');
    expect(res.json().map((e: { name: string }) => e.name)).toEqual([
      'Jace Yarbrough',
      'Brandon Herrera',
      'Senate Hopeful',
      'Old Cycle',
    ]);

    const cycle = await app.inject({ url: '/v1/endorsements?cycle=2024' });
    expect(cycle.json().map((e: { name: string }) => e.name)).toEqual(['Old Cycle']);
    expect((await app.inject({ url: '/v1/endorsements?cycle=abc' })).statusCode).toBe(400);
  });

  it('returns the card shape with a working image URL', async () => {
    const items = (await app.inject({ url: '/v1/endorsements' })).json();
    const herrera = items.find((e: { distKey: string }) => e.distKey === 'TX-23');
    expect(herrera).toEqual({
      id: expect.any(String),
      officeLevel: 'us_house',
      state: 'TX',
      district: '23',
      distKey: 'TX-23',
      electionCycle: 2026,
      name: 'Brandon Herrera',
      party: 'Republican',
      role: 'Candidate for U.S. House',
      bio: 'Bio text.',
      status: 'won',
      raceStatus: 'won_primary',
      bioguideId: null,
      imageUrl: expect.stringMatching(/\/media\/endorsements\/[0-9a-f]{16}\.webp$/),
      photoAlt: 'Brandon Herrera',
      websiteUrl: 'https://example.org',
      donateUrl: null,
      volunteerUrl: null,
    });
    const img = await fetch(herrera.imageUrl);
    expect(img.status).toBe(200);
    expect(img.headers.get('content-type')).toBe('image/webp');

    const senate = items.find((e: { officeLevel: string }) => e.officeLevel === 'us_senate');
    expect(senate).toMatchObject({ status: null, raceStatus: 'withdrawn', bioguideId: null, imageUrl: null });
    expect(items.find((e: { distKey: string }) => e.distKey === 'TX-32')).toMatchObject({
      status: 'active',
      bioguideId: 'S000001',
    });
  });

  it('follows the seat: a new current member appears without editing the endorsement', async () => {
    const find = async () =>
      (await app.inject({ url: '/v1/endorsements' })).json().find((e: { distKey: string }) => e.distKey === 'TX-23');
    const before = await find();
    expect(before.bioguideId).toBeNull();

    await app.db.insert(members).values({
      bioguideId: 'N000001', fullName: 'New Member', state: 'TX', district: 23, distKey: 'TX-23', chamber: 'house',
    });
    const after = await find();
    expect(after.bioguideId).toBe('N000001');
    expect({ ...after, bioguideId: null }).toEqual(before);
  });

  it('allows only one published House endorsement per seat and cycle', async () => {
    await expect(
      app.db.insert(endorsements).values({ ...base, district: '32', distKey: 'TX-32', candidateName: 'Second' }),
    ).rejects.toThrow();
  });
});

import { afterAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { Jimp } from 'jimp';
import { createDb, stateLegislators } from '@afi/db';
import { downloadPhoto, isIncompleteChain, makeThumbnail, syncLegislatorPhotos, type Logger, type PhotoStore } from '../src/index.ts';

const silent: Logger = { info() {}, warn() {}, error() {} };

async function jpeg(width: number, height: number) {
  return new Jimp({ width, height, color: 0x886644ff }).getBuffer('image/jpeg', { quality: 90 });
}

function memoryStore() {
  const files = new Map<string, { body: Buffer; contentType: string }>();
  const store: PhotoStore = {
    async put(path, body, contentType) {
      files.set(path, { body, contentType });
    },
  };
  return { files, store };
}

describe('makeThumbnail', () => {
  it('shrinks a large portrait to 240×300 JPEG', async () => {
    const thumb = await makeThumbnail(await jpeg(1920, 2400));
    const img = await Jimp.fromBuffer(thumb);
    expect([img.width, img.height]).toEqual([240, 300]);
    expect(thumb.length).toBeLessThan(30_000);
  });

  it('rejects files that are not images', async () => {
    await expect(makeThumbnail(Buffer.from('<html>not found</html>'))).rejects.toThrow('not a JPEG');
  });
});

describe('downloadPhoto', () => {
  it('sends a user agent, since some legislatures refuse requests without one', async () => {
    let headers: Headers | undefined;
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      headers = new Headers(init.headers);
      return new Response(await jpeg(10, 10));
    }) as unknown as typeof fetch;
    await downloadPhoto('https://legis.example/a.jpg', fetchImpl);
    expect(headers?.get('user-agent')).toMatch(/AFI-photo-sync/);
  });

  it('accepts full-resolution camera files but not huge ones', async () => {
    const sized = (bytes: number) =>
      (async () => new Response(new Uint8Array(1), { headers: { 'content-length': String(bytes) } })) as unknown as typeof fetch;
    await expect(downloadPhoto('https://legis.example/a.jpg', sized(12_000_000))).resolves.toBeInstanceOf(Buffer);
    await expect(downloadPhoto('https://legis.example/a.jpg', sized(30_000_000))).rejects.toThrow('too large');
  });

  it('passes on errors other than an incomplete certificate chain', async () => {
    const fetchImpl = (async () => {
      throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    }) as unknown as typeof fetch;
    await expect(downloadPhoto('https://legis.example/a.jpg', fetchImpl)).rejects.toThrow('fetch failed');
  });

  it('recognises an incomplete certificate chain', () => {
    expect(isIncompleteChain(new TypeError('fetch failed', { cause: { code: 'UNABLE_TO_VERIFY_LEAF_SIGNATURE' } }))).toBe(true);
    expect(isIncompleteChain(new TypeError('fetch failed', { cause: { code: 'CERT_HAS_EXPIRED' } }))).toBe(false);
    expect(isIncompleteChain(new Error('HTTP 404'))).toBe(false);
  });
});

describe('syncLegislatorPhotos', () => {
  const { pool, db } = createDb(inject('databaseUrl'));
  afterAll(() => pool.end());

  const add = (id: string, imageUrl: string | null, extra: Partial<typeof stateLegislators.$inferInsert> = {}) =>
    db.insert(stateLegislators).values({ id, state: 'TX', chamber: 'upper', district: '1', name: id, imageUrl, ...extra });

  beforeEach(async () => {
    await db.execute(sql`TRUNCATE state_legislators`);
  });

  it('copies changed photos as thumbnails, skips unchanged ones, and retries failures later', async () => {
    const big = await jpeg(1920, 2400);
    await add('a', 'https://legis.example/a.jpg');
    await add('b', 'https://legis.example/missing.jpg');
    await add('c', null);
    await add('d', 'https://legis.example/d.jpg', { photoPath: 'legislators/old.jpg', photoSource: 'https://legis.example/d.jpg' });
    await add('e', 'https://legis.example/e.jpg', { isCurrent: false });
    const fetched: string[] = [];
    const fetchImpl = (async (url: string) => {
      fetched.push(url);
      return url.endsWith('missing.jpg') ? new Response('gone', { status: 404 }) : new Response(big);
    }) as unknown as typeof fetch;
    const { files, store } = memoryStore();
    let clock = new Date('2026-12-18T00:00:00Z');

    const first = await syncLegislatorPhotos(db, { log: silent, store, fetch: fetchImpl, now: () => clock });
    expect(first).toEqual({ copied: 1, failed: 1, remaining: 0 });
    expect(fetched.sort()).toEqual(['https://legis.example/a.jpg', 'https://legis.example/missing.jpg']);
    const [a] = await db.select().from(stateLegislators).where(eq(stateLegislators.id, 'a'));
    expect(a!.photoPath).toMatch(/^legislators\/[0-9a-f]{32}\.jpg$/);
    expect(a!.photoSource).toBe('https://legis.example/a.jpg');
    expect(files.get(a!.photoPath!)?.contentType).toBe('image/jpeg');

    // Next day: nothing is due (the failure waits a week).
    fetched.length = 0;
    clock = new Date('2026-12-19T00:00:00Z');
    expect(await syncLegislatorPhotos(db, { log: silent, store, fetch: fetchImpl, now: () => clock })).toEqual({ copied: 0, failed: 0, remaining: 0 });
    expect(fetched).toEqual([]);

    // A new URL from Open States is fetched at once; the failure is retried after a week.
    await db.update(stateLegislators).set({ imageUrl: 'https://legis.example/a2.jpg' }).where(eq(stateLegislators.id, 'a'));
    clock = new Date('2026-12-26T00:00:01Z');
    await syncLegislatorPhotos(db, { log: silent, store, fetch: fetchImpl, now: () => clock });
    expect(fetched.sort()).toEqual(['https://legis.example/a2.jpg', 'https://legis.example/missing.jpg']);
  });

  it('stops starting downloads when its time budget is spent', async () => {
    await add('a', 'https://legis.example/a.jpg');
    await add('b', 'https://legis.example/b.jpg');
    const fetchImpl = (async () => new Response(await jpeg(10, 10))) as unknown as typeof fetch;
    const { store } = memoryStore();
    const result = await syncLegislatorPhotos(db, { log: silent, store, fetch: fetchImpl, budgetMs: 0 });
    expect(result).toEqual({ copied: 0, failed: 0, remaining: 2 });
  });
});

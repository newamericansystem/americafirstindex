import { createHash } from 'node:crypto';
import { and, asc, eq, isNotNull, isNull, lt, or, sql } from 'drizzle-orm';
import { Jimp } from 'jimp';
import { stateLegislators, type Db } from '@afi/db';
import type { Logger } from './sync.ts';
import { getWithIntermediates, isIncompleteChain, missingIntermediates } from './tls-chain.ts';

/** Where thumbnails go: the public media container (content-addressed, so never overwritten with other bytes). */
export interface PhotoStore {
  put(path: string, body: Buffer, contentType: string): Promise<void>;
}

export type SyncLegislatorPhotosOptions = {
  log: Logger;
  store: PhotoStore;
  fetch?: typeof fetch;
  /** Stop starting new downloads after this long, so a first run of ~7,000 photos spreads over a few days. */
  budgetMs?: number;
  concurrency?: number;
  /** A photo that failed is tried again after this many days (or as soon as Open States lists a new URL). */
  retryAfterDays?: number;
  now?: () => Date;
};

export type SyncLegislatorPhotosResult = { copied: number; failed: number; remaining: number };

/** Displayed at 84×104 CSS px; 240×300 covers 2.5× screens. */
const THUMB = { w: 240, h: 300 };
/** Some legislatures publish full-resolution camera files (Oklahoma's Senate: 11–12 MB). */
const MAX_DOWNLOAD_BYTES = 25 * 1024 * 1024;
const DOWNLOAD_TIMEOUT_MS = 45_000;
/** Illinois and Ohio refuse requests without a browser-style user agent; this one is honest about what it is. */
const REQUEST_HEADERS = { 'user-agent': 'Mozilla/5.0 (compatible; AFI-photo-sync/1.0)', accept: 'image/*' };
const MAX_INPUT_PIXELS = 40_000_000;

/** Decodable by jimp's pure-JS codecs (the jobs bundle cannot carry native image libraries). */
function imageType(buf: Buffer): string | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 6 && buf.toString('latin1', 0, 3) === 'GIF') return 'gif';
  if (buf.length >= 2 && buf.toString('latin1', 0, 2) === 'BM') return 'bmp';
  return null;
}

/** Per run: the intermediates each host left out of its certificate chain (one lookup per host, not per photo). */
export type IntermediatesCache = Map<string, Promise<string[]>>;

export async function downloadPhoto(url: string, fetchImpl: typeof fetch = fetch, intermediates: IntermediatesCache = new Map()): Promise<Buffer> {
  let res: Response;
  try {
    res = await fetchImpl(url, { headers: REQUEST_HEADERS, signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS), redirect: 'follow' });
  } catch (err) {
    if (!isIncompleteChain(err)) throw err;
    const { hostname, port } = new URL(url);
    const key = `${hostname}:${port || 443}`;
    if (!intermediates.has(key)) intermediates.set(key, missingIntermediates(hostname, Number(port) || 443));
    const extraCa = await intermediates.get(key)!;
    return getWithIntermediates(url, { headers: REQUEST_HEADERS, timeoutMs: DOWNLOAD_TIMEOUT_MS, maxBytes: MAX_DOWNLOAD_BYTES, extraCa });
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const declared = Number(res.headers.get('content-length') ?? 0);
  if (declared > MAX_DOWNLOAD_BYTES) throw new Error(`too large (${declared} bytes)`);
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_DOWNLOAD_BYTES) throw new Error(`too large (${buf.length} bytes)`);
  return buf;
}

/** A 240×300 JPEG, cropped from the top so faces stay in frame. */
export async function makeThumbnail(input: Buffer): Promise<Buffer> {
  const type = imageType(input);
  if (!type) throw new Error('not a JPEG, PNG, GIF or BMP image');
  const img = await Jimp.fromBuffer(input);
  if (img.width * img.height > MAX_INPUT_PIXELS) throw new Error(`too many pixels (${img.width}×${img.height})`);
  img.cover({ w: THUMB.w, h: THUMB.h, align: { x: 0.5, y: 0 } });
  return img.getBuffer('image/jpeg', { quality: 80 });
}

/**
 * Daily: copies state legislators' Open States photos (hosted on each legislature's site, some 1920 px wide) into
 * the media container as small thumbnails, so pages load our ~15 KB copies under the site's own CSP. Only rows whose
 * photo URL changed are fetched; failures are retried after `retryAfterDays`.
 */
export async function syncLegislatorPhotos(db: Db, opts: SyncLegislatorPhotosOptions): Promise<SyncLegislatorPhotosResult> {
  const { log, store } = opts;
  const fetchImpl = opts.fetch ?? fetch;
  const now = opts.now ?? (() => new Date());
  const started = Date.now();
  const budgetMs = opts.budgetMs ?? 20 * 60_000;
  const retryBefore = new Date(now().getTime() - (opts.retryAfterDays ?? 7) * 86_400_000);

  const due = and(
    eq(stateLegislators.isCurrent, true),
    isNotNull(stateLegislators.imageUrl),
    sql`${stateLegislators.photoSource} IS DISTINCT FROM ${stateLegislators.imageUrl}`,
    or(isNull(stateLegislators.photoCheckedAt), lt(stateLegislators.photoCheckedAt, retryBefore)),
  );
  const rows = await db
    .select({ id: stateLegislators.id, imageUrl: stateLegislators.imageUrl })
    .from(stateLegislators)
    .where(due)
    .orderBy(asc(stateLegislators.photoCheckedAt), asc(stateLegislators.id));

  const result: SyncLegislatorPhotosResult = { copied: 0, failed: 0, remaining: 0 };
  const failures: string[] = [];
  const intermediates: IntermediatesCache = new Map();
  let next = 0;
  const worker = async () => {
    while (next < rows.length && Date.now() - started < budgetMs) {
      const row = rows[next++]!;
      const url = row.imageUrl!;
      try {
        const thumb = await makeThumbnail(await downloadPhoto(url, fetchImpl, intermediates));
        const path = `legislators/${createHash('sha256').update(thumb).digest('hex').slice(0, 32)}.jpg`;
        await store.put(path, thumb, 'image/jpeg');
        await db
          .update(stateLegislators)
          .set({ photoPath: path, photoSource: url, photoCheckedAt: now() })
          .where(eq(stateLegislators.id, row.id));
        result.copied++;
      } catch (err) {
        // Keep any earlier thumbnail: it is still the same person.
        await db.update(stateLegislators).set({ photoCheckedAt: now() }).where(eq(stateLegislators.id, row.id));
        result.failed++;
        if (failures.length < 25) failures.push(`${url}: ${(err as Error).message}`);
      }
    }
  };
  await Promise.all(Array.from({ length: opts.concurrency ?? 6 }, worker));
  result.remaining = rows.length - next;
  if (failures.length) log.warn('legislator photos that could not be copied', { count: result.failed, examples: failures });
  return result;
}

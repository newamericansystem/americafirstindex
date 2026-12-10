import { describe, expect, it } from 'vitest';
import sharp from 'sharp';
import { BlobServiceClient } from '@azure/storage-blob';
import { inject } from 'vitest';
import { createMediaService, detectImageType, MAX_IMAGE_BYTES } from '../src/services/media.ts';

const connectionString = inject('azuriteConnectionString');
const media = createMediaService({ AZURE_STORAGE_CONNECTION_STRING: connectionString })!;

const image = (format: 'jpeg' | 'png' | 'webp', width = 1600, height = 900) =>
  sharp({ create: { width, height, channels: 3, background: { r: 200, g: 40, b: 40 } } })
    .toFormat(format)
    .toBuffer();

describe('detectImageType', () => {
  it('recognizes JPEG, PNG, and WebP by content', async () => {
    expect(detectImageType(await image('jpeg', 10, 10))).toBe('image/jpeg');
    expect(detectImageType(await image('png', 10, 10))).toBe('image/png');
    expect(detectImageType(await image('webp', 10, 10))).toBe('image/webp');
    expect(detectImageType(Buffer.from('GIF89a........'))).toBeNull();
  });
});

describe('media service (Azurite)', () => {
  it('stores a resized, metadata-free WebP at a content-addressed path', async () => {
    const input = await sharp(await image('jpeg')).withMetadata({ exif: { IFD0: { Copyright: 'secret' } } }).toBuffer();
    const { path, url } = await media.uploadImage({ buffer: input, contentType: 'image/jpeg', keyPrefix: 'endorsements' });
    expect(path).toMatch(/^endorsements\/[0-9a-f]{16}\.webp$/);
    expect(url).toBe(`${media.baseUrl}/${path}`);

    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/webp');
    expect(res.headers.get('cache-control')).toBe('public, max-age=31536000, immutable');
    const meta = await sharp(Buffer.from(await res.arrayBuffer())).metadata();
    expect(meta).toMatchObject({ format: 'webp', width: 800, height: 450 });
    expect(meta.exif).toBeUndefined();

    const again = await media.uploadImage({ buffer: input, contentType: 'image/jpeg', keyPrefix: 'endorsements' });
    expect(again.path).toBe(path);
  });

  it('does not enlarge small images', async () => {
    const { url } = await media.uploadImage({ buffer: await image('png', 300, 200), contentType: 'image/png', keyPrefix: 'test' });
    const meta = await sharp(Buffer.from(await (await fetch(url)).arrayBuffer())).metadata();
    expect(meta).toMatchObject({ width: 300, height: 200 });
  });

  it.each([
    ['an unsupported type', async () => ({ buffer: Buffer.from('GIF89a'), contentType: 'image/gif' }), 415],
    ['content that does not match the declared type', async () => ({ buffer: await image('png', 10, 10), contentType: 'image/jpeg' }), 415],
    ['a renamed non-image', async () => ({ buffer: Buffer.from('<svg></svg>'), contentType: 'image/png' }), 415],
    ['a truncated image', async () => ({ buffer: (await image('jpeg')).subarray(0, 200), contentType: 'image/jpeg' }), 422],
    ['an oversized file', async () => ({ buffer: Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(MAX_IMAGE_BYTES)]), contentType: 'image/jpeg' }), 413],
  ])('rejects %s', async (_name, make, statusCode) => {
    const input = await make();
    await expect(media.uploadImage({ ...input, keyPrefix: 'test' })).rejects.toMatchObject({ statusCode });
  });

  it('rejects unsafe key prefixes', async () => {
    const buffer = await image('png', 10, 10);
    await expect(media.uploadImage({ buffer, contentType: 'image/png', keyPrefix: '../x' })).rejects.toThrow(/prefix/);
  });

  it('keeps uploads private', async () => {
    await media.putUpload({ path: 'test/private.csv', body: 'a,b\n', contentType: 'text/csv' });
    expect((await media.getUpload('test/private.csv')).toString()).toBe('a,b\n');
    const container = BlobServiceClient.fromConnectionString(connectionString).getContainerClient('uploads');
    const res = await fetch(container.getBlockBlobClient('test/private.csv').url);
    expect(res.status).toBeGreaterThanOrEqual(400);
  });
});

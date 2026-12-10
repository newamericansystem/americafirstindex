import { createHash } from 'node:crypto';
import { DefaultAzureCredential } from '@azure/identity';
import { BlobServiceClient, type ContainerClient } from '@azure/storage-blob';
import sharp from 'sharp';
import type { Config } from '../config.ts';
import { HttpError } from '../lib/http-errors.ts';

export type MediaConfig = Pick<Config, 'STORAGE_ACCOUNT_NAME' | 'AZURE_STORAGE_CONNECTION_STRING' | 'MEDIA_BASE_URL'>;

export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_INPUT_PIXELS = 50_000_000;
const IMAGE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
const KEY_PREFIX = /^[a-z0-9][a-z0-9_-]*(\/[a-z0-9][a-z0-9_-]*)*$/;

type ImageType = 'image/jpeg' | 'image/png' | 'image/webp';

export interface MediaService {
  /** Public base URL of the media container, without a trailing slash. */
  readonly baseUrl: string;
  urlFor(path: string): string;
  /** Validates, normalizes to WebP (≤ 800×800, no metadata), and stores under a content-addressed path. */
  uploadImage(input: { buffer: Buffer; contentType: string; keyPrefix: string }): Promise<{ path: string; url: string }>;
  /** Stores a file in the private uploads container. */
  putUpload(input: { path: string; body: Buffer | string; contentType: string }): Promise<void>;
  getUpload(path: string): Promise<Buffer>;
}

/** Identifies JPEG, PNG, and WebP by their magic bytes. */
export function detectImageType(buf: Buffer): ImageType | null {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return 'image/png';
  }
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return null;
}

export async function processImage(buffer: Buffer, contentType: string): Promise<Buffer> {
  const declared = contentType.split(';')[0]!.trim().toLowerCase();
  if (!['image/jpeg', 'image/png', 'image/webp'].includes(declared)) {
    throw new HttpError(415, 'unsupported_media_type', 'Images must be JPEG, PNG, or WebP');
  }
  if (buffer.length > MAX_IMAGE_BYTES) {
    throw new HttpError(413, 'payload_too_large', 'Images must be 8 MB or smaller');
  }
  if (detectImageType(buffer) !== declared) {
    throw new HttpError(415, 'unsupported_media_type', `File content is not a valid ${declared} image`);
  }
  try {
    return await sharp(buffer, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .resize(800, 800, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 82 })
      .toBuffer();
  } catch {
    throw new HttpError(422, 'invalid_image', 'The image could not be read');
  }
}

/** Azurite locally (connection string), managed identity / Azure CLI login in Azure. Null when neither is configured. */
export function createMediaService(config: MediaConfig): MediaService | null {
  let service: BlobServiceClient;
  const local = Boolean(config.AZURE_STORAGE_CONNECTION_STRING);
  if (config.AZURE_STORAGE_CONNECTION_STRING) {
    service = BlobServiceClient.fromConnectionString(config.AZURE_STORAGE_CONNECTION_STRING);
  } else if (config.STORAGE_ACCOUNT_NAME) {
    service = new BlobServiceClient(
      `https://${config.STORAGE_ACCOUNT_NAME}.blob.core.windows.net`,
      new DefaultAzureCredential(),
    );
  } else {
    return null;
  }

  const media = service.getContainerClient('media');
  const uploads = service.getContainerClient('uploads');
  const baseUrl = (config.MEDIA_BASE_URL ?? media.url).replace(/\/+$/, '');

  // Bicep creates the containers in Azure; Azurite starts empty.
  let ready: Promise<void> | null = null;
  const ensureContainers = (): Promise<void> => {
    if (!local) return Promise.resolve();
    ready ??= Promise.all([
      media.createIfNotExists({ access: 'blob' }),
      uploads.createIfNotExists(),
    ]).then(
      () => undefined,
      (err) => {
        ready = null;
        throw err;
      },
    );
    return ready;
  };

  const upload = async (container: ContainerClient, path: string, body: Buffer, contentType: string, cacheControl?: string) => {
    await ensureContainers();
    await container.getBlockBlobClient(path).uploadData(body, {
      blobHTTPHeaders: { blobContentType: contentType, ...(cacheControl ? { blobCacheControl: cacheControl } : {}) },
    });
  };

  const urlFor = (path: string) => `${baseUrl}/${path}`;

  return {
    baseUrl,
    urlFor,
    async uploadImage({ buffer, contentType, keyPrefix }) {
      if (!KEY_PREFIX.test(keyPrefix)) throw new Error(`Invalid media key prefix: ${keyPrefix}`);
      const output = await processImage(buffer, contentType);
      const hash = createHash('sha256').update(output).digest('hex').slice(0, 16);
      const path = `${keyPrefix}/${hash}.webp`;
      await upload(media, path, output, 'image/webp', IMAGE_CACHE_CONTROL);
      return { path, url: urlFor(path) };
    },
    async putUpload({ path, body, contentType }) {
      await upload(uploads, path, typeof body === 'string' ? Buffer.from(body, 'utf8') : body, contentType);
    },
    async getUpload(path) {
      await ensureContainers();
      return uploads.getBlockBlobClient(path).downloadToBuffer();
    },
  };
}

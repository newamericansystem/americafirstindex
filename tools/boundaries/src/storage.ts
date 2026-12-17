import { DefaultAzureCredential } from '@azure/identity';
import { BlobServiceClient, type ContainerClient } from '@azure/storage-blob';

export const IMMUTABLE = 'public, max-age=31536000, immutable';
export const PMTILES_TYPE = 'application/vnd.pmtiles';

export type Media = {
  container: ContainerClient;
  service: BlobServiceClient;
  /** Public base URL of the media container, without a trailing slash. */
  baseUrl: string;
  local: boolean;
};

/**
 * The public `media` container: Azurite locally (AZURE_STORAGE_CONNECTION_STRING), the storage account with the
 * signed-in identity in Azure (STORAGE_ACCOUNT_NAME; ops.yml signs in as the GitHub deploy identity).
 */
export async function mediaContainer(env: NodeJS.ProcessEnv = process.env): Promise<Media> {
  let service: BlobServiceClient;
  const local = Boolean(env.AZURE_STORAGE_CONNECTION_STRING);
  if (env.AZURE_STORAGE_CONNECTION_STRING) {
    service = BlobServiceClient.fromConnectionString(env.AZURE_STORAGE_CONNECTION_STRING);
  } else if (env.STORAGE_ACCOUNT_NAME) {
    service = new BlobServiceClient(`https://${env.STORAGE_ACCOUNT_NAME}.blob.core.windows.net`, new DefaultAzureCredential());
  } else {
    throw new Error('Set AZURE_STORAGE_CONNECTION_STRING (Azurite) or STORAGE_ACCOUNT_NAME');
  }
  const container = service.getContainerClient('media');
  // Bicep creates the container in Azure; Azurite starts empty.
  if (local) await container.createIfNotExists({ access: 'blob' });
  const baseUrl = (env.MEDIA_BASE_URL ?? container.url).replace(/\/+$/, '');
  return { container, service, baseUrl, local };
}

/** Azurite only: lets the local web app read PMTiles with range requests (Azure's CORS rule is set in Bicep). */
export async function allowLocalRangeRequests(media: Media, origin = process.env.PUBLIC_WEB_ORIGIN || 'http://localhost:5173') {
  if (!media.local) return;
  const props = await media.service.getProperties();
  const rules = (props.cors ?? []).filter((r) => r.allowedOrigins !== origin);
  rules.push({
    allowedOrigins: origin,
    allowedMethods: 'GET,HEAD',
    allowedHeaders: 'range,if-match,if-none-match',
    exposedHeaders: 'content-length,content-range,etag,accept-ranges',
    maxAgeInSeconds: 3600,
  });
  await media.service.setProperties({ cors: rules });
}

export async function uploadFileIfMissing(
  media: Media,
  path: string,
  file: string,
  contentType: string,
): Promise<{ uploaded: boolean; url: string }> {
  const blob = media.container.getBlockBlobClient(path);
  const url = `${media.baseUrl}/${path}`;
  if (await blob.exists()) return { uploaded: false, url };
  await blob.uploadFile(file, {
    blobHTTPHeaders: { blobContentType: contentType, blobCacheControl: IMMUTABLE },
    concurrency: 8,
  });
  return { uploaded: true, url };
}

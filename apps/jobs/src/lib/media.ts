import { DefaultAzureCredential } from '@azure/identity';
import { BlobServiceClient } from '@azure/storage-blob';
import type { PhotoStore } from '@afi/openstates';

/**
 * The public `media` container: Azurite locally (AZURE_STORAGE_CONNECTION_STRING), else the storage account by
 * managed identity (STORAGE_ACCOUNT_NAME, falling back to the Functions host's own account, which is the same one).
 * Null when neither is set.
 */
export function mediaStore(): PhotoStore | null {
  const conn = process.env.AZURE_STORAGE_CONNECTION_STRING;
  const account = process.env.STORAGE_ACCOUNT_NAME || process.env.AzureWebJobsStorage__accountName;
  let service: BlobServiceClient;
  if (conn) service = BlobServiceClient.fromConnectionString(conn);
  else if (account) service = new BlobServiceClient(`https://${account}.blob.core.windows.net`, new DefaultAzureCredential());
  else return null;
  const media = service.getContainerClient('media');
  let ready: Promise<unknown> | null = null;
  return {
    async put(path, body, contentType) {
      // Bicep creates the container in Azure; Azurite starts empty.
      if (conn) await (ready ??= media.createIfNotExists({ access: 'blob' }));
      await media.getBlockBlobClient(path).uploadData(body, {
        blobHTTPHeaders: { blobContentType: contentType, blobCacheControl: 'public, max-age=31536000, immutable' },
      });
    },
  };
}

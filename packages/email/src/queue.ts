import { DefaultAzureCredential } from '@azure/identity';
import { QueueClient } from '@azure/storage-queue';

export const EMAIL_QUEUE = 'email-outbound';

/** Where producers put message ids for the `sendEmail` function. */
export interface EmailQueue {
  send(ids: string[]): Promise<void>;
}

/** Keeps ids in memory; for tests and the local CLI's dry runs. */
export class MemoryEmailQueue implements EmailQueue {
  readonly ids: string[] = [];
  async send(ids: string[]) {
    this.ids.push(...ids);
  }
}

async function mapLimit<T>(items: T[], limit: number, fn: (item: T) => Promise<unknown>) {
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) await fn(items[next++]!);
  });
  await Promise.all(workers);
}

/**
 * The `email-outbound` Storage queue. Messages are base64 JSON `{ "id": "<uuid>" }`, the Functions queue trigger's
 * default encoding. Azurite (local) uses a connection string and creates the queue; Azure uses managed identity and
 * the queue Bicep created. Null when no storage is configured.
 */
export function createEmailQueue(env: { STORAGE_ACCOUNT_NAME?: string; AZURE_STORAGE_CONNECTION_STRING?: string }): EmailQueue | null {
  let client: QueueClient;
  let local = false;
  if (env.AZURE_STORAGE_CONNECTION_STRING) {
    client = new QueueClient(env.AZURE_STORAGE_CONNECTION_STRING, EMAIL_QUEUE);
    local = true;
  } else if (env.STORAGE_ACCOUNT_NAME) {
    client = new QueueClient(`https://${env.STORAGE_ACCOUNT_NAME}.queue.core.windows.net/${EMAIL_QUEUE}`, new DefaultAzureCredential());
  } else {
    return null;
  }
  let ready: Promise<unknown> | null = null;
  return {
    async send(ids) {
      if (local) await (ready ??= client.createIfNotExists());
      await mapLimit(ids, 16, (id) => client.sendMessage(Buffer.from(JSON.stringify({ id })).toString('base64')));
    },
  };
}

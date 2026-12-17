import { DefaultAzureCredential } from '@azure/identity';
import { QueueClient } from '@azure/storage-queue';
import type { Config } from '../config.ts';

export const MAINTENANCE_QUEUE = 'maintenance';

export type MaintenanceTask = 'reresolveUsers';

export interface MaintenanceQueue {
  enqueue(task: MaintenanceTask): Promise<void>;
}

/**
 * The `maintenance` Storage queue read by the jobs app. Messages are base64 JSON, the Functions queue trigger's
 * default encoding. Null when no storage is configured.
 */
export function createMaintenanceQueue(
  config: Pick<Config, 'STORAGE_ACCOUNT_NAME' | 'AZURE_STORAGE_CONNECTION_STRING'>,
): MaintenanceQueue | null {
  let client: QueueClient;
  let local = false;
  if (config.AZURE_STORAGE_CONNECTION_STRING) {
    client = new QueueClient(config.AZURE_STORAGE_CONNECTION_STRING, MAINTENANCE_QUEUE);
    local = true;
  } else if (config.STORAGE_ACCOUNT_NAME) {
    client = new QueueClient(
      `https://${config.STORAGE_ACCOUNT_NAME}.queue.core.windows.net/${MAINTENANCE_QUEUE}`,
      new DefaultAzureCredential(),
    );
  } else {
    return null;
  }
  let ready: Promise<unknown> | null = null;
  return {
    async enqueue(task) {
      // Bicep creates the queue in Azure; Azurite starts empty.
      if (local) await (ready ??= client.createIfNotExists());
      await client.sendMessage(Buffer.from(JSON.stringify({ task })).toString('base64'));
    },
  };
}

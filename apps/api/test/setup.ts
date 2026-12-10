import type { TestProject } from 'vitest/node';
import { AzuriteContainer, type StartedAzuriteContainer } from '@testcontainers/azurite';
import { setup as setupDb, teardown as teardownDb } from '@afi/db/testing';

declare module 'vitest' {
  export interface ProvidedContext {
    azuriteConnectionString: string;
  }
}

let azurite: StartedAzuriteContainer | undefined;

/** PostGIS from @afi/db plus Azurite (or TEST_AZURITE_CONNECTION_STRING) for the media service. */
export async function setup(project: TestProject) {
  const startAzurite = async () => {
    if (process.env.TEST_AZURITE_CONNECTION_STRING) return process.env.TEST_AZURITE_CONNECTION_STRING;
    azurite = await new AzuriteContainer('mcr.microsoft.com/azure-storage/azurite')
      .withInMemoryPersistence()
      .withSkipApiVersionCheck()
      .start();
    return azurite.getConnectionString();
  };
  const [, connectionString] = await Promise.all([setupDb(project), startAzurite()]);
  project.provide('azuriteConnectionString', connectionString);
}

export async function teardown() {
  await Promise.all([teardownDb(), azurite?.stop()]);
}

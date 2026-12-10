import type { TestProject } from 'vitest/node';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { runMigrations, sourceMigrationsFolder } from './migrate.ts';

declare module 'vitest' {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

let container: StartedPostgreSqlContainer | undefined;

/** Vitest global setup: starts PostGIS (or uses TEST_DATABASE_URL), migrates, and provides `databaseUrl`. */
export async function setup(project: TestProject) {
  let url = process.env.TEST_DATABASE_URL;
  if (!url) {
    container = await new PostgreSqlContainer('postgis/postgis:16-3.4')
      .withDatabase('afi')
      .withUsername('afi')
      .withPassword('afi')
      .start();
    url = container.getConnectionUri();
  }
  await runMigrations(url, sourceMigrationsFolder);
  project.provide('databaseUrl', url);
}

export async function teardown() {
  await container?.stop();
}

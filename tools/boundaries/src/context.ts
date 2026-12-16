import { fileURLToPath } from 'node:url';
import pg from 'pg';

export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

export type Log = (message: string) => void;

/** Shared by every command; tests point the paths at fixtures. */
export type Context = {
  pool: pg.Pool;
  manifestPath: string;
  /** Download cache and scratch space (gitignored). */
  rawDir: string;
  log: Log;
};

export function defaultContext(databaseUrl: string, manifestPath = `${REPO_ROOT}data/boundaries/sources.json`): Context {
  return {
    pool: new pg.Pool({ connectionString: databaseUrl, max: 4 }),
    manifestPath,
    rawDir: `${REPO_ROOT}data/raw`,
    log: (m) => console.log(m),
  };
}

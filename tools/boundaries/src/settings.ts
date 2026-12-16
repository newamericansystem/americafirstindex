import { createHash } from 'node:crypto';
import type pg from 'pg';

type Queryable = Pick<pg.PoolClient, 'query'>;

export async function getSetting<T>(db: Queryable, key: string): Promise<T | null> {
  const { rows } = await db.query<{ value: T }>('SELECT value FROM site_settings WHERE key = $1', [key]);
  return rows[0]?.value ?? null;
}

export async function putSetting(db: Queryable, key: string, value: unknown, isPublic: boolean) {
  await db.query(
    `INSERT INTO site_settings (key, value, is_public, updated_by) VALUES ($1, $2::jsonb, $3, 'boundaries-tool')
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, is_public = EXCLUDED.is_public,
       updated_by = EXCLUDED.updated_by, updated_at = now()`,
    [key, JSON.stringify(value), isPublic],
  );
}

/** Private registry of loaded input files: `type|state|source|file` (state `*` for national files) → sha256. */
export const LOADED_FILES_KEY = 'boundaries.loaded';
export const VERSION_KEY = 'boundaries.version';

export function boundariesVersion(loaded: Record<string, string>) {
  const lines = Object.entries(loaded)
    .map(([k, sha]) => `${k}=${sha}`)
    .sort();
  return createHash('sha256').update(lines.join('\n')).digest('hex').slice(0, 12);
}

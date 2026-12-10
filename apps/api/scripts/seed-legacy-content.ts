/**
 * One-time import of the pre-database ratings CSV. Idempotent: does nothing once a House period exists.
 * Endorsements have no legacy content (they were wiped in step 4); staff create them in the admin panel.
 *
 * Env: DATABASE_URL, plus STORAGE_ACCOUNT_NAME (Azure) or AZURE_STORAGE_CONNECTION_STRING (Azurite).
 */
import { readFile } from 'node:fs/promises';
import { eq } from 'drizzle-orm';
import { createDb, ratingPeriods } from '@afi/db';
import { createMediaService } from '../src/services/media.ts';
import { createRatingsService } from '../src/services/ratings.ts';

const SEED_CSV = new URL('../../../data/seed/ratings/house-initial.csv', import.meta.url);
const LABEL = 'Initial ratings';
const actor = { type: 'system' as const, id: 'seed-legacy' };

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}
const env = (name: string) => process.env[name] || undefined;
const media = createMediaService({
  STORAGE_ACCOUNT_NAME: env('STORAGE_ACCOUNT_NAME'),
  AZURE_STORAGE_CONNECTION_STRING: env('AZURE_STORAGE_CONNECTION_STRING'),
  MEDIA_BASE_URL: env('MEDIA_BASE_URL'),
});
if (!media) {
  console.error('Set STORAGE_ACCOUNT_NAME or AZURE_STORAGE_CONNECTION_STRING so the source CSV can be archived');
  process.exit(1);
}

const { pool, db } = createDb(url, { max: 2 });
const service = createRatingsService({ db, media });

try {
  console.log('endorsements: nothing to seed (wiped in step 4)');

  const periods = await service.listPeriods('house');
  const initialDraft = periods.find((p) => p.label === LABEL && p.status === 'draft');
  if (periods.some((p) => p.status === 'published')) {
    console.log(`ratings: skipped, ${periods.length} House period(s) already exist`);
  } else if (initialDraft) {
    // A previous run imported but stopped before publishing.
    await service.publishPeriod(initialDraft.id, actor);
    console.log(`ratings: published existing draft "${LABEL}" (${initialDraft.id})`);
  } else if (periods.length > 0) {
    console.log(`ratings: skipped, ${periods.length} unpublished House period(s) exist; publish one from the admin panel`);
  } else {
    const text = await readFile(SEED_CSV, 'utf8');
    const result = await service.importRatingsCsv({ text, filename: 'house-initial.csv', label: LABEL, actor });
    if (!result.ok) {
      for (const e of result.errors) console.error(`  line ${e.line}: ${e.message}`);
      throw new Error(`seed CSV has ${result.errors.length} error(s)`);
    }
    await service.publishPeriod(result.period.id, actor);
    const [period] = await db.select().from(ratingPeriods).where(eq(ratingPeriods.id, result.period.id));
    const { rowCount, unmatchedDistricts } = result.preview;
    console.log(`ratings: imported and published "${LABEL}" (${period!.id})`);
    console.log(`  rows: ${rowCount}; source: uploads/${period!.sourceBlobPath}`);
    console.log(
      `  districts without a current member: ${unmatchedDistricts.length}` +
        (unmatchedDistricts.length ? ` (${unmatchedDistricts.join(', ')})` : ''),
    );
  }
} catch (err) {
  console.error('seed failed:', err);
  process.exitCode = 1;
} finally {
  await pool.end();
}

/**
 * Seeds PLACEHOLDER Terms of Service and Privacy Policy pages (public site settings `page.terms` and `page.privacy`)
 * for local and dev only, so /terms, /privacy, and the sign-up consent links work before the real text exists.
 * Refuses to run when APP_ENV=prod. Never overwrites existing pages.
 *
 *   npm run seed:placeholder-policies -w @afi/api
 */
import { sql } from 'drizzle-orm';
import { createDb } from '@afi/db';

const PLACEHOLDER_NOTE =
  '> **PLACEHOLDER — not legal text.** This page exists only so the sign-up flow can be tested in local and dev. ' +
  'The real text will replace it before launch.';

const PAGES: Record<string, string> = {
  'page.terms': `# Terms of Service\n\n${PLACEHOLDER_NOTE}\n\nVersion: placeholder (dev).\n`,
  'page.privacy': `# Privacy Policy\n\n${PLACEHOLDER_NOTE}\n\nVersion: placeholder (dev).\n`,
};

if (process.env.APP_ENV === 'prod') {
  console.error('Refusing to seed placeholder policies in prod: they are not legal text.');
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}

const { pool, db } = createDb(url, { max: 1 });
try {
  for (const [key, markdown] of Object.entries(PAGES)) {
    const { rowCount } = await db.execute(sql`
      INSERT INTO site_settings (key, value, is_public) VALUES (${key}, ${JSON.stringify({ markdown })}::jsonb, true)
      ON CONFLICT (key) DO NOTHING`);
    console.log(`${key}: ${rowCount ? 'seeded placeholder' : 'already set; left unchanged'}`);
  }
} catch (err) {
  console.error('seed failed:', err);
  process.exitCode = 1;
} finally {
  await pool.end();
}

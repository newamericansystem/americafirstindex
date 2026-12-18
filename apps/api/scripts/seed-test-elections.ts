/**
 * Seeds clearly fake "TEST" elections with dates relative to today, for local and dev only, so the Upcoming
 * Elections section, .ics files and reminder emails can be exercised. Never real dates: the agent rule is that
 * election dates come only from staff. Runs only when APP_ENV is local or dev. Re-running replaces earlier TEST rows.
 *
 *   npm run seed:test-elections -w @afi/api -- TX        (default TX; "all" for every state)
 */
import { sql } from 'drizzle-orm';
import { createDb, electionDeadlines, elections } from '@afi/db';
import { addDays, STATE_NAMES } from '@afi/shared';

// Fake published elections send real reminder emails, so run only where APP_ENV says local or dev; an unset
// APP_ENV with a prod DATABASE_URL must not get through.
if (process.env.APP_ENV !== 'local' && process.env.APP_ENV !== 'dev') {
  console.error(`Refusing to seed TEST elections: APP_ENV must be "local" or "dev" (got ${process.env.APP_ENV ?? 'unset'}).`);
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set');
  process.exit(1);
}
const arg = (process.argv[2] ?? 'TX').toUpperCase();
const states = arg === 'ALL' ? Object.keys(STATE_NAMES) : arg.split(',').filter((s) => s in STATE_NAMES);
if (!states.length) {
  console.error(`Unknown state: ${arg}`);
  process.exit(1);
}

const today = new Date().toLocaleDateString('en-CA');
const { pool, db } = createDb(url, { max: 1 });
try {
  await db.transaction(async (tx) => {
    await tx.delete(elections).where(sql`${elections.name} LIKE 'TEST %' AND ${elections.state} IN ${states}`);
    for (const state of states) {
      const [e] = await tx
        .insert(elections)
        .values({
          state,
          name: 'TEST Primary Election (fake dates)',
          kind: 'primary',
          electionDate: addDays(today, 21),
          cycle: Number(addDays(today, 21).slice(0, 4)),
          description: 'Test data for development. These dates are not real.',
          sourceUrl: 'https://example.org/test-data',
          status: 'published',
          updatedBy: 'seed:test-elections',
        })
        .returning();
      await tx.insert(electionDeadlines).values([
        { electionId: e!.id, kind: 'registration', date: addDays(today, 3), timeNote: 'TEST: postmarked by' },
        { electionId: e!.id, kind: 'absentee_request', date: addDays(today, 7) },
        { electionId: e!.id, kind: 'early_voting_start', date: addDays(today, 10) },
        { electionId: e!.id, kind: 'election_day', date: addDays(today, 21), timeNote: 'TEST: polls 7 a.m. to 7 p.m.' },
      ]);
    }
  });
  console.log(`Seeded TEST elections for ${states.join(', ')} (registration deadline ${addDays(today, 3)}).`);
} catch (err) {
  console.error('seed failed:', err);
  process.exitCode = 1;
} finally {
  await pool.end();
}

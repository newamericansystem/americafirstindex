// Runs a job handler locally: npm run job -w @afi/jobs -- syncMembers
import { existsSync, readFileSync } from 'node:fs';
import { toLogger } from './lib/congress.ts';
import { closeDb } from './lib/db.ts';
import { tasks, type TaskName } from './tasks.ts';

// npm runs workspace scripts from the workspace folder, where local.settings.json lives.
if (existsSync('local.settings.json')) {
  const { Values = {} } = JSON.parse(readFileSync('local.settings.json', 'utf8'));
  for (const [k, v] of Object.entries<string>(Values)) process.env[k] ??= v;
}

async function main(name: string | undefined) {
  if (!name || !(name in tasks)) {
    console.error(`usage: npm run job -w @afi/jobs -- <${Object.keys(tasks).join('|')}>`);
    process.exitCode = 2;
    return;
  }
  try {
    await tasks[name as TaskName](toLogger(console));
  } catch (err) {
    console.error(`${name} failed:`, (err as Error).message);
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}

void main(process.argv[2]);

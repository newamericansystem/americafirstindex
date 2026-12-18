import { and, asc, eq, gte, inArray } from 'drizzle-orm';
import { electionDeadlines, elections, siteSettings, type Db } from '@afi/db';
import { DEADLINE_KINDS, DEADLINE_LABELS, DEFAULT_VOTER_INFO_URL, electionAppliesTo, type DeadlineKind } from '@afi/shared';

type Election = typeof elections.$inferSelect;
type Deadline = typeof electionDeadlines.$inferSelect;

const deadlineOrder = (a: Deadline, b: Deadline) =>
  a.date.localeCompare(b.date) || DEADLINE_KINDS.indexOf(a.kind as DeadlineKind) - DEADLINE_KINDS.indexOf(b.kind as DeadlineKind);

export const deadlineResponse = (d: Deadline) => ({
  id: d.id,
  kind: d.kind,
  label: DEADLINE_LABELS[d.kind as DeadlineKind],
  date: d.date,
  timeNote: d.timeNote,
  notes: d.notes,
});

/** Public shape: no staff fields (sourceUrl, updatedBy, status). */
export function publicElection(e: Election, deadlines: Deadline[], voterInfoUrls: Record<string, string>) {
  return {
    id: e.id,
    state: e.state,
    name: e.name,
    kind: e.kind,
    electionDate: e.electionDate,
    cycle: e.cycle,
    scope: e.scope,
    description: e.description,
    voterInfoUrl: e.infoUrl || voterInfoUrls[e.state] || DEFAULT_VOTER_INFO_URL,
    deadlines: [...deadlines].sort(deadlineOrder).map(deadlineResponse),
  };
}

export async function voterInfoUrls(db: Db): Promise<Record<string, string>> {
  const [row] = await db.select({ value: siteSettings.value }).from(siteSettings).where(eq(siteSettings.key, 'states.voterInfoUrls')).limit(1);
  const value = row?.value;
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, string>) : {};
}

export async function deadlinesFor(db: Db, ids: string[]) {
  const byElection = new Map<string, Deadline[]>();
  if (!ids.length) return byElection;
  const rows = await db.select().from(electionDeadlines).where(inArray(electionDeadlines.electionId, ids));
  for (const d of rows) byElection.set(d.electionId, [...(byElection.get(d.electionId) ?? []), d]);
  return byElection;
}

/**
 * Published elections in a state on or after `from` (YYYY-MM-DD), soonest first. With `userKeys`, district-scoped
 * elections are kept only when one of their boundary keys is the user's; without, all are returned.
 */
export async function upcomingElections(db: Db, state: string, from: string, userKeys?: (string | null | undefined)[]) {
  const rows = await db
    .select()
    .from(elections)
    .where(and(eq(elections.state, state), eq(elections.status, 'published'), gte(elections.electionDate, from)))
    .orderBy(asc(elections.electionDate), asc(elections.name))
    .limit(20);
  const kept = userKeys ? rows.filter((e) => electionAppliesTo(e, userKeys)) : rows;
  const [deadlines, urls] = await Promise.all([deadlinesFor(db, kept.map((e) => e.id)), voterInfoUrls(db)]);
  return kept.map((e) => publicElection(e, deadlines.get(e.id) ?? [], urls));
}

/** Today's date in Hawaii, the last US state to reach midnight, so an election stays "upcoming" through its own day everywhere. */
export function todayYmd(now = new Date()) {
  return now.toLocaleDateString('en-CA', { timeZone: 'Pacific/Honolulu' });
}

// ---- iCalendar (RFC 5545) ----

/** Escape TEXT values: backslash, semicolon, comma, newline. */
export const icsEscape = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

/** Fold lines longer than 75 octets: CRLF followed by a single space, never splitting a UTF-8 character. */
export function icsFold(line: string) {
  const out: string[] = [];
  let cur = '';
  let bytes = 0;
  for (const ch of line) {
    const n = Buffer.byteLength(ch);
    if (bytes + n > (out.length ? 74 : 75)) {
      out.push(cur);
      cur = '';
      bytes = 0;
    }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join('\r\n ');
}

const icsDate = (ymd: string) => ymd.replace(/-/g, '');
const stamp = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** One all-day VEVENT per deadline; UIDs are stable so re-importing updates rather than duplicates. */
export function buildIcs(e: ReturnType<typeof publicElection>, { host, now = new Date() }: { host: string; now?: Date }) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//America First Index//Elections//EN`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', `X-WR-CALNAME:${icsEscape(e.name)}`];
  for (const d of e.deadlines) {
    const end = new Date(`${d.date}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    const summary = d.kind === 'election_day' ? `${e.name}: Election Day` : `${d.label} (${e.name})`;
    const description = [d.timeNote, d.notes, `Official voter information: ${e.voterInfoUrl}`].filter(Boolean).join('\n');
    lines.push(
      'BEGIN:VEVENT',
      `UID:${d.id}@${host}`,
      `DTSTAMP:${stamp(now)}`,
      `DTSTART;VALUE=DATE:${icsDate(d.date)}`,
      `DTEND;VALUE=DATE:${icsDate(end.toISOString().slice(0, 10))}`,
      `SUMMARY:${icsEscape(summary)}`,
      `DESCRIPTION:${icsEscape(description)}`,
      `URL:${e.voterInfoUrl}`,
      'TRANSP:TRANSPARENT',
      'END:VEVENT',
    );
  }
  lines.push('END:VCALENDAR');
  return lines.map(icsFold).join('\r\n') + '\r\n';
}

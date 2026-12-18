/** Election calendar constants and date helpers shared by the API, jobs, email templates and web (step 10). */

export const ELECTION_KINDS = ['primary', 'primary_runoff', 'general', 'general_runoff', 'special', 'municipal', 'other'];

export const ELECTION_KIND_LABELS = {
  primary: 'Primary',
  primary_runoff: 'Primary runoff',
  general: 'General',
  general_runoff: 'General runoff',
  special: 'Special',
  municipal: 'Municipal',
  other: 'Other',
};

export const DEADLINE_KINDS = [
  'registration',
  'registration_online',
  'registration_mail',
  'registration_in_person',
  'absentee_request',
  'mail_ballot_return',
  'early_voting_start',
  'early_voting_end',
  'election_day',
];

export const DEADLINE_LABELS = {
  registration: 'Voter registration deadline',
  registration_online: 'Online registration deadline',
  registration_mail: 'Registration by mail deadline',
  registration_in_person: 'In-person registration deadline',
  absentee_request: 'Mail ballot request deadline',
  mail_ballot_return: 'Mail ballot return deadline',
  early_voting_start: 'Early voting starts',
  early_voting_end: 'Early voting ends',
  election_day: 'Election Day',
};

export const DEFAULT_VOTER_INFO_URL = 'https://vote.gov/';

const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;

/** True for a real calendar date written YYYY-MM-DD. */
export function isYmd(value) {
  const m = YMD.exec(String(value ?? ''));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

/** YYYY-MM-DD plus `days` (may be negative). */
export function addDays(ymd, days) {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (both YYYY-MM-DD); negative when `to` is earlier. */
export function daysBetween(from, to) {
  const ms = Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`);
  return Math.round(ms / 86_400_000);
}

/** The local calendar date (YYYY-MM-DD) and hour (0-23) in an IANA time zone at instant `now`. */
export function localDateHour(timeZone, now = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(now)
      .map((p) => [p.type, p.value]),
  );
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) % 24 };
}

/** "Tuesday, March 3, 2026" for a YYYY-MM-DD date, without time-zone drift. */
export function formatLongDate(ymd) {
  return new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** Statewide elections apply to everyone in the state; district-scoped ones only to users holding one of their keys. */
export function electionAppliesTo(election, userKeys) {
  if (election.scope !== 'districts') return true;
  const keys = new Set((userKeys ?? []).filter(Boolean));
  return (election.boundaryKeys ?? []).some((k) => keys.has(k));
}

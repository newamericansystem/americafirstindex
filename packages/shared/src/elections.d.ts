export declare const ELECTION_KINDS: readonly ['primary', 'primary_runoff', 'general', 'general_runoff', 'special', 'municipal', 'other'];
export type ElectionKind = (typeof ELECTION_KINDS)[number];
export declare const ELECTION_KIND_LABELS: Readonly<Record<ElectionKind, string>>;
export declare const DEADLINE_KINDS: readonly [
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
export type DeadlineKind = (typeof DEADLINE_KINDS)[number];
export declare const DEADLINE_LABELS: Readonly<Record<DeadlineKind, string>>;
export declare const DEFAULT_VOTER_INFO_URL: string;
export declare function isYmd(value: unknown): boolean;
export declare function addDays(ymd: string, days: number): string;
export declare function daysBetween(from: string, to: string): number;
export declare function localDateHour(timeZone: string, now?: Date): { date: string; hour: number };
export declare function formatLongDate(ymd: string): string;
export declare function electionAppliesTo(
  election: { scope: string; boundaryKeys?: readonly string[] | null },
  userKeys: readonly (string | null | undefined)[] | null | undefined,
): boolean;

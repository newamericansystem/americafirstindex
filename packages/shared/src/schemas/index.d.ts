import type { z } from 'zod';

export type ContentStatus = 'draft' | 'published' | 'archived';
export type OfficeLevel = 'us_house' | 'us_senate' | 'governor' | 'state_senate' | 'state_house' | 'statewide' | 'local';
export type RaceStatus = 'active' | 'won_primary' | 'won_general' | 'lost' | 'withdrawn';

export declare const CONTENT_STATUSES: readonly ContentStatus[];
export declare const OFFICE_LEVELS: readonly OfficeLevel[];
export declare const RACE_STATUSES: readonly RaceStatus[];
export declare const MAX_RATINGS_CSV_BYTES: number;

export declare function optionalText(max: number): z.ZodType<string | null, string | null>;
export declare const optionalUrl: z.ZodType<string | null, unknown>;
export declare const UpdatedAt: z.ZodType<string, string>;

export interface PageQueryValue {
  limit: number;
  cursor?: string;
}
export declare const PageQuery: z.ZodType<PageQueryValue, unknown>;

export interface Seat {
  state: string;
  district: string | null;
  distKey: string | null;
}
export declare function resolveSeat(input: {
  officeLevel: OfficeLevel;
  state: string;
  district?: string | null;
  distKey?: string | null;
}): { value: Seat } | { error: string };

export interface EndorsementValues extends Seat {
  officeLevel: OfficeLevel;
  electionCycle: number;
  candidateName: string;
  party: string | null;
  roleLabel: string | null;
  bio: string | null;
  raceStatus: RaceStatus;
  photoAlt: string | null;
  websiteUrl: string | null;
  donateUrl: string | null;
  volunteerUrl: string | null;
  sortOrder: number;
}

/** Optional fields are absent when the request omitted them; the database supplies defaults. */
export type EndorsementCreateValue = Pick<
  EndorsementValues,
  'officeLevel' | 'state' | 'district' | 'distKey' | 'electionCycle' | 'candidateName' | 'raceStatus' | 'sortOrder'
> &
  Partial<EndorsementValues>;
export declare const EndorsementCreate: z.ZodType<EndorsementCreateValue, unknown>;

export type EndorsementPatchValue = Partial<EndorsementValues> & { updatedAt: string };
export declare const EndorsementPatch: z.ZodType<EndorsementPatchValue, unknown>;

export interface EndorsementListQueryValue extends PageQueryValue {
  status?: ContentStatus;
  cycle?: number;
}
export declare const EndorsementListQuery: z.ZodType<EndorsementListQueryValue, unknown>;

export interface RatingsImportFieldsValue {
  label: string;
  methodologyNote?: string | null;
  chamber: 'house' | 'senate';
}
export declare const RatingsImportFields: z.ZodType<RatingsImportFieldsValue, unknown>;

export interface AuditQueryValue {
  entity?: string;
  entityId?: string;
  actor?: string;
  cursor?: string;
}
export declare const AuditQuery: z.ZodType<AuditQueryValue, unknown>;

export interface AddressValue {
  line1: string;
  city?: string;
  state?: string;
  zip: string;
}
export interface EmailPrefsValue {
  electionReminders: boolean;
  actionAlerts: boolean;
  newsletter: boolean;
}
export interface SignupSourceValue {
  src?: string;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  referrer_host?: string;
  kiosk?: boolean;
}
export interface LocationFieldsValue {
  locationToken?: string;
  zip?: string;
  address?: AddressValue;
  selectedCdKey?: string;
}
export interface SignupBodyValue extends LocationFieldsValue {
  email: string;
  firstName?: string;
  prefs: EmailPrefsValue;
  acceptTerms: true;
  source?: SignupSourceValue;
  website?: string;
}
export interface MePatchBodyValue extends LocationFieldsValue {
  firstName?: string | null;
  prefs?: Partial<EmailPrefsValue>;
}
export interface AdminUsersQueryValue {
  email?: string;
  state?: string;
  cdKey?: string;
  status?: 'pending' | 'active';
  cursor?: string;
}

export declare const Email: z.ZodType<string, unknown>;
export declare const Zip: z.ZodType<string, unknown>;
export declare const CdKey: z.ZodType<string, unknown>;
export declare const Address: z.ZodType<AddressValue, unknown>;
export declare const EmailPrefs: z.ZodType<EmailPrefsValue, unknown>;
export declare const SignupSourceInput: z.ZodType<SignupSourceValue, unknown>;
export declare const SignupBody: z.ZodType<SignupBodyValue, unknown>;
export declare const SignInBody: z.ZodType<{ email: string }, unknown>;
export declare const VerifyBody: z.ZodType<{ token: string }, unknown>;
export declare const MePatchBody: z.ZodType<MePatchBodyValue, unknown>;
export declare const EmailChangeBody: z.ZodType<{ newEmail: string }, unknown>;
export declare const DeleteMeBody: z.ZodType<{ confirm: 'DELETE' }, unknown>;
export declare const AdminUsersQuery: z.ZodType<AdminUsersQueryValue, unknown>;

export type LocalOfficeCategory = 'county' | 'city' | 'school_board' | 'judicial' | 'statewide';
export declare const LOCAL_OFFICE_CATEGORIES: readonly LocalOfficeCategory[];
export declare const MAX_LOCAL_OFFICIALS_CSV_BYTES: number;

export interface LocalOfficialValues {
  state: string;
  countyKey: string | null;
  officeTitle: string;
  officeCategory: LocalOfficeCategory | null;
  name: string;
  party: string | null;
  termEnds: string | null;
  nextElectionDate: string | null;
  websiteUrl: string | null;
  imageUrl: string | null;
  notes: string | null;
  sortOrder: number;
}
export type LocalOfficialCreateValue = Pick<
  LocalOfficialValues,
  'state' | 'countyKey' | 'officeTitle' | 'officeCategory' | 'name' | 'sortOrder'
> &
  Partial<LocalOfficialValues>;
export declare const LocalOfficialCreate: z.ZodType<LocalOfficialCreateValue, unknown>;
export type LocalOfficialPatchValue = Partial<LocalOfficialValues> & { updatedAt: string };
export declare const LocalOfficialPatch: z.ZodType<LocalOfficialPatchValue, unknown>;
export interface LocalOfficialListQueryValue extends PageQueryValue {
  state?: string;
  countyKey?: string;
  statewide?: '0' | '1';
  status?: ContentStatus;
}
export declare const LocalOfficialListQuery: z.ZodType<LocalOfficialListQueryValue, unknown>;
export declare function parseLocalOfficialsCsv(text: string): {
  rows: { line: number; value: LocalOfficialCreateValue }[];
  errors: { line: number; message: string }[];
  warnings: { line: number; message: string }[];
};

export type TrackedBillPosition = 'support' | 'oppose' | 'watching';
export type IssueTag = 'immigration' | 'economy' | 'social' | 'foreign';
export declare const TRACKED_BILL_POSITIONS: readonly TrackedBillPosition[];
export declare const ISSUE_TAGS: readonly IssueTag[];
export declare const BILL_ID_RE: RegExp;
export interface TrackedBillValues {
  summary: string;
  position: TrackedBillPosition | null;
  issueTags: IssueTag[];
  sortOrder: number;
}
export declare const TrackedBillCreate: z.ZodType<TrackedBillValues & { billId: string }, unknown>;
export declare const TrackedBillPatch: z.ZodType<Partial<TrackedBillValues> & { updatedAt: string }, unknown>;
export interface TrackedBillListQueryValue extends PageQueryValue {
  status?: ContentStatus;
  jurisdiction?: string;
  q?: string;
}
export declare const TrackedBillListQuery: z.ZodType<TrackedBillListQueryValue, unknown>;
export declare const BillSearchQuery: z.ZodType<{ q: string; jurisdiction: string; session?: string; limit: number }, unknown>;

export type LdaMatchStatus = 'unmatched' | 'suggested' | 'approved' | 'rejected';
export declare const LDA_MATCH_STATUSES: readonly LdaMatchStatus[];
export declare const LdaMatchListQuery: z.ZodType<PageQueryValue & { status: LdaMatchStatus; q?: string }, unknown>;
export type LdaMatchActionValue =
  | { action: 'approve' | 'reject' | 'reset'; expectedStatus: LdaMatchStatus }
  | { action: 'assign'; bioguideId: string; expectedStatus: LdaMatchStatus };
export declare const LdaMatchAction: z.ZodType<LdaMatchActionValue, unknown>;

// Step 10: election calendar and email
import type { DeadlineKind, ElectionKind } from '../elections.js';
export type ElectionScope = 'statewide' | 'districts';
export declare const ELECTION_SCOPES: readonly ElectionScope[];
export interface DeadlineValue {
  kind: DeadlineKind;
  date: string;
  timeNote: string | null;
  notes: string | null;
}
export interface ElectionValues {
  state: string;
  name: string;
  kind: ElectionKind;
  electionDate: string;
  cycle: number;
  scope: ElectionScope;
  boundaryKeys: string[] | null;
  description: string | null;
  infoUrl: string | null;
  sourceUrl: string | null;
  deadlines: DeadlineValue[];
}
export declare const DeadlineInput: z.ZodType<DeadlineValue, unknown>;
export declare const ElectionCreate: z.ZodType<ElectionValues, unknown>;
export declare const ElectionPatch: z.ZodType<Partial<ElectionValues> & { updatedAt: string }, unknown>;
export declare const ElectionListQuery: z.ZodType<PageQueryValue & { state?: string; cycle?: number; status?: ContentStatus }, unknown>;
export declare const ElectionBulkCreate: z.ZodType<
  { name: string; kind: ElectionKind; electionDate: string; cycle: number; states: string[]; sourceUrl: string | null },
  unknown
>;
export declare const PublicElectionsQuery: z.ZodType<{ state: string; from?: string }, unknown>;
export declare const ElectionImportBody: z.ZodType<{ csv: string; commit: boolean }, unknown>;
export declare function parseElectionCsv(text: string): {
  elections: ElectionValues[];
  errors: { line: number; message: string }[];
};
export interface EmailPrefsUpdateValue {
  electionReminders?: boolean;
  actionAlerts?: boolean;
  newsletter?: boolean;
  unsubscribeAll?: boolean;
}
export declare const EmailPrefsUpdate: z.ZodType<EmailPrefsUpdateValue, unknown>;
export type EmailStatusValue = 'queued' | 'sending' | 'sent' | 'delivered' | 'suppressed' | 'skipped' | 'failed' | 'bounced';
export type EmailCategoryValue = 'transactional' | 'reminder' | 'campaign';
export declare const EMAIL_STATUSES: readonly EmailStatusValue[];
export declare const EMAIL_CATEGORIES: readonly EmailCategoryValue[];
export declare const EmailMessagesQuery: z.ZodType<
  PageQueryValue & { status?: EmailStatusValue; category?: EmailCategoryValue; campaignId?: string; email?: string },
  unknown
>;
export declare const EmailStatsQuery: z.ZodType<{ from?: string; to?: string }, unknown>;

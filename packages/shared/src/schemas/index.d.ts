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
}
export declare const RatingsImportFields: z.ZodType<RatingsImportFieldsValue, unknown>;

export interface AuditQueryValue {
  entity?: string;
  entityId?: string;
  actor?: string;
  cursor?: string;
}
export declare const AuditQuery: z.ZodType<AuditQueryValue, unknown>;

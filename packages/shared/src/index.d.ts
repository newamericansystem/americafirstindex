export interface District {
  state: string;
  district: number;
}

export declare const STATE_NAMES: Readonly<Record<string, string>>;
export declare const STATE_FIPS_TO_USPS: Readonly<Record<string, string>>;
export declare const USPS_TO_STATE_FIPS: Readonly<Record<string, string>>;
export declare const AT_LARGE_STATES: readonly string[];
export declare const HOUSE_SEATS: Readonly<Record<string, number>>;

export declare function isHouseDistrict(distKey: string | null | undefined): boolean;

export declare function toMapDistKey(csvDistrict: string | null | undefined): string | null;
export declare function parseDistKey(distKey: string | null | undefined): District | null;
export declare function formatCsvDistrict(
  dist: District,
  atLargeStates?: readonly string[]
): string | null;

export interface RatingRow {
  /** 1-based physical line in the CSV. */
  line: number;
  /** Map key, e.g. "AZ-5"; for Senate rows `senateRatingKey(state, member)`. */
  distKey: string;
  /** Senate rows only. */
  state?: string;
  member?: string;
  role: string | null;
  immigration: number | null;
  economy: number | null;
  social: number | null;
  foreign: number | null;
  aggregate: number | null;
  adjustment: number | null;
  final: number | null;
}

export interface CsvIssue {
  line: number;
  message: string;
}

export interface RatingsCsvResult {
  rows: RatingRow[];
  errors: CsvIssue[];
  warnings: CsvIssue[];
}

export declare function parseCsvLine(line: string): string[];
export declare function parseRatingsCsv(text: string, options?: { chamber?: 'house' | 'senate' }): RatingsCsvResult;
export declare function senateRatingKey(state: string, member: string): string;

export type BoundaryType = 'state' | 'cd' | 'sldu' | 'sldl' | 'county' | 'vtd';
export type ZipBoundaryType = Exclude<BoundaryType, 'vtd'>;

export declare const BOUNDARY_TYPES: readonly BoundaryType[];
export declare const ZIP_BOUNDARY_TYPES: readonly ZipBoundaryType[];
export declare const UNICAMERAL_STATES: readonly string[];

export declare function boundaryLevel(type: BoundaryType, state: string): BoundaryType;
export declare function normalizeCode(code: string | number): string;
export declare function boundaryKey(type: BoundaryType, state: string, code: string | number, county?: string): string;
export declare function countyGeoid(state: string, county: string | number | undefined): string;
export declare function sameDistrictName(openStates: string, ours: { name: string }): boolean;
export declare function sameDistrict(openStates: string, ours: { code: string; name: string }): boolean;

export declare const STATE_TIMEZONE: Readonly<Record<string, string>>;
export declare function stateTimezone(state: string | null | undefined): string | null;

export declare const FEDERAL_BILL_PREFIX: Readonly<Record<string, string>>;
export declare function congressForYear(year: number | string): number;
export declare function federalBillId(congress: number | string, billType: string, billNumber: string | number): string;
export declare function federalBillIdentifier(billType: string, billNumber: string | number): string;
export declare function parseFederalBillId(id: string | null | undefined): { congress: number; billType: string; billNumber: string } | null;
export declare function stateBillId(state: string, session: string, identifier: string): string;
export declare function parseBillReferences(text: string | null | undefined, year: number): string[];

export declare const LDA_ISSUES: Readonly<Record<string, string>>;
export declare function ldaIssueLabel(code: string): string;

export declare class TokenBucket {
  constructor(options: { perMinute: number; burst?: number; now?: () => number; sleep?: (ms: number) => Promise<void> });
  readonly perMinute: number;
  readonly burst: number;
  take(): Promise<void>;
}
export declare class HttpJsonError extends Error {
  readonly status: number | null;
  readonly path: string;
}
export declare function retryAfterMs(header: string | null | undefined): number | null;
export declare function getJson(
  url: string | URL,
  options?: {
    fetch?: typeof fetch;
    headers?: Record<string, string>;
    bucket?: TokenBucket;
    label?: string;
    timeoutMs?: number;
    retryDelaysMs?: readonly number[];
    maxRetryAfterMs?: number;
    allow404?: boolean;
    sleep?: (ms: number) => Promise<void>;
  },
): Promise<any>;
export * from './elections.js';

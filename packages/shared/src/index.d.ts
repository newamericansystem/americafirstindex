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

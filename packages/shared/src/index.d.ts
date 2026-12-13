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
  /** Map key, e.g. "AZ-5". */
  distKey: string;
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
export declare function parseRatingsCsv(text: string): RatingsCsvResult;

import {
  boundaryKey,
  boundaryLevel,
  countyGeoid,
  normalizeCode,
  STATE_FIPS_TO_USPS,
  STATE_NAMES,
  type BoundaryType,
} from '@afi/shared';
import type { SourceFile } from './manifest.ts';

export type BoundaryRow = {
  type: BoundaryType;
  state: string;
  /** Null for a precinct whose county is assigned spatially after loading. */
  key: string | null;
  code: string;
  name: string;
  county: string | null;
};

const str = (v: unknown) => (v == null ? '' : String(v).trim());

/** TIGER and DRA mark undefined areas and water with all-Z codes. */
const UNDEFINED_CODE = /^Z+$/i;

function ordinal(n: number) {
  const tens = n % 100;
  const suffix = tens >= 11 && tens <= 13 ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' } as Record<number, string>)[n % 10] ?? 'th';
  return `${n}${suffix}`;
}

/** "Texas's 23rd Congressional District"; single-seat states get "At-Large". */
export function congressionalDistrictName(state: string, code: string, seats: number) {
  const name = STATE_NAMES[state]!;
  return seats === 1 ? `${name}'s At-Large Congressional District` : `${name}'s ${ordinal(Number(code))} Congressional District`;
}

function defaultName(type: BoundaryType, state: string, code: string) {
  switch (type) {
    case 'state':
      return STATE_NAMES[state]!;
    case 'sldu':
      return state === 'NE' ? `Legislative District ${code}` : `State Senate District ${code}`;
    case 'sldl':
      return `State House District ${code}`;
    case 'county':
      return `County ${code}`;
    default:
      return `Precinct ${code}`;
  }
}

function stateOf(file: SourceFile, props: Record<string, unknown>): string | null {
  if (file.state) return file.state;
  const { fields } = file.layer;
  const raw = str(props[fields.state ?? (file.layer.type === 'state' ? (fields.code as string) : '')]).toUpperCase();
  if (/^\d{1,2}$/.test(raw)) return STATE_FIPS_TO_USPS[raw.padStart(2, '0')] ?? null;
  return raw in STATE_NAMES ? raw : null;
}

/**
 * Maps one source feature to our columns, or null when it is skipped: territories and other areas outside the
 * 50 states + DC, and undefined/water codes.
 */
export function normalizeFeature(
  file: SourceFile,
  props: Record<string, unknown>,
  houseSeats: Readonly<Record<string, number>>,
): BoundaryRow | null {
  const { layer } = file;
  const { fields } = layer;
  const state = stateOf(file, props);
  if (!state) return null;
  const type = boundaryLevel(layer.type, state);

  let rawCode: string;
  let county: string | null = null;
  if (fields.geoid) {
    const geoid = str(props[fields.geoid]);
    if (geoid.length < 6) throw new Error(`${file.fileName}: invalid ${fields.geoid} "${geoid}"`);
    county = countyGeoid(state, geoid.slice(0, 5));
    rawCode = geoid.slice(5);
  } else {
    const codeFields = Array.isArray(fields.code) ? fields.code : [fields.code!];
    rawCode = type === 'state' ? state : codeFields.map((f) => str(props[f])).filter(Boolean).join('-');
    if (fields.county) county = countyGeoid(state, str(props[fields.county]));
  }
  if (!rawCode || UNDEFINED_CODE.test(rawCode)) return null;
  if (type === 'cd' && !houseSeats[state]) return null;

  const deferCounty = type === 'vtd' && !county;
  const key = deferCounty ? null : boundaryKey(type, state, rawCode, county ?? undefined);
  const code = type === 'county' ? key! : type === 'cd' ? key!.split('-')[1]! : normalizeCode(rawCode);
  const sourceName = fields.name ? str(props[fields.name]) : '';
  let name: string;
  if (type === 'cd') name = congressionalDistrictName(state, code, houseSeats[state]!);
  else if (!sourceName || (sourceName === rawCode && type !== 'vtd')) name = defaultName(type, state, code);
  // Precinct names that are only numbers ("1-1", "0101") read better as "Precinct 1-1".
  else if (type === 'vtd' && !/[a-z]/i.test(sourceName)) name = `Precinct ${sourceName}`;
  else name = sourceName;

  return { type, state, key, code, name, county: type === 'vtd' ? county : null };
}

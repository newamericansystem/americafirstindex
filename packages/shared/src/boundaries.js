import { USPS_TO_STATE_FIPS } from './districts.js';

/** Boundary levels, broadest first. */
export const BOUNDARY_TYPES = ['state', 'cd', 'sldu', 'sldl', 'county', 'vtd'];

/** Levels a zip code can resolve; a zip never resolves a precinct. */
export const ZIP_BOUNDARY_TYPES = ['state', 'cd', 'sldu', 'sldl', 'county'];

/** States whose legislature has one chamber; it is stored as `sldu`. */
export const UNICAMERAL_STATES = ['NE'];

/**
 * The level a boundary is stored at: Nebraska's unicameral legislature is `sldu` even when a source calls it lower.
 * @param {string} type
 * @param {string} state
 */
export function boundaryLevel(type, state) {
  return type === 'sldl' && UNICAMERAL_STATES.includes(state) ? 'sldu' : type;
}

/**
 * Numeric codes lose leading zeros ("007" → "7"); alphanumeric codes are kept, trimmed and upper-cased
 * (New Hampshire, Vermont, and Massachusetts legislative districts).
 * @param {string | number} code
 */
export function normalizeCode(code) {
  const s = String(code ?? '').trim().toUpperCase();
  return /^\d+$/.test(s) ? String(Number(s)) : s;
}

/**
 * Canonical boundary key: state "TX"; cd "TX-23"; sldu "TX-U-14"; sldl "TX-L-121"; county "48453";
 * vtd "TX-V-48453-101". At-large congressional codes (`00`, `98`) become district 1.
 * Throws on input that cannot form a key, so loaders fail loudly instead of writing bad rows.
 * @param {string} type
 * @param {string} state USPS code
 * @param {string | number} code
 * @param {string} [county] five-digit county GEOID (vtd only)
 * @returns {string}
 */
export function boundaryKey(type, state, code, county) {
  const st = String(state ?? '').toUpperCase();
  if (!(st in USPS_TO_STATE_FIPS)) throw new Error(`Unknown state "${state}"`);
  const c = normalizeCode(code);
  if (type !== 'state' && !c) throw new Error(`Empty ${type} code for ${st}`);
  switch (boundaryLevel(type, st)) {
    case 'state':
      return st;
    case 'cd':
      return `${st}-${c === '0' || c === '98' ? '1' : c}`;
    case 'sldu':
      return `${st}-U-${c}`;
    case 'sldl':
      return `${st}-L-${c}`;
    case 'county':
      return countyGeoid(st, code);
    case 'vtd':
      return `${st}-V-${countyGeoid(st, county)}-${c}`;
    default:
      throw new Error(`Unknown boundary type "${type}"`);
  }
}

/**
 * Five-digit county GEOID from a 5-digit GEOID or a 3-digit county FIPS code within the state.
 * @param {string} state
 * @param {string | number | undefined} county
 */
export function countyGeoid(state, county) {
  const s = String(county ?? '').trim();
  const fips = USPS_TO_STATE_FIPS[state];
  if (/^\d{5}$/.test(s)) {
    if (s.slice(0, 2) !== fips) throw new Error(`County ${s} is not in ${state}`);
    return s;
  }
  if (/^\d{1,3}$/.test(s)) return fips + s.padStart(3, '0');
  throw new Error(`Invalid county "${county}" for ${state}`);
}

const normDistrict = (s) =>
  String(s ?? '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().replace(/\b0+(\d)/g, '$1');

/** Chamber words TIGER appends to a named district ("8th Suffolk District", "Washington Senatorial District"). */
const DISTRICT_SUFFIX = / (state )?(senate |house |senatorial |assembly |representative )?district$/;

/**
 * Whether an Open States district name names our boundary, by its TIGER name ("Strafford 9" vs
 * "State House District Strafford 09"; "8th Suffolk" vs "8th Suffolk District").
 * @param {string} openStates
 * @param {{ name: string }} ours
 */
export function sameDistrictName(openStates, ours) {
  const os = normDistrict(openStates);
  const name = normDistrict(ours.name).replace(DISTRICT_SUFFIX, '');
  return name === os || name.endsWith(` ${os}`);
}

/**
 * Open States district names vs. our code or name ("9" vs "009"; "Strafford 9" vs "State House District Strafford 09";
 * "8th Suffolk" vs "8th Suffolk District"). Idaho elects two House members per district as seats "19A" and "19B".
 * @param {string} openStates
 * @param {{ code: string, name: string }} ours
 */
export function sameDistrict(openStates, ours) {
  const os = normDistrict(openStates);
  const code = normDistrict(ours.code);
  if (os === code || sameDistrictName(openStates, ours)) return true;
  return /^\d+[ab]$/.test(os) && /^\d+$/.test(code) && os.slice(0, -1) === code;
}

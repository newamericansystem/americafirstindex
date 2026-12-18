/** Congress.gov bill type → printed prefix. */
export const FEDERAL_BILL_PREFIX = Object.freeze({
  HR: 'H.R.',
  S: 'S.',
  HRES: 'H.Res.',
  SRES: 'S.Res.',
  HJRES: 'H.J.Res.',
  SJRES: 'S.J.Res.',
  HCONRES: 'H.Con.Res.',
  SCONRES: 'S.Con.Res.',
});

/** The Congress in session during a calendar year (the 119th spans 2025–2026). */
export function congressForYear(year) {
  return Math.floor((Number(year) - 1789) / 2) + 1;
}

/** `("119", "HR", "1234")` → "us-119-hr-1234". */
export function federalBillId(congress, billType, billNumber) {
  return `us-${Number(congress)}-${String(billType).toLowerCase()}-${String(billNumber)}`;
}

/** `("HR", "1234")` → "H.R. 1234". */
export function federalBillIdentifier(billType, billNumber) {
  const type = String(billType).toUpperCase();
  return `${FEDERAL_BILL_PREFIX[type] ?? type} ${billNumber}`;
}

/** "us-119-hr-1234" → `{ congress: 119, billType: "HR", billNumber: "1234" }`, or null. */
export function parseFederalBillId(id) {
  const m = /^us-(\d+)-([a-z]+)-(\d+)$/.exec(String(id ?? ''));
  if (!m) return null;
  return { congress: Number(m[1]), billType: m[2].toUpperCase(), billNumber: m[3] };
}

/** `("TX", "89R", "HB 5")` → "tx-89R-HB 5" (identifier as Open States publishes it). */
export function stateBillId(state, session, identifier) {
  return `${String(state).toLowerCase()}-${session}-${identifier}`;
}

// Longest prefixes first so "H.J.Res." is not read as "H." + something. Dots and spaces between letters are optional.
const REF_TYPES = [
  ['HCONRES', String.raw`H\.?\s?Con\.?\s?Res\.?`],
  ['SCONRES', String.raw`S\.?\s?Con\.?\s?Res\.?`],
  ['HJRES', String.raw`H\.?\s?J\.?\s?Res\.?`],
  ['SJRES', String.raw`S\.?\s?J\.?\s?Res\.?`],
  ['HRES', String.raw`H\.?\s?Res\.?`],
  ['SRES', String.raw`S\.?\s?Res\.?`],
  ['HR', String.raw`H\.?\s?R\.?`],
  ['S', String.raw`S\.`],
];
const REF_RE = new RegExp(
  // Not preceded by a letter, dot or digit ("U.S. 1", "PS. 4"); "S" alone needs its dot ("S 12" is too ambiguous).
  String.raw`(?<![A-Za-z.\d])(?:${REF_TYPES.map(([, re]) => `(${re})`).join('|')})\s?(\d{1,5})(?![\d])`,
  'gi',
);

/**
 * Federal bill references in free text ("H.R. 1234", "S. 12", "H.J.Res. 7"), conservatively: anything else is
 * ignored. The Congress is the one in session during `year` (the filing year).
 * @returns {string[]} unique bill ids such as "us-119-hr-1234", in order of appearance
 */
export function parseBillReferences(text, year) {
  if (!text) return [];
  const congress = congressForYear(year);
  const out = new Set();
  for (const m of String(text).matchAll(REF_RE)) {
    const typeIndex = m.slice(1, 1 + REF_TYPES.length).findIndex((g) => g !== undefined);
    const number = m[1 + REF_TYPES.length];
    if (typeIndex < 0 || !number || Number(number) === 0) continue;
    out.add(federalBillId(congress, REF_TYPES[typeIndex][0], String(Number(number))));
  }
  return [...out];
}

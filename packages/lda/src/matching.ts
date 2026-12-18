/**
 * Matching LD-203 contribution items to members of Congress. Pure functions: the sync builds the indexes from the
 * database and stores what `matchContribution` returns.
 */

const ORG_SUFFIXES = new Set(['INC', 'INCORPORATED', 'LLC', 'CORP', 'CORPORATION', 'CO', 'COMMITTEE', 'CMTE', 'COMM']);
const PERSON_TITLES = new Set([
  'REP',
  'REPRESENTATIVE',
  'SEN',
  'SENATOR',
  'CONGRESSMAN',
  'CONGRESSWOMAN',
  'CONGRESSPERSON',
  'HON',
  'HONORABLE',
  'THE',
  'MR',
  'MRS',
  'MS',
  'DR',
  'LEADER',
  'SPEAKER',
  'CHAIRMAN',
  'CHAIRWOMAN',
]);
const PERSON_SUFFIXES = new Set(['JR', 'SR', 'II', 'III', 'IV', 'MD', 'PHD', 'ESQ']);

function tokens(raw: string | null | undefined): string[] {
  if (!raw) return [];
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(/['’]/g, '') // O'Rourke → OROURKE
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);
}

/** Committee names: uppercase, no punctuation, single spaces, trailing "INC", "COMMITTEE", ... removed. */
export function normalizeOrgName(raw: string | null | undefined): string {
  const t = tokens(raw);
  while (t.length > 1 && ORG_SUFFIXES.has(t.at(-1)!)) t.pop();
  if (t.length > 1 && t[0] === 'THE') t.shift();
  return t.join(' ');
}

/** Person names: as `normalizeOrgName`, plus titles ("Rep.", "Senator"), suffixes ("Jr.") and middle initials removed. */
export function normalizePersonName(raw: string | null | undefined): string {
  let t = tokens(raw);
  while (t.length > 1 && PERSON_TITLES.has(t[0]!)) t.shift();
  t = t.filter((w) => !PERSON_SUFFIXES.has(w));
  // Single letters between the first and last word are middle initials.
  t = t.filter((w, i) => !(w.length === 1 && i > 0 && i < t.length - 1));
  return t.join(' ');
}

export type MemberName = {
  bioguideId: string;
  fullName: string;
  firstName: string | null;
  lastName: string | null;
  nickname: string | null;
};

/** "First Last", "Nickname Last", "Last First" (from "Last, First") and the full name, normalized. */
export function memberNameVariants(m: MemberName): string[] {
  const out = new Set<string>();
  const add = (s: string) => {
    const n = normalizePersonName(s);
    if (n.includes(' ')) out.add(n);
  };
  add(m.fullName);
  if (m.lastName) {
    for (const first of [m.firstName, m.nickname]) {
      if (!first) continue;
      add(`${first} ${m.lastName}`);
      add(`${m.lastName}, ${first}`);
    }
  }
  return [...out];
}

export type MatchIndex = {
  /** normalized committee name → bioguide IDs */
  committees: Map<string, Set<string>>;
  /** normalized member name variant → bioguide IDs (current members only) */
  people: Map<string, Set<string>>;
};

function addTo(map: Map<string, Set<string>>, key: string, id: string) {
  if (!key) return;
  let set = map.get(key);
  if (!set) map.set(key, (set = new Set()));
  set.add(id);
}

export function buildMatchIndex(
  committees: { bioguideId: string; normalizedName: string }[],
  currentMembers: MemberName[],
): MatchIndex {
  const index: MatchIndex = { committees: new Map(), people: new Map() };
  for (const c of committees) addTo(index.committees, c.normalizedName, c.bioguideId);
  for (const m of currentMembers) for (const v of memberNameVariants(m)) addTo(index.people, v, m.bioguideId);
  return index;
}

export type Match = { bioguideId: string; matchMethod: 'committee_exact' | 'honoree_exact'; matchStatus: 'approved' | 'suggested' };

const only = (set: Set<string> | undefined) => (set?.size === 1 ? [...set][0]! : null);

/**
 * 1. The payee is exactly one member's FEC committee → `committee_exact`, approved.
 * 2. The honoree is exactly one current member's name → `honoree_exact`, suggested (staff approve or reject).
 * Anything else (including names shared by two members) → null, left unmatched.
 */
export function matchContribution(
  item: { payeeName: string | null; honoreeName: string | null },
  index: MatchIndex,
): Match | null {
  const byCommittee = only(index.committees.get(normalizeOrgName(item.payeeName)));
  if (byCommittee) return { bioguideId: byCommittee, matchMethod: 'committee_exact', matchStatus: 'approved' };
  const byHonoree = only(index.people.get(normalizePersonName(item.honoreeName)));
  if (byHonoree) return { bioguideId: byHonoree, matchMethod: 'honoree_exact', matchStatus: 'suggested' };
  return null;
}

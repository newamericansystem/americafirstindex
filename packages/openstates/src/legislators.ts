import { normalizeCode, sameDistrict, sameDistrictName, UNICAMERAL_STATES } from '@afi/shared';
import { csvRecords } from './csv.ts';

export type Chamber = 'upper' | 'lower' | 'legislature';

/** One current legislator, as stored in `state_legislators` (without the boundary key). */
export type Legislator = {
  id: string;
  state: string;
  chamber: Chamber;
  district: string;
  name: string;
  party: string | null;
  email: string | null;
  phone: string | null;
  districtPhone: string | null;
  imageUrl: string | null;
  websiteUrl: string | null;
};

const CHAMBERS: readonly string[] = ['upper', 'lower', 'legislature'];
const orNull = (s: string | undefined) => (s && s.trim() ? s.trim() : null);
const httpUrl = (s: string | undefined) => {
  const v = orNull(s);
  return v && /^https?:\/\//i.test(v) ? v : null;
};

/**
 * `https://data.openstates.org/people/current/{state}.csv`. Columns used (checked against tx.csv, 2026-12-17):
 * `id, name, current_party, current_district, current_chamber, email, image, links, capitol_voice, district_voice`.
 * `links` is a `;`-separated list whose first entry is the member's own site or legislature page.
 */
export function parseLegislatorsCsv(text: string, state: string): { legislators: Legislator[]; skipped: number } {
  const legislators: Legislator[] = [];
  let skipped = 0;
  for (const r of csvRecords(text)) {
    const chamber = r.current_chamber ?? '';
    if (!r.id || !r.name || !r.current_district || !CHAMBERS.includes(chamber)) {
      skipped++;
      continue;
    }
    legislators.push({
      id: r.id,
      state,
      chamber: chamber as Chamber,
      district: r.current_district,
      name: r.name,
      party: orNull(r.current_party),
      email: orNull(r.email),
      phone: orNull(r.capitol_voice),
      districtPhone: orNull(r.district_voice),
      imageUrl: httpUrl(r.image),
      websiteUrl: httpUrl(r.links?.split(';')[0]),
    });
  }
  return { legislators, skipped };
}

/** The boundary type a chamber's districts are stored as. Nebraska's unicameral legislature is `sldu`. */
export function chamberType(chamber: Chamber, state: string): 'sldu' | 'sldl' {
  if (chamber === 'lower' && !UNICAMERAL_STATES.includes(state)) return 'sldl';
  return 'sldu';
}

/** The key an override is filed under: `"{STATE}-{U|L}-{district as published}"`, e.g. "NH-L-Hillsborough 37". */
export function overrideKey(state: string, chamber: Chamber, district: string) {
  return `${state}-${chamberType(chamber, state) === 'sldu' ? 'U' : 'L'}-${district}`;
}

export type BoundaryRef = { key: string; code: string; name: string };

export type DistrictMatch =
  | { key: string; how: 'override' | 'name' | 'code' | 'computed' }
  | { key: null; how: 'unmatched' | 'ambiguous' };

/**
 * Matches one Open States district to a boundary of its chamber's type. Order: manual override, then a unique
 * match by TIGER name, then by code. With no boundaries loaded for the chamber, the key is computed from the
 * code (the shared `boundaryKey` rule) so states load before their boundaries do.
 */
export function matchDistrict(
  state: string,
  chamber: Chamber,
  district: string,
  candidates: BoundaryRef[],
  overrides: Record<string, string> = {},
): DistrictMatch {
  const override = overrides[overrideKey(state, chamber, district)];
  if (override) return { key: override, how: 'override' };
  const prefix = `${state}-${chamberType(chamber, state) === 'sldu' ? 'U' : 'L'}-`;
  if (!candidates.length) {
    const code = normalizeCode(district);
    return /^[0-9A-Z]+$/.test(code) ? { key: prefix + code, how: 'computed' } : { key: null, how: 'unmatched' };
  }
  const byName = candidates.filter((b) => sameDistrictName(district, b));
  if (byName.length === 1) return { key: byName[0]!.key, how: 'name' };
  const code = normalizeCode(district);
  const byCode = candidates.filter((b) => normalizeCode(b.code) === code);
  if (byCode.length === 1) return { key: byCode[0]!.key, how: 'code' };
  // Idaho-style seats ("19A") and other loose forms.
  const loose = candidates.filter((b) => sameDistrict(district, b));
  if (loose.length === 1) return { key: loose[0]!.key, how: 'code' };
  return { key: null, how: byName.length > 1 || byCode.length > 1 || loose.length > 1 ? 'ambiguous' : 'unmatched' };
}

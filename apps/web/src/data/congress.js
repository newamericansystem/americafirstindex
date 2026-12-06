import { toMapDistKey } from '@afi/shared';
import { api } from '../lib/api';

export { toMapDistKey };

/** Cached map: distKey → { role, final } */
let houseRatingsCache = null;

/**
 * Parse a single CSV line, respecting double-quoted fields.
 * Returns an array of string cells.
 */
function parseCsvLine(line) {
  const cells = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      cells.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  cells.push(cur);
  return cells;
}

function parseHouseCsv(text) {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return {};

  const headers = parseCsvLine(lines[0]).map((h) => h.trim());
  const di = headers.indexOf('District');
  const ri = headers.indexOf('Role');
  const fi = headers.indexOf('Final');
  if (di === -1 || ri === -1 || fi === -1) return {};

  const map = {};
  for (let i = 1; i < lines.length; i++) {
    const cells = parseCsvLine(lines[i]);
    const csvKey = (cells[di] ?? '').trim();
    if (!csvKey) continue;
    const key = toMapDistKey(csvKey);
    if (!key) continue;
    const finalRaw = (cells[fi] ?? '').trim();
    const final = finalRaw === '' || finalRaw === '-' ? null : Number(finalRaw);
    map[key] = {
      role:  (cells[ri] ?? '').trim() || null,
      final: Number.isFinite(final) ? final : null,
    };
  }
  return map;
}

/**
 * Load and cache house ratings from /ratings/house.csv.
 * Returns { [distKey]: { role, final } }.
 */
export async function loadHouseRatings() {
  if (houseRatingsCache) return houseRatingsCache;
  const res = await fetch('/ratings/house.csv');
  if (!res.ok) throw new Error(`Failed to load house.csv: ${res.status}`);
  const text = await res.text();
  houseRatingsCache = parseHouseCsv(text);
  return houseRatingsCache;
}

/** Lookup a cached rating by map distKey (e.g. "FL-1"). */
export function getHouseRating(distKey) {
  if (!distKey || !houseRatingsCache) return null;
  return houseRatingsCache[distKey] ?? null;
}

/**
 * Final score → color bucket.
 * Green: 0–0.5 | Orange: 0.5001–0.8 | Red: 0.8001–1
 */
export function finalColorBucket(final) {
  if (final == null || !Number.isFinite(final)) return null;
  if (final <= 0.5) return 'red';
  if (final <= 0.8) return 'orange';
  return 'green';
}

/** Normalize a member from the AFI API into a card shape. */
function normalizeMember(raw, overrideDistKey = null) {
  const distKey = overrideDistKey ?? raw.distKey ?? null;
  const rating = distKey ? getHouseRating(distKey) : null;
  return {
    bioguideId: raw.bioguideId,
    name:       raw.name ?? '',
    state:      raw.state ?? '',
    district:   raw.district ?? null,
    distKey,
    party:      raw.party ?? '',
    imageUrl:   raw.imageUrl ?? null,
    role:       rating?.role ?? null,
    final:      rating?.final ?? null,
    url:        raw.url ?? null,
  };
}

/**
 * Fetch a single member by bioguideId (incumbent for endorsed comparison).
 */
export async function fetchMemberByBioguideId(bioguideId, overrideDistKey = null) {
  await loadHouseRatings();
  const member = await api(`/v1/members/${encodeURIComponent(bioguideId)}`);
  return normalizeMember(member, overrideDistKey);
}

/**
 * Fetch the current House member for a state abbreviation + district number.
 * Returns null for vacant seats.
 */
export async function fetchMemberByDistrict(state, district) {
  await loadHouseRatings();
  const mapKey = toMapDistKey(`${state}-${district}`) ?? `${state}-${district}`;
  try {
    const member = await api(`/v1/members/by-district/${encodeURIComponent(mapKey)}`);
    return normalizeMember(member, mapKey);
  } catch (err) {
    if (err.status === 404) return null;
    throw err;
  }
}

/**
 * Fetch recent sponsored legislation for a member.
 * Returns an array of bill objects: { title, type, number, introducedDate, url }
 */
export async function fetchSponsoredLegislation(bioguideId, limit = 10) {
  const { bills = [] } = await api(
    `/v1/members/${encodeURIComponent(bioguideId)}/legislation?limit=${encodeURIComponent(limit)}`
  );
  return bills.map((b) => ({
    title:          b.title ?? '(No title)',
    type:           b.type  ?? '',
    number:         b.number ?? '',
    introducedDate: b.introducedDate ?? '',
    url:            b.url ?? null,
  }));
}

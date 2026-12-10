import { toMapDistKey } from '@afi/shared';
import { api } from '../lib/api';

export { toMapDistKey };

/** Cached map: distKey → { role, final, ...category scores, bioguideId } */
let houseRatingsCache = null;
let houseRatingsRequest = null;

/**
 * Load and cache the current House ratings period from the API.
 * Returns { [distKey]: { role, final, immigration, economy, social, foreign, aggregate, adjustment, bioguideId } };
 * empty until a period has been published.
 */
export async function loadHouseRatings() {
  if (houseRatingsCache) return houseRatingsCache;
  houseRatingsRequest ??= api('/v1/ratings/house')
    .then(({ ratings }) => (houseRatingsCache = ratings ?? {}))
    .finally(() => { houseRatingsRequest = null; });
  return houseRatingsRequest;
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
  await loadHouseRatings().catch(() => null);
  const member = await api(`/v1/members/${encodeURIComponent(bioguideId)}`);
  return normalizeMember(member, overrideDistKey);
}

/**
 * Fetch the current House member for a state abbreviation + district number.
 * Returns null for vacant seats.
 */
export async function fetchMemberByDistrict(state, district) {
  await loadHouseRatings().catch(() => null);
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

// District key -> endorsed candidate metadata (state-DISTNUM, matching geojson properties)
// bioguideId maps to the Congress.gov member record for the incumbent in this district
// Photos: src/assets/endorsements/{distKey}.{jpg|jpeg|png|webp}

const photoModules = import.meta.glob('../assets/endorsements/*.{jpg,jpeg,png,webp}', {
  eager: true,
  import: 'default',
});

const PHOTO_BY_KEY = Object.fromEntries(
  Object.entries(photoModules).map(([path, url]) => {
    const file = path.split('/').pop() ?? '';
    const key  = file.replace(/\.(jpe?g|png|webp)$/i, '');
    return [key, url];
  })
);

export const ENDORSED = {};

/** Build carousel / EndorsedView cards from ENDORSED + local photos (sync). */
export function getEndorsedCards() {
  return Object.entries(ENDORSED).map(([distKey, meta]) => {
    const dash = distKey.indexOf('-');
    const state = dash === -1 ? distKey : distKey.slice(0, dash);
    const distRaw = dash === -1 ? null : distKey.slice(dash + 1);
    const district = distRaw != null && !Number.isNaN(Number(distRaw))
      ? Number(distRaw)
      : distRaw;

    return {
      distKey,
      state,
      district,
      name: meta.name,
      party: meta.party,
      role: meta.role,
      bio: meta.bio,
      status: meta.status,
      bioguideId: meta.bioguideId,
      imageUrl: PHOTO_BY_KEY[distKey] ?? null,
    };
  });
}

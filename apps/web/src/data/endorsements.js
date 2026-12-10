import { api } from '../lib/api';

let cache = null;

/**
 * Published U.S. House endorsements, as carousel / EndorsedView cards.
 * `bioguideId` is the seat's current member (null when vacant); `imageUrl` points at Blob Storage.
 */
export function loadEndorsements() {
  if (!cache) {
    cache = api('/v1/endorsements')
      .then((items) => items.filter((e) => e.officeLevel === 'us_house'))
      .catch((err) => {
        cache = null;
        throw err;
      });
  }
  return cache;
}

export async function getEndorsedCards() {
  return loadEndorsements();
}

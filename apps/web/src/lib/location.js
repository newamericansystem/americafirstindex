import { api } from './api';

// Only the zip, resolved district keys and names, and precision are kept. Never the address or coordinates.
const STORAGE_KEY = 'afi.location.v1';
const KIOSK_KEY = 'afi.kiosk';
const LEVELS = ['cd', 'sldu', 'sldl', 'county', 'vtd'];

function storage(kind) {
  try {
    return kind === 'session' ? window.sessionStorage : window.localStorage;
  } catch {
    return null; // storage disabled (privacy mode, sandboxed iframe)
  }
}

/** `?kiosk=1` turns on shared-device mode for the rest of the browser session. Call once at startup. */
export function initKioskMode(search = window.location.search) {
  if (new URLSearchParams(search).get('kiosk') === '1') storage('session')?.setItem(KIOSK_KEY, '1');
}

export function isKiosk() {
  return storage('session')?.getItem(KIOSK_KEY) === '1';
}

/** Event QR codes carry `src`; device location there would return the venue, not the visitor's home. */
export function hasSourceParam(search = window.location.search) {
  return new URLSearchParams(search).has('src');
}

/** The stored shape of a `/v1/lookup` result. */
export function toSavedLocation(result) {
  const keys = {};
  const names = {};
  for (const level of LEVELS) {
    keys[level] = result.districts?.[level]?.key ?? null;
    names[level] = result.districts?.[level]?.name ?? null;
  }
  // A zip that spans several districts of one kind lists them all (largest share first), so the page can show each.
  const alternates = {};
  for (const level of ['cd', 'sldu', 'sldl']) {
    alternates[level] = (result.candidates?.[level] ?? []).map((c) => ({ key: c.key, name: c.name ?? null, share: c.share ?? null }));
  }
  return {
    zip: result.zip,
    state: result.state,
    keys,
    names,
    alternates,
    precision: result.precision,
    version: result.version,
    locationToken: result.locationToken,
    savedAt: new Date().toISOString(),
  };
}

function readRaw() {
  try {
    const value = JSON.parse(storage('local')?.getItem(STORAGE_KEY) ?? 'null');
    return value && typeof value === 'object' && value.zip ? value : null;
  } catch {
    return null;
  }
}

/** Saves a lookup result unless in kiosk mode. Returns the saved shape either way. */
export function saveLocation(result) {
  const saved = toSavedLocation(result);
  if (!isKiosk()) storage('local')?.setItem(STORAGE_KEY, JSON.stringify(saved));
  return saved;
}

/** True when a saved location names a House district, or (a split zip) every House district it covers. */
export function hasDistricts(saved) {
  return Boolean(saved?.keys?.cd || saved?.alternates?.cd?.length);
}

/**
 * A zip-level location's keys with each split level filled by its largest district, plus the other districts it
 * covers, `[{ level, key }]`. Address-level locations have no others.
 */
export function primaryAndOthers(saved) {
  const keys = { ...saved.keys };
  const others = [];
  for (const level of ['cd', 'sldu', 'sldl']) {
    const alts = saved.alternates?.[level] ?? [];
    if (!keys[level] && alts.length) keys[level] = alts[0].key;
    for (const a of alts) if (a.key !== keys[level]) others.push({ level, key: a.key });
  }
  return { keys, others };
}

export function clearLocation() {
  storage('local')?.removeItem(STORAGE_KEY);
}

/** The saved location, or null when missing or saved against a different `boundaries.version`. */
export function getSavedLocation(currentVersion) {
  const saved = readRaw();
  if (!saved) return null;
  return currentVersion && saved.version !== currentVersion ? null : saved;
}

/** The saved location as stored, whatever its version (none in kiosk mode): enough to lay out the page before it is re-resolved. */
export function peekSavedLocation() {
  return isKiosk() ? null : readRaw();
}

/**
 * Resolves the saved location against the current boundaries. Zip-level locations are re-resolved silently;
 * address and device locations can't be (we never kept the address), so the visitor is asked to confirm.
 * Returns `{ location, needsConfirm }`.
 */
export async function refreshSavedLocation(currentVersion) {
  const saved = isKiosk() ? null : readRaw();
  if (!saved) return { location: null, needsConfirm: false };
  if (!currentVersion || saved.version === currentVersion) return { location: saved, needsConfirm: false };
  if (saved.precision === 'zip' || saved.precision === 'user_selected') {
    try {
      const query = saved.precision === 'user_selected' && saved.keys.cd ? `?selectedCdKey=${encodeURIComponent(saved.keys.cd)}` : '';
      const result = await api(`/v1/lookup/zip/${saved.zip}${query}`);
      return { location: saveLocation(result), needsConfirm: false };
    } catch {
      // Fall through: the selected district may no longer touch this zip.
    }
  }
  clearLocation();
  return { location: null, needsConfirm: true };
}

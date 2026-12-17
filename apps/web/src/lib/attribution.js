import { isKiosk } from './location';

const KEY = 'afi.source';
const REFERRER_KEY = 'afi.referrer';
const TAGS = ['src', 'utm_source', 'utm_medium', 'utm_campaign'];

function session() {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Remembers `src` (event QR codes) and `utm_*` from the landing URL, and the host of the site that linked here, for
 * the rest of the browser session, so a visitor who browses before joining is still attributed. Call once at
 * startup. A URL with tags replaces older ones.
 */
export function captureAttribution(search = window.location.search, referrer = document.referrer) {
  try {
    const host = referrer ? new URL(referrer).hostname : '';
    if (host && host !== window.location.hostname && !session()?.getItem(REFERRER_KEY)) session()?.setItem(REFERRER_KEY, host);
  } catch {
    // not a URL
  }
  const params = new URLSearchParams(search);
  const found = {};
  for (const t of TAGS) {
    const v = params.get(t)?.trim().slice(0, 100);
    if (v) found[t] = v;
  }
  if (Object.keys(found).length) session()?.setItem(KEY, JSON.stringify(found));
}

/** The sign-up `source` body: stored tags plus kiosk mode. */
export function signupSource() {
  let tags = {};
  try {
    tags = JSON.parse(session()?.getItem(KEY) ?? '{}') ?? {};
  } catch {
    tags = {};
  }
  const source = {};
  for (const t of TAGS) if (typeof tags[t] === 'string') source[t] = tags[t];
  const referrer = session()?.getItem(REFERRER_KEY);
  if (referrer && /^[a-z0-9.-]{1,100}$/i.test(referrer)) source.referrer_host = referrer;
  if (isKiosk()) source.kiosk = true;
  return source;
}

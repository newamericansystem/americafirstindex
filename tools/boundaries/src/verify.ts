import { readFile } from 'node:fs/promises';
import { HOUSE_SEATS, sameDistrict, STATE_NAMES, toMapDistKey, type BoundaryType } from '@afi/shared';
import { REPO_ROOT, type Context } from './context.ts';
import { layerCounts, readArchive } from './pmtiles.ts';
import { getSetting, VERSION_KEY } from './settings.ts';
import { MAP_TILES_KEY, type MapTilesSetting } from './tiles.ts';

export type CheckPoint = {
  state: string;
  name: string;
  lon: number;
  lat: number;
  /**
   * Known, checked disagreements with Open States at this point: when our district code equals `ours`, the
   * mismatch is reported as a warning carrying `note` (which must cite the official source checked).
   */
  openStatesDiffers?: { type: 'cd' | 'sldu' | 'sldl'; ours: string; note: string }[];
};

/**
 * States whose U.S. House map changed for the 120th Congress. Until it convenes, Open States (and the members table)
 * still show the 119th Congress members elected under the old map, so a cd mismatch there is expected.
 */
const REDRAWN_FOR_120TH = ['AL', 'CA', 'FL', 'LA', 'NC', 'OH', 'TN', 'TX', 'UT'];
const CONGRESS_120_CONVENES = Date.parse('2027-01-03T17:00:00Z');

export type VerifyOptions = {
  states?: string[];
  /** Open States API key; without it the per-point comparison fails unless `skipOpenStates`. */
  openStatesKey?: string;
  skipOpenStates?: boolean;
  checkPointsPath?: string;
  /** Pause between Open States requests, to stay within the key's rate limit. */
  openStatesDelayMs?: number;
  /** Base wait before retrying a failed Open States request (multiplied by the attempt number). */
  openStatesRetryMs?: number;
  fetch?: typeof fetch;
  /** Current time, for tests. */
  now?: number;
};

/** Expected district counts that are known exactly; other states only need at least one. */
const KNOWN_CHAMBERS: Record<string, { sldu: number; sldl: number }> = { TX: { sldu: 31, sldl: 150 }, NE: { sldu: 49, sldl: 0 } };
const NO_LEGISLATIVE_DISTRICTS = ['DC'];

export { sameDistrict };

type OpenStatesPerson = {
  name: string;
  current_role?: { org_classification?: string; district?: string; division_id?: string } | null;
  jurisdiction?: { classification?: string; name?: string } | null;
};

/** Open States kept answering 429 (usually the key's daily quota): not a problem with the boundaries. */
class OpenStatesRateLimited extends Error {}
/** Open States timed out or kept failing on the server side: its outage, not a problem with the boundaries. */
class OpenStatesUnavailable extends Error {}

async function openStatesGeo(key: string, p: CheckPoint, fetchImpl: typeof fetch, retryMs: number): Promise<OpenStatesPerson[]> {
  const url = `https://v3.openstates.org/people.geo?lat=${p.lat}&lng=${p.lon}&per_page=50`;
  for (let attempt = 1; ; attempt++) {
    let res: Response;
    try {
      res = await fetchImpl(url, { headers: { 'X-API-KEY': key }, signal: AbortSignal.timeout(20_000) });
    } catch (err) {
      // Timeouts and dropped connections are transient; retry them like a 5xx.
      if (attempt >= 4) throw new OpenStatesUnavailable(`${(err as Error).message} after ${attempt} attempts`);
      await new Promise((r) => setTimeout(r, retryMs * attempt));
      continue;
    }
    if (res.ok) return ((await res.json()) as { results: OpenStatesPerson[] }).results;
    if (res.status === 429 && attempt >= 4) throw new OpenStatesRateLimited(`Open States people.geo: HTTP 429 after ${attempt} attempts`);
    if (res.status >= 500 && attempt >= 4) throw new OpenStatesUnavailable(`HTTP ${res.status} after ${attempt} attempts`);
    if (res.status < 500 && res.status !== 429) throw new Error(`Open States people.geo: HTTP ${res.status}`);
    await new Promise((r) => setTimeout(r, retryMs * attempt));
  }
}

export async function verify(ctx: Context, opts: VerifyOptions = {}) {
  const failures: string[] = [];
  const warnings: string[] = [];
  const db = ctx.pool;
  const scope = opts.states?.length ? opts.states : Object.keys(STATE_NAMES);
  const fail = (m: string) => failures.push(m);

  const { rows: countRows } = await db.query<{ type: BoundaryType; state: string; n: number }>(
    'SELECT type, state, count(*)::int AS n FROM boundaries GROUP BY type, state',
  );
  const count = (type: BoundaryType, state: string) => countRows.find((r) => r.type === type && r.state === state)?.n ?? 0;
  const total = (type: BoundaryType) => countRows.filter((r) => r.type === type).reduce((a, r) => a + r.n, 0);

  // States and counties come from national files and are always loaded in full.
  if (total('state') !== 51) fail(`state: ${total('state')} rows, expected 51 (50 states + DC)`);
  for (const st of Object.keys(STATE_NAMES)) if (!count('state', st)) fail(`state: ${st} missing`);
  if (total('county') < 3100 || total('county') > 3300) fail(`county: ${total('county')} rows, expected about 3,200`);

  for (const st of scope) {
    const seats = HOUSE_SEATS[st] ?? 0;
    if (count('cd', st) !== seats) fail(`cd: ${st} has ${count('cd', st)} districts, apportionment is ${seats}`);
    if (!count('county', st)) fail(`county: ${st} has none`);
    if (!count('vtd', st)) fail(`vtd: ${st} has none`);
    if (NO_LEGISLATIVE_DISTRICTS.includes(st)) continue;
    const known = KNOWN_CHAMBERS[st];
    for (const type of ['sldu', 'sldl'] as const) {
      const n = count(type, st);
      if (known ? n !== known[type] : n === 0) fail(`${type}: ${st} has ${n}${known ? `, expected ${known[type]}` : ''}`);
    }
  }
  if (!opts.states?.length) {
    if (total('cd') !== 435) fail(`cd: ${total('cd')} rows, expected 435`);
    if (total('vtd') < 150_000) fail(`vtd: ${total('vtd')} rows, expected about 175,000`);
  }

  const { rows: missingMembers } = await db.query<{ dist_key: string; full_name: string }>(
    `SELECT m.dist_key, m.full_name FROM members m
     WHERE m.is_current AND m.chamber = 'house' AND m.dist_key IS NOT NULL AND m.state = ANY($1)
       AND NOT EXISTS (SELECT 1 FROM boundaries b WHERE b.type = 'cd' AND b.key = m.dist_key)`,
    [scope],
  );
  for (const m of missingMembers) fail(`cd: current member ${m.full_name} (${m.dist_key}) has no boundary`);
  const { rows: memberCount } = await db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM members WHERE is_current AND chamber = 'house'",
  );
  if (!memberCount[0]!.n) warnings.push('members table is empty; run the member sync to check districts against members');

  const { rows: zipRows } = await db.query<{ zips: number; resolved: number }>(
    `SELECT count(*)::int AS zips,
            count(*) FILTER (WHERE EXISTS (
              SELECT 1 FROM zip_boundaries zb WHERE zb.zip = z.zip AND zb.type = 'cd' AND zb.share >= 0.98))::int AS resolved
     FROM zip_codes z WHERE z.state = ANY($1)`,
    [scope],
  );
  const { zips, resolved } = zipRows[0]!;
  if (!opts.states?.length && zips < 30_000) fail(`zip_codes: ${zips} rows, expected about 33,000`);
  if (!zips) fail('zip_codes: none; run build-zips');
  // A national figure: single states range widely (Texas metros split many zips), so subsets only report it.
  else if (!opts.states?.length && resolved / zips < 0.85) fail(`zip_codes: only ${((resolved / zips) * 100).toFixed(1)}% resolve a House district (need 85%)`);

  const version = await getSetting<string>(db, VERSION_KEY);
  const tiles = await getSetting<MapTilesSetting>(db, MAP_TILES_KEY);
  if (!tiles) {
    fail('map.tiles is not set; run publish-tiles');
  } else {
    if (tiles.version !== version) fail(`map.tiles was built from boundaries ${tiles.version}, current is ${version}; run publish-tiles`);
    try {
      const inTiles = layerCounts((await readArchive(tiles.url)).metadata);
      for (const type of ['state', 'cd', 'sldu', 'sldl', 'county', 'vtd'] as const) {
        if ((inTiles[type] ?? 0) !== total(type)) fail(`tiles: layer ${type} has ${inTiles[type] ?? 0} features, boundaries has ${total(type)}`);
      }
    } catch (err) {
      fail(`tiles: could not read ${tiles.url}: ${(err as Error).message}`);
    }
  }

  const points = (JSON.parse(await readFile(opts.checkPointsPath ?? `${REPO_ROOT}data/boundaries/check-points.json`, 'utf8')) as CheckPoint[]).filter(
    (p) => scope.includes(p.state),
  );
  const key = opts.openStatesKey;
  if (!key && !opts.skipOpenStates) fail('OPENSTATES_API_KEY is not set (pass --skip-openstates to check points without it)');
  const fetchImpl = opts.fetch ?? fetch;
  const now = opts.now ?? Date.now();
  let federalSeen = false;
  let rateLimited = false;
  let unavailableInARow = 0;
  for (const [i, p] of points.entries()) {
    const { rows } = await db.query<{ type: BoundaryType; key: string; code: string; name: string }>(
      'SELECT type, key, code, name FROM boundaries WHERE ST_Intersects(geom, ST_SetSRID(ST_MakePoint($1, $2), 4326)) ORDER BY type, key',
      [p.lon, p.lat],
    );
    const ours = (t: BoundaryType) => rows.find((r) => r.type === t);
    const label = `${p.state} ${p.name}`;
    if (ours('state')?.key !== p.state) {
      fail(`point ${label}: inside ${ours('state')?.key ?? 'no state'}`);
      continue;
    }
    for (const t of ['cd', 'county', 'vtd'] as const) {
      if (!ours(t) && !(t === 'cd' && !HOUSE_SEATS[p.state])) fail(`point ${label}: no ${t}`);
    }
    if (!key || opts.skipOpenStates || rateLimited) continue;

    if (i > 0) await new Promise((r) => setTimeout(r, opts.openStatesDelayMs ?? 6500));
    let people: OpenStatesPerson[];
    try {
      people = await openStatesGeo(key, p, fetchImpl, opts.openStatesRetryMs ?? 15_000);
    } catch (err) {
      if (err instanceof OpenStatesUnavailable) {
        // One slow answer says nothing about the boundaries: skip this comparison, keep going.
        unavailableInARow++;
        warnings.push(`Open States unavailable at point ${label} (${err.message}): comparison skipped for this point`);
        if (unavailableInARow >= 3) {
          rateLimited = true;
          warnings.push(`Open States failed ${unavailableInARow} points in a row: comparison skipped for the remaining ${points.length - i - 1} points; rerun verify later`);
        }
        continue;
      }
      if (!(err instanceof OpenStatesRateLimited)) throw err;
      // A used-up quota says nothing about the boundaries: keep checking geometry, skip the remaining comparisons.
      rateLimited = true;
      warnings.push(
        `Open States rate limit (HTTP 429): comparison skipped from point ${label} on (${points.length - i} of ${points.length} points); rerun verify once the key's quota resets`,
      );
      continue;
    }
    unavailableInARow = 0;
    for (const person of people) {
      const role = person.current_role;
      if (!role?.district) continue;
      const federal = person.jurisdiction?.classification === 'country';
      let type: BoundaryType | null = null;
      if (federal && role.org_classification === 'lower') type = 'cd';
      else if (!federal && role.org_classification === 'upper') type = 'sldu';
      else if (!federal && role.org_classification === 'legislature' && p.state === 'NE') type = 'sldu';
      else if (!federal && role.org_classification === 'lower') type = 'sldl';
      if (!type || NO_LEGISLATIVE_DISTRICTS.includes(p.state)) continue;
      const mine = ours(type);
      const known = p.openStatesDiffers?.find((d) => d.type === type && mine && d.ours === mine.code);
      if (type === 'cd') {
        federalSeen = true;
        const theirs = toMapDistKey(role.district.includes('-') ? role.district : `${p.state}-${role.district}`);
        if (theirs === mine?.key) continue;
        const msg = `point ${label}: cd ${mine?.key ?? 'none'}, Open States ${role.district} (${person.name})`;
        if (known) warnings.push(`${msg}: ${known.note}`);
        else if (now < CONGRESS_120_CONVENES && REDRAWN_FOR_120TH.includes(p.state)) {
          warnings.push(`${msg}: new map; Open States shows the 119th Congress until January 3, 2027`);
        } else fail(msg);
      } else if (!mine || !sameDistrict(role.district, mine)) {
        const msg = `point ${label}: ${type} ${mine ? `${mine.code} "${mine.name}"` : 'none'}, Open States "${role.district}" (${person.name})`;
        if (known) warnings.push(`${msg}: ${known.note}`);
        else fail(msg);
      }
    }
  }
  if (key && !opts.skipOpenStates && points.length && !federalSeen) {
    // Open States did not return U.S. House members: check each point's district against current members instead.
    for (const p of points) {
      if (!HOUSE_SEATS[p.state]) continue;
      const { rows } = await db.query<{ key: string; member: string | null }>(
        `SELECT b.key, m.full_name AS member FROM boundaries b
         LEFT JOIN members m ON m.dist_key = b.key AND m.is_current AND m.chamber = 'house'
         WHERE b.type = 'cd' AND ST_Intersects(b.geom, ST_SetSRID(ST_MakePoint($1, $2), 4326))`,
        [p.lon, p.lat],
      );
      if (!rows[0]?.member) warnings.push(`point ${p.state} ${p.name}: ${rows[0]?.key ?? 'no cd'} has no current House member (vacant or members not synced)`);
    }
  }

  ctx.log(`verify (${opts.states?.length ? scope.join(', ') : 'all states'}): ${points.length} check points`);
  for (const type of ['state', 'cd', 'sldu', 'sldl', 'county', 'vtd'] as const) ctx.log(`  ${type.padEnd(6)} ${total(type)}`);
  ctx.log(`  zips   ${zips} (${zips ? ((resolved / zips) * 100).toFixed(1) : 0}% resolve a House district)`);
  for (const w of warnings) ctx.log(`  warning: ${w}`);
  for (const f of failures) ctx.log(`  FAIL: ${f}`);
  ctx.log(failures.length ? `verify failed: ${failures.length} problem(s)` : 'verify passed');
  return { ok: failures.length === 0, failures, warnings };
}

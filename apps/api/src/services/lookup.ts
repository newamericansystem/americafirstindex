import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { and, eq, inArray, sql } from 'drizzle-orm';
import type { FastifyBaseLogger } from 'fastify';
import { members, ratings, siteSettings, type Db } from '@afi/db';
import { BOUNDARY_TYPES, type BoundaryType } from '@afi/shared';
import type { Config } from '../config.ts';
import { HttpError } from '../lib/http-errors.ts';
import { currentPeriod, toNumber } from './ratings.ts';

export type Precision = 'address' | 'device' | 'zip' | 'user_selected';
export type Level = BoundaryType;
export type BBox = [number, number, number, number];

export type MemberSummary = { bioguideId: string; name: string; party: string | null; rating: number | null };

export type Boundary = {
  type: Level;
  key: string;
  name: string;
  state: string;
  vintage: string;
  bbox: BBox;
  /** cd only: the current House member, or null when the seat is vacant. */
  member?: MemberSummary | null;
};

export type CandidateShare = { key: string; name: string; share: number; member?: MemberSummary | null };

export type LookupResult = {
  precision: Precision;
  zip: string | null;
  state: string | null;
  districts: Record<Level, Boundary | null>;
  candidates: { cd: CandidateShare[]; sldu: CandidateShare[]; sldl: CandidateShare[] };
  needsAddress: boolean;
  warnings: string[];
  version: string;
  /** Null only when no signing secret is available (see LOCATION_TOKEN_SECRET). */
  locationToken: string | null;
};

export type AddressInput = { line1: string; city?: string; state?: string; zip: string };

export type LocationTokenPayload = {
  /** Resolved boundary keys by level. */
  k: Partial<Record<Level, string>>;
  p: Precision;
  z: string | null;
  v: string;
};

/** A zip resolves a level only when nearly all of it lies in one boundary. */
export const RESOLVED_SHARE = 0.98;
const VERSION_TTL_MS = 30_000;
const GEOCODE_TIMEOUT_MS = 5_000;
const CANDIDATE_TYPES = ['cd', 'sldu', 'sldl'] as const;
const POINT_LEVEL_METHODS = ['Rooftop', 'Parcel', 'Interpolation', 'InterpolationOffset'];

const emptyDistricts = (): Record<Level, Boundary | null> =>
  Object.fromEntries(BOUNDARY_TYPES.map((t) => [t, null])) as unknown as Record<Level, Boundary | null>;

const round5 = (n: number) => Math.round(n * 1e5) / 1e5;

type BoundaryRow = {
  type: Level;
  key: string;
  name: string;
  state: string;
  vintage: string;
  xmin: number;
  ymin: number;
  xmax: number;
  ymax: number;
};

const bboxColumns = sql.raw(
  'ST_XMin(b.geom)::float8 AS xmin, ST_YMin(b.geom)::float8 AS ymin, ST_XMax(b.geom)::float8 AS xmax, ST_YMax(b.geom)::float8 AS ymax',
);

function toBoundary(r: BoundaryRow): Boundary {
  return {
    type: r.type,
    key: r.key,
    name: r.name,
    state: r.state.trim(),
    vintage: r.vintage,
    bbox: [round5(r.xmin), round5(r.ymin), round5(r.xmax), round5(r.ymax)],
  };
}

const base64url = (buf: Buffer) => buf.toString('base64url');

type GeocodeOutcome = { lon: number; lat: number; provider: 'azure_maps' | 'census' } | 'no_match' | 'error';

export type LookupServiceOptions = {
  db: Db;
  config: Pick<Config, 'APP_ENV' | 'AZURE_MAPS_KEY' | 'LOCATION_TOKEN_SECRET' | 'SESSION_SECRET'>;
  log: FastifyBaseLogger;
  fetch?: typeof fetch;
};

export function createLookupService({ db, config, log, fetch: fetchImpl = globalThis.fetch }: LookupServiceOptions) {
  const mapsKey = config.AZURE_MAPS_KEY?.startsWith('@Microsoft.KeyVault') ? undefined : config.AZURE_MAPS_KEY;
  if (config.AZURE_MAPS_KEY && !mapsKey) log.error('AZURE_MAPS_KEY Key Vault reference did not resolve; geocoding uses Census only');

  let tokenKey: Buffer | null;
  if (config.LOCATION_TOKEN_SECRET?.startsWith('@Microsoft.KeyVault')) {
    log.error('LOCATION_TOKEN_SECRET Key Vault reference did not resolve; location tokens are disabled');
    tokenKey = null;
  } else if (!config.LOCATION_TOKEN_SECRET && config.APP_ENV !== 'local') {
    log.error('LOCATION_TOKEN_SECRET is not set; location tokens are disabled');
    tokenKey = null;
  } else {
    tokenKey = config.LOCATION_TOKEN_SECRET
      ? Buffer.from(config.LOCATION_TOKEN_SECRET)
      : createHash('sha256').update(`location-token:${config.SESSION_SECRET}`).digest();
  }

  let versionCache: { value: string; expires: number } | null = null;

  async function boundariesVersion(): Promise<string> {
    if (versionCache && versionCache.expires > Date.now()) return versionCache.value;
    const [row] = await db
      .select({ value: siteSettings.value })
      .from(siteSettings)
      .where(eq(siteSettings.key, 'boundaries.version'))
      .limit(1);
    const value = typeof row?.value === 'string' ? row.value : '';
    versionCache = { value, expires: Date.now() + VERSION_TTL_MS };
    return value;
  }

  /** Current House members (with their current final rating) for the given district keys. */
  async function memberSummaries(keys: string[]): Promise<Map<string, MemberSummary>> {
    const out = new Map<string, MemberSummary>();
    if (!keys.length) return out;
    const rows = await db
      .select({ distKey: members.distKey, bioguideId: members.bioguideId, name: members.fullName, party: members.party })
      .from(members)
      .where(and(eq(members.isCurrent, true), eq(members.chamber, 'house'), inArray(members.distKey, keys)));
    const period = rows.length ? await currentPeriod(db, 'house') : null;
    const finals = new Map<string, number | null>();
    if (period) {
      const rated = await db
        .select({ distKey: ratings.distKey, final: ratings.final })
        .from(ratings)
        .where(and(eq(ratings.periodId, period.id), inArray(ratings.distKey, keys)));
      for (const r of rated) finals.set(r.distKey, toNumber(r.final));
    }
    for (const r of rows) {
      out.set(r.distKey!, { bioguideId: r.bioguideId, name: r.name, party: r.party, rating: finals.get(r.distKey!) ?? null });
    }
    return out;
  }

  async function attachMembers(districts: Record<Level, Boundary | null>, candidates?: CandidateShare[]) {
    const keys = [...new Set([districts.cd?.key, ...(candidates ?? []).map((c) => c.key)].filter((k): k is string => !!k))];
    const found = await memberSummaries(keys);
    if (districts.cd) districts.cd.member = found.get(districts.cd.key) ?? null;
    for (const c of candidates ?? []) c.member = found.get(c.key) ?? null;
  }

  function signToken(payload: LocationTokenPayload): string | null {
    if (!tokenKey) return null;
    const body = base64url(Buffer.from(JSON.stringify(payload)));
    return `${body}.${base64url(createHmac('sha256', tokenKey).update(body).digest())}`;
  }

  /** The payload of a token signed by us for the current boundaries version, else null. */
  async function verifyLocationToken(token: string): Promise<LocationTokenPayload | null> {
    if (!tokenKey || typeof token !== 'string') return null;
    const [body, sig, extra] = token.split('.');
    if (!body || !sig || extra !== undefined) return null;
    const expected = createHmac('sha256', tokenKey).update(body).digest();
    const given = Buffer.from(sig, 'base64url');
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
    let payload: LocationTokenPayload;
    try {
      payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    } catch {
      return null;
    }
    return payload.v === (await boundariesVersion()) ? payload : null;
  }

  async function finish(result: Omit<LookupResult, 'version' | 'locationToken'>): Promise<LookupResult> {
    const version = await boundariesVersion();
    const k: Partial<Record<Level, string>> = {};
    for (const t of BOUNDARY_TYPES) if (result.districts[t]) k[t] = result.districts[t]!.key;
    return { ...result, version, locationToken: signToken({ k, p: result.precision, z: result.zip, v: version }) };
  }

  /**
   * Every boundary containing the point, plus the containing ZCTA (falling back to the zip the user entered).
   * Null when the point is outside every state.
   */
  async function lookupByPoint(
    lon: number,
    lat: number,
    precision: 'address' | 'device',
    enteredZip?: string,
  ): Promise<LookupResult | null> {
    const point = sql`ST_SetSRID(ST_MakePoint(${lon}, ${lat}), 4326)`;
    const { rows } = await db.execute<BoundaryRow>(sql`
      SELECT DISTINCT ON (b.type) b.type, b.key, b.name, b.state, b.vintage, ${bboxColumns}
      FROM boundaries b
      WHERE ST_Intersects(b.geom, ${point})
      ORDER BY b.type, b.key`);
    const districts = emptyDistricts();
    for (const r of rows) districts[r.type] = toBoundary(r);
    if (!districts.state) return null;
    const { rows: zipRows } = await db.execute<{ zip: string }>(
      sql`SELECT zip FROM zip_codes WHERE ST_Intersects(geom, ${point}) ORDER BY zip LIMIT 1`,
    );
    const containingZip = zipRows[0]?.zip ?? null;
    await attachMembers(districts);
    return finish({
      precision,
      zip: containingZip ?? enteredZip ?? null,
      state: districts.state.key,
      districts,
      candidates: { cd: [], sldu: [], sldl: [] },
      needsAddress: false,
      warnings: containingZip && enteredZip && containingZip !== enteredZip ? ['zip_mismatch'] : [],
    });
  }

  async function lookupByZip(zip: string, selectedCdKey?: string): Promise<LookupResult> {
    const [zipRow] = (await db.execute<{ state: string }>(sql`SELECT state FROM zip_codes WHERE zip = ${zip}`)).rows;
    const districts = emptyDistricts();
    const candidates: LookupResult['candidates'] = { cd: [], sldu: [], sldl: [] };
    if (!zipRow) {
      if (selectedCdKey) throw new HttpError(400, 'invalid_selection', 'That district is not in this zip code');
      return finish({ precision: 'zip', zip, state: null, districts, candidates, needsAddress: true, warnings: [] });
    }

    const { rows } = await db.execute<BoundaryRow & { share: number }>(sql`
      SELECT zb.type, zb.boundary_key AS key, zb.share::float8 AS share, b.name, b.state, b.vintage, ${bboxColumns}
      FROM zip_boundaries zb
      JOIN boundaries b ON b.type = zb.type AND b.key = zb.boundary_key
      WHERE zb.zip = ${zip}
      ORDER BY zb.type, zb.share DESC, zb.boundary_key`);
    for (const type of BOUNDARY_TYPES) {
      const ofType = rows.filter((r) => r.type === type);
      const top = ofType[0];
      if (!top) continue;
      if (top.share >= RESOLVED_SHARE) districts[type] = toBoundary(top);
      else if ((CANDIDATE_TYPES as readonly string[]).includes(type)) {
        candidates[type as (typeof CANDIDATE_TYPES)[number]] = ofType.map((r) => ({ key: r.key, name: r.name, share: r.share }));
      }
    }

    let precision: Precision = 'zip';
    if (selectedCdKey && selectedCdKey !== districts.cd?.key) {
      const chosen = rows.find((r) => r.type === 'cd' && r.key === selectedCdKey);
      if (!chosen || districts.cd) throw new HttpError(400, 'invalid_selection', 'That district is not in this zip code');
      districts.cd = toBoundary(chosen);
      precision = 'user_selected';
    }
    await attachMembers(districts, candidates.cd);
    return finish({
      precision,
      zip,
      state: zipRow.state.trim(),
      districts,
      candidates,
      needsAddress: !districts.cd && candidates.cd.length > 0,
      warnings: [],
    });
  }

  async function azureGeocode(a: AddressInput): Promise<GeocodeOutcome> {
    const params = new URLSearchParams({ 'api-version': '2023-06-01', addressLine: a.line1, postalCode: a.zip, countryRegion: 'US', top: '1' });
    if (a.city) params.set('locality', a.city);
    if (a.state) params.set('adminDistrict', a.state);
    try {
      const res = await fetchImpl(`https://atlas.microsoft.com/geocode?${params}`, {
        headers: { 'subscription-key': mapsKey! },
        signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS),
      });
      if (!res.ok) return 'error';
      const body = (await res.json()) as {
        features?: {
          geometry?: { coordinates?: [number, number] };
          properties?: { confidence?: string; type?: string; geocodePoints?: { calculationMethod?: string }[] };
        }[];
      };
      const f = body.features?.[0];
      const coords = f?.geometry?.coordinates;
      const props = f?.properties;
      if (!coords || !props || !['High', 'Medium'].includes(props.confidence ?? '')) return 'no_match';
      const addressLevel =
        props.type === 'Address' || (props.geocodePoints ?? []).some((p) => POINT_LEVEL_METHODS.includes(p.calculationMethod ?? ''));
      return addressLevel ? { lon: coords[0], lat: coords[1], provider: 'azure_maps' } : 'no_match';
    } catch {
      return 'error';
    }
  }

  async function censusGeocode(a: AddressInput): Promise<GeocodeOutcome> {
    const oneLine = [a.line1, a.city, [a.state, a.zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    const params = new URLSearchParams({ address: oneLine, benchmark: 'Public_AR_Current', format: 'json' });
    try {
      const res = await fetchImpl(`https://geocoding.geo.census.gov/geocoder/locations/onelineaddress?${params}`, {
        signal: AbortSignal.timeout(GEOCODE_TIMEOUT_MS),
      });
      if (!res.ok) return 'error';
      const body = (await res.json()) as { result?: { addressMatches?: { coordinates?: { x: number; y: number } }[] } };
      const c = body.result?.addressMatches?.[0]?.coordinates;
      return c && Number.isFinite(c.x) && Number.isFinite(c.y) ? { lon: c.x, lat: c.y, provider: 'census' } : 'no_match';
    } catch {
      return 'error';
    }
  }

  /** Azure Maps, then the Census Geocoder. Logs only the provider and outcome, never the address. */
  async function geocode(address: AddressInput): Promise<{ lon: number; lat: number; provider: string }> {
    const outcomes: GeocodeOutcome[] = [];
    for (const [provider, run] of [
      ['azure_maps', mapsKey ? azureGeocode : null],
      ['census', censusGeocode],
    ] as const) {
      if (!run) continue;
      const outcome = await run(address);
      log.info({ provider, outcome: typeof outcome === 'string' ? outcome : 'match' }, 'geocode');
      if (typeof outcome !== 'string') return outcome;
      outcomes.push(outcome);
    }
    if (outcomes.every((o) => o === 'error')) {
      throw new HttpError(502, 'geocoding_unavailable', 'Address lookup is temporarily unavailable. Try your zip code instead.');
    }
    throw new HttpError(422, 'address_not_found', "We couldn't find that address. Check it, or use your zip code.");
  }

  async function lookupByAddress(address: AddressInput): Promise<LookupResult> {
    const { lon, lat } = await geocode(address);
    const result = await lookupByPoint(lon, lat, 'address', address.zip);
    if (!result) throw new HttpError(422, 'outside_us', 'That address is not in the United States');
    return result;
  }

  async function lookupByDevice(lon: number, lat: number): Promise<LookupResult> {
    const result = await lookupByPoint(lon, lat, 'device');
    if (!result) throw new HttpError(422, 'outside_us', 'That location is not in the United States');
    return result;
  }

  return { boundariesVersion, lookupByZip, lookupByAddress, lookupByDevice, lookupByPoint, geocode, verifyLocationToken };
}

export type LookupService = ReturnType<typeof createLookupService>;

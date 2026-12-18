import type { FastifyInstance, FastifyPluginAsync } from 'fastify';
import { and, asc, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import { z } from 'zod';
import { endorsements, localOfficials, members, ratingPeriods, ratings, stateLegislators } from '@afi/db';
import { normalizeCode, STATE_NAMES, type BoundaryType } from '@afi/shared';
import { HttpError } from '../lib/http-errors.ts';
import { toPublicEndorsement } from './endorsements.ts';
import { toResponse as memberSummary } from './members.ts';
import { toNumber } from '../services/ratings.ts';
import { todayYmd, upcomingElections } from '../services/elections.ts';

const LEVELS = ['cd', 'sldu', 'sldl', 'county', 'vtd'] as const;
type Level = (typeof LEVELS)[number];
type Keys = { state: string } & Partial<Record<Level, string | null>>;

const key = z.string().trim().min(1).max(40).optional();
const Query = z.object({
  state: z
    .string()
    .regex(/^[A-Za-z]{2}$/, 'two-letter state code')
    .transform((s) => s.toUpperCase())
    .refine((s) => s in STATE_NAMES, 'Unknown state'),
  cd: key,
  sldu: key,
  sldl: key,
  county: key,
  vtd: key,
  zip: z.string().regex(/^\d{5}$/).optional(),
  precision: z.enum(['zip', 'address', 'device', 'user_selected']).optional(),
});

/** Same buckets as the web's `finalColorBucket`. */
function bucket(final: number | null) {
  if (final == null || !Number.isFinite(final)) return null;
  if (final <= 0.5) return 'red';
  if (final <= 0.8) return 'orange';
  return 'green';
}

const unknownBoundary = (detail: string) => new HttpError(400, 'unknown_boundary', detail);

const STATE_OFFICES = ['state_senate', 'state_house', 'governor', 'statewide'] as const;

type BoundaryRow = { type: BoundaryType; key: string; code: string; name: string; state: string; vintage: string; county: string | null };
type LegislatorRow = typeof stateLegislators.$inferSelect;

/** Photos are served only from our thumbnails (copied daily by the jobs app), never from the legislature's site. */
function legislatorSummary(l: LegislatorRow, media: FastifyInstance['media']) {
  return {
    id: l.id,
    name: l.name,
    party: l.party,
    chamber: l.chamber,
    district: l.district,
    boundaryKey: l.boundaryKey,
    email: l.email,
    phone: l.phone,
    districtPhone: l.districtPhone,
    imageUrl: l.photoPath && media ? media.urlFor(l.photoPath) : null,
    websiteUrl: l.websiteUrl,
  };
}

/**
 * Everything public about one location, one query per section: boundaries, members, ratings, endorsements, state
 * legislators, local officials. The keys are validated against `boundaries`, so a client can only ask about real
 * places; the response holds public data only, which is why anonymous keys can be trusted.
 */
export async function buildMyDistrict(
  app: FastifyInstance,
  keys: Keys,
  location: { zip: string | null; precision: string | null },
  { lenient = false }: { lenient?: boolean } = {},
) {
  const db = app.db;
  const wanted: [BoundaryType, string][] = [['state', keys.state]];
  for (const level of LEVELS) if (keys[level]) wanted.push([level, keys[level]!]);

  // 1. Boundaries
  const { rows: found } = await db.execute<BoundaryRow>(sql`
    SELECT type, key, code, name, state, vintage, county FROM boundaries
    WHERE (type::text, key) IN (${sql.join(
      wanted.map(([t, k]) => sql`(${t}, ${k})`),
      sql`, `,
    )})`);
  const byType = new Map(found.map((b) => [b.type, b]));
  // Lenient (a signed-in user's stored keys, which a boundary reload can leave behind): drop the keys that no longer
  // match and say the location needs confirming, rather than answering 400 and showing them nothing.
  let stale = false;
  const reject = (t: BoundaryType, detail: string) => {
    if (!lenient || t === 'state') throw unknownBoundary(detail);
    stale = true;
    byType.delete(t);
    keys = { ...keys, [t]: null };
  };
  for (const [t, k] of wanted) {
    const b = byType.get(t);
    if (!b || b.key !== k) reject(t, `Unknown ${t} boundary ${k}`);
    else if (b.state !== keys.state) reject(t, `${k} is not in ${keys.state}`);
  }
  if (keys.vtd && keys.county && byType.get('vtd')!.county !== keys.county) {
    reject('vtd', `${keys.vtd} is not in county ${keys.county}`);
  }
  const district = (t: Level) => {
    const b = byType.get(t);
    return b ? { key: b.key, code: b.code, name: b.name, vintage: b.vintage } : null;
  };
  const cd = keys.cd ?? null;

  // 2. Members: the House member for the district and both senators.
  const memberRows = await db
    .select()
    .from(members)
    .where(
      and(
        eq(members.isCurrent, true),
        or(
          cd ? and(eq(members.chamber, 'house'), eq(members.distKey, cd)) : undefined,
          and(eq(members.chamber, 'senate'), eq(members.state, keys.state)),
        ),
      ),
    )
    .orderBy(asc(members.lastName));
  const house = memberRows.find((m) => m.chamber === 'house') ?? null;
  const senators = memberRows.filter((m) => m.chamber === 'senate');

  // 3. Ratings: the district's House history and the senators' Senate ratings, oldest first.
  const senatorIds = senators.map((s) => s.bioguideId);
  const ratingRows = !cd && !senatorIds.length ? [] : await db
    .select({ period: ratingPeriods, rating: ratings })
    .from(ratings)
    .innerJoin(ratingPeriods, eq(ratingPeriods.id, ratings.periodId))
    .where(
      and(
        eq(ratingPeriods.status, 'published'),
        or(
          cd ? and(eq(ratingPeriods.chamber, 'house'), eq(ratings.distKey, cd)) : undefined,
          senatorIds.length ? and(eq(ratingPeriods.chamber, 'senate'), inArray(ratings.bioguideId, senatorIds)) : undefined,
        ),
      ),
    )
    .orderBy(asc(ratingPeriods.publishedAt));
  const ratingFor = (rows: typeof ratingRows) => {
    const latest = rows.at(-1);
    if (!latest) return null;
    const final = toNumber(latest.rating.final);
    return {
      final,
      bucket: bucket(final),
      role: latest.rating.roleLabel,
      periodLabel: latest.period.label,
      publishedAt: latest.period.publishedAt,
      history: rows.map(({ period, rating }) => ({
        periodLabel: period.label,
        publishedAt: period.publishedAt,
        final: toNumber(rating.final),
      })),
    };
  };
  const houseRating = ratingFor(ratingRows.filter((r) => r.period.chamber === 'house'));

  // 4. Endorsements: this House seat, this state's Senate seats, and state offices.
  const endorsementRows = await db
    .select()
    .from(endorsements)
    .where(
      and(
        eq(endorsements.status, 'published'),
        or(
          cd ? and(eq(endorsements.officeLevel, 'us_house'), eq(endorsements.distKey, cd)) : undefined,
          and(inArray(endorsements.officeLevel, ['us_senate', ...STATE_OFFICES]), eq(endorsements.state, keys.state)),
        ),
      ),
    )
    .orderBy(desc(endorsements.electionCycle), asc(endorsements.sortOrder), asc(endorsements.candidateName));

  // 5. State legislators for both chambers (several for a multi-member district).
  const legislatorKeys = [keys.sldu, keys.sldl].filter((k): k is string => !!k);
  const legislators = legislatorKeys.length
    ? await db
        .select()
        .from(stateLegislators)
        .where(and(eq(stateLegislators.isCurrent, true), inArray(stateLegislators.boundaryKey, legislatorKeys)))
        .orderBy(asc(stateLegislators.name))
    : [];
  const chamberOf = (k: string | null | undefined) => {
    const list = k ? legislators.filter((l) => l.boundaryKey === k).map((l) => legislatorSummary(l, app.media)) : [];
    return { legislator: list[0] ?? null, legislators: list };
  };

  /** A state-legislative endorsement's district matches by boundary key or code ("14" or "TX-U-14"). */
  const inDistrict = (e: typeof endorsements.$inferSelect, level: 'sldu' | 'sldl') => {
    const b = byType.get(level);
    if (!b || !e.district) return false;
    return e.district === b.key || normalizeCode(e.district) === normalizeCode(b.code);
  };
  const stateEndorsements = endorsementRows
    .filter(
      (e) =>
        e.officeLevel === 'governor' ||
        e.officeLevel === 'statewide' ||
        (e.officeLevel === 'state_senate' && inDistrict(e, 'sldu')) ||
        (e.officeLevel === 'state_house' && inDistrict(e, 'sldl')),
    )
    .map((e) => {
      // The incumbent is derived at read time, never stored on the endorsement.
      const level = e.officeLevel === 'state_senate' ? 'sldu' : e.officeLevel === 'state_house' ? 'sldl' : null;
      const incumbents = level ? legislators.filter((l) => l.boundaryKey === byType.get(level)?.key) : [];
      return { ...toPublicEndorsement(app, e, null), incumbents: incumbents.map((l) => legislatorSummary(l, app.media)) };
    });
  const houseEndorsement = endorsementRows.find((e) => e.officeLevel === 'us_house') ?? null;

  // 6. Local officials: the county's, then statewide offices.
  const local = await db
    .select()
    .from(localOfficials)
    .where(
      and(
        eq(localOfficials.state, keys.state),
        eq(localOfficials.status, 'published'),
        keys.county ? or(eq(localOfficials.countyKey, keys.county), isNull(localOfficials.countyKey)) : isNull(localOfficials.countyKey),
      ),
    )
    .orderBy(sql`${localOfficials.countyKey} IS NULL`, asc(localOfficials.sortOrder), asc(localOfficials.officeTitle));

  // 7. Upcoming published elections: statewide ones, and district-scoped ones covering one of these boundaries.
  const electionItems = await upcomingElections(db, keys.state, todayYmd(), LEVELS.map((l) => byType.get(l)?.key));

  return {
    location: {
      zip: location.zip,
      state: keys.state,
      stateName: STATE_NAMES[keys.state] ?? keys.state,
      precision: location.precision,
      districts: Object.fromEntries(LEVELS.map((l) => [l, district(l)])),
      /** Some stored districts no longer exist (maps changed); the visitor should confirm their location. */
      needsReconfirm: stale,
    },
    federal: {
      house: {
        distKey: cd,
        member: house ? memberSummary(house) : null,
        rating: houseRating,
        endorsement: houseEndorsement ? toPublicEndorsement(app, houseEndorsement, house?.bioguideId ?? null) : null,
      },
      // Endorsements carry no Senate class, so they are listed for the state rather than per seat.
      senate: senators.map((s) => ({
        member: memberSummary(s),
        rating: ratingFor(ratingRows.filter((r) => r.period.chamber === 'senate' && r.rating.bioguideId === s.bioguideId)),
        endorsement: null,
      })),
      senateEndorsements: endorsementRows
        .filter((e) => e.officeLevel === 'us_senate')
        .map((e) => toPublicEndorsement(app, e, null)),
    },
    state: {
      upper: chamberOf(keys.sldu),
      lower: chamberOf(keys.sldl),
      endorsements: stateEndorsements,
    },
    local: {
      officials: local.map((o) => ({
        id: o.id,
        countyKey: o.countyKey,
        officeTitle: o.officeTitle,
        officeCategory: o.officeCategory,
        name: o.name,
        party: o.party,
        termEnds: o.termEnds,
        nextElectionDate: o.nextElectionDate,
        websiteUrl: o.websiteUrl,
        imageUrl: o.imageUrl,
      })),
    },
    elections: electionItems,
    notices: [] as unknown[], // step 11
  };
}

const LegislatorQuery = z.object({ district: z.string().regex(/^[A-Z]{2}-[UL]-[0-9A-Z][0-9A-Z -]{0,30}$/, 'a state legislative district key') });

const myDistrict: FastifyPluginAsync = async (app) => {
  /** Current legislators for one state legislative district (Explore map clicks). */
  app.get('/v1/state-legislators', async (req, reply) => {
    const { district } = LegislatorQuery.parse(req.query);
    const rows = await app.db
      .select()
      .from(stateLegislators)
      .where(and(eq(stateLegislators.isCurrent, true), eq(stateLegislators.boundaryKey, district)))
      .orderBy(asc(stateLegislators.name));
    reply.header('cache-control', 'public, max-age=3600');
    return { district, legislators: rows.map((l) => legislatorSummary(l, app.media)) };
  });

  app.get('/v1/my-district', async (req, reply) => {
    const user = req.user;
    if (user?.state) {
      reply.header('cache-control', 'private, no-store');
      const body = await buildMyDistrict(
        app,
        { state: user.state, cd: user.cdKey, sldu: user.slduKey, sldl: user.sldlKey, county: user.countyKey, vtd: user.vtdKey },
        { zip: user.zip, precision: user.locationPrecision },
        { lenient: true },
      );
      if (user.needsReconfirm) body.location.needsReconfirm = true;
      return body;
    }
    const q = Query.parse(req.query);
    const body = await buildMyDistrict(app, q, { zip: q.zip ?? null, precision: q.precision ?? null });
    // Signed-in visitors without a resolved state fall back to the query, but their response stays private.
    reply.header('cache-control', user ? 'private, no-store' : 'public, max-age=600');
    if (!user) reply.header('vary', 'cookie');
    return body;
  });
};

export default myDistrict;

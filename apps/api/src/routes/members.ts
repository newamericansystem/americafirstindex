import type { FastifyPluginAsync } from 'fastify';
import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { billSponsors, bills, members } from '@afi/db';
import { insertMemberIfMissing, normalizeMemberDetail, refreshMemberBills } from '@afi/congress';
import { parseDistKey, parseFederalBillId } from '@afi/shared';
import { badRequest, HttpError, notFound } from '../lib/http-errors.ts';
import { bioguideIdParam as bioguideId } from '../lib/params.ts';

const BILLS_TTL_MS = 24 * 60 * 60 * 1000;
const UPSTREAM_TIMEOUT_MS = 8_000;
const UNKNOWN_ID_TTL_MS = 60 * 60 * 1000;
const MAX_UNKNOWN_IDS = 10_000;

type MemberRow = typeof members.$inferSelect;

/** The public member shape, also used by `/v1/my-district`. */
export function toResponse(m: MemberRow) {
  return {
    bioguideId: m.bioguideId,
    name: m.fullName,
    firstName: m.firstName,
    lastName: m.lastName,
    state: m.state,
    district: m.district,
    distKey: m.distKey,
    party: m.party,
    chamber: m.chamber,
    isCurrent: m.isCurrent,
    imageUrl: m.imageUrl,
    url: m.congressGovUrl,
    officialUrl: m.officialUrl,
    phone: m.phone,
    officeAddress: m.officeAddress,
  };
}

/** Concurrent callers with the same key share one in-flight promise. */
function singleFlight<T>() {
  const inflight = new Map<string, Promise<T>>();
  return (key: string, fn: () => Promise<T>): Promise<T> => {
    let p = inflight.get(key);
    if (!p) {
      p = fn().finally(() => inflight.delete(key));
      inflight.set(key, p);
    }
    return p;
  };
}

const ListQuery = z.object({
  state: z
    .string()
    .regex(/^[A-Za-z]{2}$/, 'two-letter state code')
    .transform((s) => s.toUpperCase()),
  chamber: z.enum(['house', 'senate']).optional(),
});

const LegislationQuery = z.object({
  limit: z.coerce.number().int().min(1).max(20).default(10),
});

const memberRoutes: FastifyPluginAsync = async (app) => {
  const lookupFlight = singleFlight<MemberRow | null>();
  const billsFlight = singleFlight<number>();
  const unknownUntil = new Map<string, number>();

  async function findMember(id: string): Promise<MemberRow | null> {
    const [row] = await app.db.select().from(members).where(eq(members.bioguideId, id)).limit(1);
    return row ?? null;
  }

  /** Former members drop out of the nightly list; fetch and store them the first time they're asked for. */
  async function lookupUpstream(id: string): Promise<MemberRow | null> {
    const congress = app.congress;
    if (!congress || (unknownUntil.get(id) ?? 0) > Date.now()) return null;
    return lookupFlight(id, async () => {
      let payload: unknown;
      try {
        payload = await congress.getMember(id, { signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
      } catch (err) {
        app.log.warn({ bioguideId: id, error: (err as Error).message }, 'Congress.gov member lookup failed');
        throw new HttpError(503, 'upstream_unavailable', 'Member data is temporarily unavailable');
      }
      if (!payload) {
        if (unknownUntil.size >= MAX_UNKNOWN_IDS) unknownUntil.clear();
        unknownUntil.set(id, Date.now() + UNKNOWN_ID_TTL_MS);
        return null;
      }
      await insertMemberIfMissing(app.db, normalizeMemberDetail(payload));
      return findMember(id);
    });
  }

  app.get('/v1/members', async (req, reply) => {
    const { state, chamber } = ListQuery.parse(req.query);
    const rows = await app.db
      .select()
      .from(members)
      .where(and(eq(members.isCurrent, true), eq(members.state, state), chamber ? eq(members.chamber, chamber) : undefined))
      .orderBy(asc(members.chamber), asc(members.district), asc(members.lastName), asc(members.fullName));
    reply.header('cache-control', 'public, max-age=300');
    return { members: rows.map(toResponse) };
  });

  app.get<{ Params: { distKey: string } }>('/v1/members/by-district/:distKey', async (req, reply) => {
    const dist = parseDistKey(req.params.distKey);
    if (!dist) throw badRequest('Invalid district key');
    const key = `${dist.state}-${dist.district}`;
    const [row] = await app.db
      .select()
      .from(members)
      .where(and(eq(members.distKey, key), eq(members.isCurrent, true), eq(members.chamber, 'house')))
      .limit(1);
    if (!row) throw new HttpError(404, 'vacant', `No current member for ${key}`);
    reply.header('cache-control', 'public, max-age=300');
    return toResponse(row);
  });

  app.get<{ Params: { bioguideId: string } }>('/v1/members/:bioguideId', async (req, reply) => {
    const id = bioguideId(req.params.bioguideId);
    const row = (await findMember(id)) ?? (await lookupUpstream(id));
    if (!row) throw notFound('Member not found');
    reply.header('cache-control', 'public, max-age=300');
    return toResponse(row);
  });

  app.get<{ Params: { bioguideId: string } }>(
    '/v1/members/:bioguideId/legislation',
    { config: { rateLimit: { max: 60, timeWindow: '1 minute' } } },
    async (req, reply) => {
      const id = bioguideId(req.params.bioguideId);
      const { limit } = LegislationQuery.parse(req.query);
      const member = await findMember(id);
      if (!member) throw notFound('Member not found');

      let stale = false;
      const fresh = member.billsSyncedAt && Date.now() - member.billsSyncedAt.getTime() < BILLS_TTL_MS;
      if (!fresh) {
        const congress = app.congress;
        if (!congress) {
          stale = true;
        } else {
          try {
            await billsFlight(id, () =>
              refreshMemberBills(app.db, congress, id, { limit: 20, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) }),
            );
          } catch (err) {
            stale = true;
            req.log.warn(
              { bioguideId: id, error: (err as Error).message },
              'Congress.gov legislation refresh failed; serving cached rows',
            );
          }
        }
      }

      // Bills this member sponsored (cosponsorships are served by /v1/legislation).
      const rows = await app.db
        .select({ bill: bills })
        .from(billSponsors)
        .innerJoin(bills, eq(bills.id, billSponsors.billId))
        .where(and(eq(billSponsors.personKind, 'member'), eq(billSponsors.personId, id), eq(billSponsors.role, 'sponsor')))
        .orderBy(sql`${bills.introducedDate} DESC NULLS LAST`, desc(bills.session), sql`length(${bills.id}) DESC`, desc(bills.id))
        .limit(limit);

      if (stale) reply.header('x-afi-stale', '1');
      reply.header('cache-control', `public, max-age=${stale ? 60 : 900}`);
      return {
        bills: rows.map(({ bill: b }) => {
          const ref = parseFederalBillId(b.id);
          return {
            congress: ref?.congress ?? Number(b.session),
            type: ref?.billType ?? null,
            number: ref?.billNumber ?? null,
            title: b.title,
            introducedDate: b.introducedDate,
            latestAction: b.latestActionText ? { text: b.latestActionText, date: b.latestActionDate } : null,
            url: b.url,
          };
        }),
      };
    },
  );
};

export default memberRoutes;

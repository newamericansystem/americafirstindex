import type { FastifyPluginAsync } from 'fastify';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { bills, trackedBills } from '@afi/db';
import { STATE_NAMES } from '@afi/shared';
import { billResponse } from '../services/bills.ts';

/** Sponsored bills count when their latest action is this recent. */
export const SPONSORED_WINDOW_DAYS = 120;
/** At most this many sponsored bills per person. */
export const SPONSORED_PER_PERSON = 10;

const list = (re: RegExp, max: number, what: string) =>
  z
    .string()
    .optional()
    .transform((s) => [...new Set((s ?? '').split(',').map((v) => v.trim()).filter(Boolean))])
    .refine((ids) => ids.length <= max, `At most ${max} ${what}`)
    .refine((ids) => ids.every((id) => re.test(id)), `Invalid ${what}`);

const Query = z.object({
  state: z
    .string()
    .regex(/^[A-Za-z]{2}$/, 'two-letter state code')
    .transform((s) => s.toUpperCase())
    .refine((s) => s in STATE_NAMES, 'Unknown state'),
  members: list(/^[A-Z]\d{6}$/, 4, 'members'),
  legislators: list(/^ocd-person\/[0-9a-f-]{36}$/, 6, 'legislators'),
});

type SponsoredRow = {
  person_kind: string;
  person_id: string;
  role: string;
  id: string;
};

/**
 * `GET /v1/legislation?state=TX&members=<bioguideIds>&legislators=<openStatesIds>`: published tracked bills for
 * Congress and the state, then bills the given people sponsored or cosponsored with action in the last 120 days.
 */
const legislationRoutes: FastifyPluginAsync = async (app) => {
  app.get('/v1/legislation', async (req, reply) => {
    const { state, members, legislators } = Query.parse(req.query);
    const jurisdictions = ['us', state.toLowerCase()];

    const tracked = await app.db
      .select({ tracked: trackedBills, bill: bills })
      .from(trackedBills)
      .innerJoin(bills, eq(bills.id, trackedBills.billId))
      .where(and(eq(trackedBills.status, 'published'), inArray(bills.jurisdiction, jurisdictions)))
      .orderBy(asc(trackedBills.sortOrder), sql`${bills.latestActionDate} DESC NULLS LAST`, asc(bills.id));

    let sponsoredRows: SponsoredRow[] = [];
    if (members.length || legislators.length) {
      const people = sql.join(
        [
          ...members.map((id) => sql`('member', ${id})`),
          ...legislators.map((id) => sql`('state_legislator', ${id})`),
        ],
        sql`, `,
      );
      const { rows } = await app.db.execute<SponsoredRow>(sql`
        SELECT person_kind, person_id, role, id FROM (
          SELECT s.person_kind, s.person_id, s.role, b.id,
                 row_number() OVER (PARTITION BY s.person_kind, s.person_id ORDER BY b.latest_action_date DESC, b.id) AS rn
          FROM bill_sponsors s
          JOIN bills b ON b.id = s.bill_id
          WHERE (s.person_kind, s.person_id) IN (${people})
            AND b.latest_action_date >= current_date - ${SPONSORED_WINDOW_DAYS}::int
            AND b.jurisdiction IN (${sql.join(jurisdictions.map((j) => sql`${j}`), sql`, `)})
        ) ranked
        WHERE rn <= ${SPONSORED_PER_PERSON}`);
      sponsoredRows = rows;
    }

    const sponsoredIds = [...new Set(sponsoredRows.map((r) => r.id))];
    const sponsoredBills = sponsoredIds.length ? await app.db.select().from(bills).where(inArray(bills.id, sponsoredIds)) : [];
    const sponsored = sponsoredBills
      .map((b) => ({
        bill: billResponse(b),
        sponsors: sponsoredRows
          .filter((r) => r.id === b.id)
          .map((r) => ({ personKind: r.person_kind, personId: r.person_id, role: r.role }))
          .sort((x, y) => (x.role === y.role ? x.personId.localeCompare(y.personId) : x.role === 'sponsor' ? -1 : 1)),
      }))
      .sort(
        (x, y) =>
          (y.bill.latestAction?.date ?? '').localeCompare(x.bill.latestAction?.date ?? '') || x.bill.id.localeCompare(y.bill.id),
      );

    const trackedItems = tracked.map(({ tracked: t, bill }) => ({
      id: t.id,
      summary: t.summary,
      position: t.position,
      issueTags: t.issueTags ?? [],
      bill: billResponse(bill),
    }));

    reply.header('cache-control', 'public, max-age=600');
    return {
      tracked: {
        federal: trackedItems.filter((t) => t.bill.jurisdiction === 'us'),
        state: trackedItems.filter((t) => t.bill.jurisdiction !== 'us'),
      },
      sponsored: {
        federal: sponsored.filter((s) => s.bill.jurisdiction === 'us'),
        state: sponsored.filter((s) => s.bill.jurisdiction !== 'us'),
      },
    };
  });
};

export default legislationRoutes;

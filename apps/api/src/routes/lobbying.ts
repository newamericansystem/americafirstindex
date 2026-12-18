import type { FastifyPluginAsync } from 'fastify';
import { and, desc, eq, gte, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { bills, ldaActivities, ldaClients, ldaContributions, ldaRegistrants, members } from '@afi/db';
import { federalBillIdentifier, ldaIssueLabel, parseFederalBillId } from '@afi/shared';
import { congressGovBillUrl } from '@afi/congress';
import { notFound } from '../lib/http-errors.ts';
import { bioguideIdParam } from '../lib/params.ts';

export const LOBBYING_DISCLAIMER =
  'Source: U.S. Senate Lobbying Disclosure Act filings (LD-203 and LD-2). ' +
  'Lobbying reports do not state whether an organization supports or opposes an issue.';

const TOP_REGISTRANTS = 10;
const MAX_CONTRIBUTIONS_PER_REGISTRANT = 25;
const MAX_DESCRIPTIONS = 3;
const MAX_ISSUE_BILLS = 10;

const Query = z.object({ years: z.coerce.number().int().min(1).max(4).default(2) });

/** Cents as an integer, so sums don't drift. */
const cents = (amount: string) => Math.round(Number(amount) * 100);

/**
 * `GET /v1/members/:bioguideId/lobbying?years=2`: LD-203 contributions matched to this member (approved matches
 * only), grouped by registrant, with the issues and bills each registrant reported lobbying on.
 */
const lobbyingRoutes: FastifyPluginAsync = async (app) => {
  app.get<{ Params: { bioguideId: string } }>('/v1/members/:bioguideId/lobbying', async (req, reply) => {
    const id = bioguideIdParam(req.params.bioguideId);
    const { years } = Query.parse(req.query);
    const [member] = await app.db.select({ id: members.bioguideId }).from(members).where(eq(members.bioguideId, id)).limit(1);
    if (!member) throw notFound('Member not found');

    const now = new Date();
    const since = new Date(Date.UTC(now.getUTCFullYear() - years, now.getUTCMonth(), now.getUTCDate())).toISOString().slice(0, 10);
    const firstYear = Number(since.slice(0, 4));

    const contributions = await app.db
      .select({
        id: ldaContributions.id,
        registrantId: ldaContributions.registrantId,
        registrantName: ldaRegistrants.name,
        contributorName: ldaContributions.contributorName,
        payeeName: ldaContributions.payeeName,
        honoreeName: ldaContributions.honoreeName,
        contributionType: ldaContributions.contributionType,
        amount: ldaContributions.amount,
        date: ldaContributions.date,
        filingUuid: ldaContributions.filingUuid,
        filingUrl: ldaContributions.filingUrl,
      })
      .from(ldaContributions)
      .leftJoin(ldaRegistrants, eq(ldaRegistrants.id, ldaContributions.registrantId))
      .where(
        and(
          eq(ldaContributions.bioguideId, id),
          eq(ldaContributions.matchStatus, 'approved'),
          eq(ldaContributions.superseded, false),
          gte(ldaContributions.date, since),
        ),
      )
      .orderBy(desc(ldaContributions.date), desc(ldaContributions.amount));

    type Group = { registrantId: number | null; name: string; cents: number; contributions: typeof contributions };
    const groups = new Map<string, Group>();
    for (const c of contributions) {
      const key = c.registrantId != null ? String(c.registrantId) : `name:${c.contributorName}`;
      const g = groups.get(key) ?? { registrantId: c.registrantId, name: c.registrantName ?? c.contributorName, cents: 0, contributions: [] };
      g.cents += cents(c.amount);
      g.contributions.push(c);
      groups.set(key, g);
    }
    const top = [...groups.values()].sort((a, b) => b.cents - a.cents || a.name.localeCompare(b.name)).slice(0, TOP_REGISTRANTS);
    const registrantIds = top.map((g) => g.registrantId).filter((r): r is number => r != null);

    const activities = registrantIds.length
      ? await app.db
          .select({
            registrantId: ldaActivities.registrantId,
            clientName: ldaClients.name,
            issueCode: ldaActivities.issueCode,
            description: ldaActivities.description,
            billIds: ldaActivities.billIds,
            filingUrl: ldaActivities.filingUrl,
            postedAt: ldaActivities.postedAt,
          })
          .from(ldaActivities)
          .leftJoin(ldaClients, eq(ldaClients.id, ldaActivities.clientId))
          .where(and(inArray(ldaActivities.registrantId, registrantIds), gte(ldaActivities.year, firstYear)))
          .orderBy(desc(ldaActivities.postedAt))
      : [];

    const allBillIds = [...new Set(activities.flatMap((a) => a.billIds ?? []))];
    const knownBills = allBillIds.length ? await app.db.select().from(bills).where(inArray(bills.id, allBillIds)) : [];
    const billsById = new Map(knownBills.map((b) => [b.id, b]));
    const billRef = (billId: string) => {
      const b = billsById.get(billId);
      if (b) return { id: b.id, identifier: b.identifier, title: b.title, url: b.url };
      const ref = parseFederalBillId(billId);
      return {
        id: billId,
        identifier: ref ? federalBillIdentifier(ref.billType, ref.billNumber) : billId,
        title: null,
        url: ref ? congressGovBillUrl(ref.congress, ref.billType, ref.billNumber) : null,
      };
    };

    const byRegistrant = top.map((g) => {
      const mine = activities.filter((a) => a.registrantId === g.registrantId);
      const issues = new Map<string, { descriptions: Set<string>; bills: Set<string>; filings: Set<string> }>();
      for (const a of mine) {
        const issue = issues.get(a.issueCode) ?? { descriptions: new Set(), bills: new Set(), filings: new Set() };
        if (a.description && issue.descriptions.size < MAX_DESCRIPTIONS) issue.descriptions.add(a.description);
        for (const b of a.billIds ?? []) if (issue.bills.size < MAX_ISSUE_BILLS) issue.bills.add(b);
        if (issue.filings.size < 3) issue.filings.add(a.filingUrl);
        issues.set(a.issueCode, issue);
      }
      return {
        registrant: { id: g.registrantId, name: g.name },
        amount: g.cents / 100,
        clients: [...new Set(mine.map((a) => a.clientName).filter((n): n is string => !!n))].slice(0, 10),
        contributions: g.contributions.slice(0, MAX_CONTRIBUTIONS_PER_REGISTRANT).map((c) => ({
          id: c.id,
          date: c.date,
          amount: cents(c.amount) / 100,
          contributorName: c.contributorName,
          payeeName: c.payeeName,
          honoreeName: c.honoreeName,
          contributionType: c.contributionType,
          filingUrl: c.filingUrl,
        })),
        issues: [...issues.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([code, i]) => ({
            code,
            label: ldaIssueLabel(code),
            descriptions: [...i.descriptions],
            bills: [...i.bills].map(billRef),
            filings: [...i.filings],
          })),
      };
    });

    reply.header('cache-control', 'public, max-age=3600');
    return {
      bioguideId: id,
      since,
      totals: {
        amount: [...groups.values()].reduce((sum, g) => sum + g.cents, 0) / 100,
        filings: new Set(contributions.map((c) => c.filingUuid)).size,
      },
      byRegistrant,
      sources: [...new Set(contributions.map((c) => c.filingUrl))],
      disclaimer: LOBBYING_DISCLAIMER,
    };
  });
};

export default lobbyingRoutes;

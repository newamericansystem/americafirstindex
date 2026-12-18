import type { FastifyPluginAsync } from 'fastify';
import { and, eq } from 'drizzle-orm';
import { z } from 'zod';
import { elections } from '@afi/db';
import { PublicElectionsQuery } from '@afi/shared/schemas';
import { notFound } from '../lib/http-errors.ts';
import { buildIcs, deadlinesFor, publicElection, todayYmd, upcomingElections, voterInfoUrls } from '../services/elections.ts';

const IcsParams = z.object({ file: z.string().regex(/^[0-9a-f-]{36}\.ics$/i) });

/** Public election calendar (step 10): published elections only. */
const electionRoutes: FastifyPluginAsync = async (app) => {
  /** Upcoming published elections in a state, with deadlines, soonest first. */
  app.get('/v1/elections', async (req, reply) => {
    const { state, from } = PublicElectionsQuery.parse(req.query);
    const items = await upcomingElections(app.db, state, from ?? todayYmd());
    reply.header('cache-control', 'public, max-age=600');
    return { items };
  });

  /** iCalendar file: one all-day event per deadline. */
  app.get('/v1/elections/:file', async (req, reply) => {
    const { file } = IcsParams.parse(req.params);
    const id = file.slice(0, -4);
    const [row] = await app.db
      .select()
      .from(elections)
      .where(and(eq(elections.id, id), eq(elections.status, 'published')))
      .limit(1);
    if (!row) throw notFound('Election not found');
    const [deadlines, urls] = await Promise.all([deadlinesFor(app.db, [id]), voterInfoUrls(app.db)]);
    const election = publicElection(row, deadlines.get(id) ?? [], urls);
    const host = new URL(app.config.PUBLIC_WEB_ORIGIN).hostname;
    reply
      .header('content-type', 'text/calendar; charset=utf-8')
      .header('content-disposition', `attachment; filename="election-${row.state.toLowerCase()}-${row.electionDate}.ics"`)
      .header('cache-control', 'public, max-age=600');
    return buildIcs(election, { host });
  });
};

export default electionRoutes;

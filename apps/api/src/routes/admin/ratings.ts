import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { MAX_RATINGS_CSV_BYTES, RatingsImportFields } from '@afi/shared/schemas';
import { badRequest, HttpError } from '../../lib/http-errors.ts';
import { readMultipart } from '../../lib/multipart.ts';
import { adminActor, requireRole } from '../../plugins/admin-auth.ts';
import { createRatingsService, toNumber, type RatingPeriod } from '../../services/ratings.ts';

const IdParams = z.object({ id: z.uuid() });
const ListQuery = z.object({ chamber: z.enum(['house', 'senate']).default('house') });

function toPeriod(p: RatingPeriod, rowCount?: number) {
  const { sourceBlobPath: _private, ...rest } = p;
  return rowCount === undefined ? rest : { ...rest, rowCount };
}

const ratingAdminRoutes: FastifyPluginAsync = async (app) => {
  const editor = requireRole('Editor');
  const service = createRatingsService({ db: app.db, media: app.media });

  app.get('/ratings/periods', editor, async (req) => {
    const { chamber } = ListQuery.parse(req.query);
    const rows = await service.listPeriodsWithCounts(chamber);
    return { items: rows.map(({ period, rowCount }) => toPeriod(period, rowCount)) };
  });

  app.post('/ratings/periods/import', editor, async (req, reply) => {
    const { file, fields } = await readMultipart(req, {
      maxFileBytes: MAX_RATINGS_CSV_BYTES,
      tooLargeMessage: 'CSV files must be 2 MB or smaller',
    });
    if (!file) throw badRequest('Attach the ratings CSV in the "file" field');
    const { label, methodologyNote, chamber } = RatingsImportFields.parse(fields);

    const result = await service.importRatingsCsv({
      text: file.buffer.toString('utf8'),
      filename: file.filename,
      label,
      methodologyNote,
      chamber,
      actor: adminActor(req),
    });
    if (!result.ok) {
      const n = result.errors.length;
      throw new HttpError(422, 'invalid_csv', `The CSV has ${n} error${n === 1 ? '' : 's'}; nothing was imported`, {
        errors: result.errors,
        warnings: result.warnings,
      });
    }
    reply.code(201);
    return { period: toPeriod(result.period, result.preview.rowCount), preview: result.preview, warnings: result.warnings };
  });

  app.get<{ Params: { id: string } }>('/ratings/periods/:id', editor, async (req) => {
    const { id } = IdParams.parse(req.params);
    const period = await service.getPeriod(id);
    const rows = await service.periodRows(id);
    return {
      period: toPeriod(period, rows.length),
      preview: await service.preview(id),
      rows: rows.map((r) => ({
        distKey: r.distKey,
        memberName: r.memberName,
        bioguideId: r.bioguideId,
        role: r.roleLabel,
        immigration: r.immigration,
        economy: r.economy,
        social: r.social,
        foreign: r.foreign,
        aggregate: toNumber(r.aggregate),
        adjustment: toNumber(r.adjustment),
        final: toNumber(r.final),
      })),
    };
  });

  app.post<{ Params: { id: string } }>('/ratings/periods/:id/publish', editor, async (req) => {
    const { id } = IdParams.parse(req.params);
    return { period: toPeriod(await service.publishPeriod(id, adminActor(req))) };
  });

  app.delete<{ Params: { id: string } }>('/ratings/periods/:id', editor, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    await service.deleteDraft(id, adminActor(req));
    return reply.code(204).send();
  });

  app.get<{ Params: { id: string } }>('/ratings/periods/:id/export.csv', editor, async (req, reply) => {
    const { id } = IdParams.parse(req.params);
    const period = await service.getPeriod(id);
    const csv = await service.exportCsv(id);
    const slug = period.label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'ratings';
    reply
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', `attachment; filename="${period.chamber}-ratings-${slug}.csv"`);
    return csv;
  });
};

export default ratingAdminRoutes;

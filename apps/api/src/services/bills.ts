import { bills } from '@afi/db';

type BillRow = typeof bills.$inferSelect;

/** The public bill shape used by `/v1/legislation`, `/v1/members/:id/lobbying` and the admin. */
export function billResponse(b: BillRow) {
  return {
    id: b.id,
    jurisdiction: b.jurisdiction,
    session: b.session,
    identifier: b.identifier,
    title: b.title,
    subjects: b.subjects ?? [],
    introducedDate: b.introducedDate,
    latestAction: b.latestActionText || b.latestActionDate ? { text: b.latestActionText, date: b.latestActionDate } : null,
    url: b.url,
  };
}

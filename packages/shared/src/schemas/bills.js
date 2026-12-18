import { z } from 'zod';
import { STATE_NAMES } from '../districts.js';
import { CONTENT_STATUSES, PageQuery, UpdatedAt } from './common.js';

/** The organization's own position on a tracked bill (never a lobbying organization's). */
export const TRACKED_BILL_POSITIONS = ['support', 'oppose', 'watching'];
/** Same categories as the ratings. */
export const ISSUE_TAGS = ['immigration', 'economy', 'social', 'foreign'];

const fields = {
  summary: z.string().trim().max(10_000),
  position: z.preprocess((v) => (v === '' ? null : v), z.enum(TRACKED_BILL_POSITIONS).nullable()),
  issueTags: z
    .array(z.enum(ISSUE_TAGS))
    .max(ISSUE_TAGS.length)
    .transform((tags) => [...new Set(tags)]),
  sortOrder: z.coerce.number().int().min(-10000).max(10000),
};

export const BILL_ID_RE = /^(us|[a-z]{2})-[^\s].{0,60}$/;

export const TrackedBillCreate = z
  .object({
    billId: z.string().trim().regex(BILL_ID_RE, 'Unknown bill id'),
    summary: fields.summary.default(''),
    position: fields.position.optional().default(null),
    issueTags: fields.issueTags.optional().default([]),
    sortOrder: fields.sortOrder.default(0),
  })
  .strict();

export const TrackedBillPatch = z
  .object({ ...fields, updatedAt: UpdatedAt })
  .partial()
  .required({ updatedAt: true })
  .strict();

const jurisdiction = z
  .string()
  .trim()
  .toLowerCase()
  .refine((j) => j === 'us' || j.toUpperCase() in STATE_NAMES, 'Use "us" or a state code');

export const TrackedBillListQuery = PageQuery.extend({
  status: z.enum(CONTENT_STATUSES).optional(),
  jurisdiction: jurisdiction.optional(),
  q: z.string().trim().max(200).optional(),
});

/** Admin bill search: by identifier ("H.R. 1234", "HB 5") or title words. */
export const BillSearchQuery = z.object({
  q: z.string().trim().min(1, 'Enter an identifier or title words').max(200),
  jurisdiction,
  /** Congress ("119") or Open States session ("89R"); defaults to the current Congress for federal bills. */
  session: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

export const LDA_MATCH_STATUSES = ['unmatched', 'suggested', 'approved', 'rejected'];

export const LdaMatchListQuery = PageQuery.extend({
  status: z.enum(LDA_MATCH_STATUSES).default('suggested'),
  q: z.string().trim().max(200).optional(),
});

/**
 * Review of one LD-203 contribution item: `approve` a suggestion, `reject` it, `assign` a member by hand, or `reset`
 * it to unmatched so the nightly matching looks at it again. `expectedStatus` guards against two reviewers.
 */
export const LdaMatchAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('approve'), expectedStatus: z.enum(LDA_MATCH_STATUSES) }).strict(),
  z.object({ action: z.literal('reject'), expectedStatus: z.enum(LDA_MATCH_STATUSES) }).strict(),
  z.object({ action: z.literal('reset'), expectedStatus: z.enum(LDA_MATCH_STATUSES) }).strict(),
  z
    .object({
      action: z.literal('assign'),
      bioguideId: z.string().trim().toUpperCase().regex(/^[A-Z]\d{6}$/, 'Invalid bioguide ID'),
      expectedStatus: z.enum(LDA_MATCH_STATUSES),
    })
    .strict(),
]);

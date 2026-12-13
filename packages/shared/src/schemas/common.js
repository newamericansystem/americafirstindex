import { z } from 'zod';

/** Trimmed text; blank becomes null. */
export const optionalText = (max) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? null : v))
    .nullable();

/** http(s) URL; blank becomes null. */
export const optionalUrl = z.preprocess(
  (v) => (typeof v === 'string' ? v.trim() || null : v),
  z.httpUrl().max(2048).nullable(),
);

export const CONTENT_STATUSES = ['draft', 'published', 'archived'];

export const PageQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  cursor: z.uuid().optional(),
});

/** Last-read `updatedAt`, echoed back on every PATCH for optimistic concurrency. */
export const UpdatedAt = z.iso.datetime({ offset: true });

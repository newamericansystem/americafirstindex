import { z } from 'zod';
import { optionalText } from './common.js';

export const MAX_RATINGS_CSV_BYTES = 2 * 1024 * 1024;

/** Form fields sent with the CSV file. */
export const RatingsImportFields = z
  .object({
    label: z.string().trim().min(1, 'A period label is required').max(200),
    methodologyNote: optionalText(5000).optional(),
    chamber: z.enum(['house', 'senate']).default('house'),
  })
  .strict();

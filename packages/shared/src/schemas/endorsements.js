import { z } from 'zod';
import { STATE_NAMES, isHouseDistrict, parseDistKey, toMapDistKey } from '../districts.js';
import { CONTENT_STATUSES, PageQuery, UpdatedAt, optionalText, optionalUrl } from './common.js';

export const OFFICE_LEVELS = ['us_house', 'us_senate', 'governor', 'state_senate', 'state_house', 'statewide', 'local'];
export const RACE_STATUSES = ['active', 'won_primary', 'won_general', 'lost', 'withdrawn'];

/** Offices elected statewide have no district. */
const STATEWIDE_OFFICES = ['us_senate', 'governor', 'statewide'];

const fields = {
  officeLevel: z.enum(OFFICE_LEVELS),
  state: z
    .string()
    .trim()
    .toUpperCase()
    .refine((s) => s in STATE_NAMES, 'Unknown state'),
  district: optionalText(20),
  distKey: optionalText(10),
  electionCycle: z.coerce.number().int().min(2000).max(2100),
  candidateName: z.string().trim().min(1, 'Name is required').max(200),
  party: optionalText(100),
  roleLabel: optionalText(200),
  bio: optionalText(5000),
  raceStatus: z.enum(RACE_STATUSES),
  photoAlt: optionalText(300),
  websiteUrl: optionalUrl,
  donateUrl: optionalUrl,
  volunteerUrl: optionalUrl,
  sortOrder: z.coerce.number().int().min(-10000).max(10000),
};

/**
 * Normalizes where an endorsement runs. U.S. House seats need a real district and are keyed by `distKey`
 * (state and district are derived from it); statewide offices have no district; others keep theirs.
 * @returns {{ value: { state: string, district: string | null, distKey: string | null } } | { error: string }}
 */
export function resolveSeat({ officeLevel, state, district, distKey }) {
  if (officeLevel === 'us_house') {
    const key = toMapDistKey(distKey ?? (state && district ? `${state}-${district}` : null));
    if (!key || !isHouseDistrict(key)) return { error: 'Choose a U.S. House district that exists (e.g. TX-23)' };
    const seat = parseDistKey(key);
    return { value: { state: seat.state, district: String(seat.district), distKey: key } };
  }
  return { value: { state, district: STATEWIDE_OFFICES.includes(officeLevel) ? null : district ?? null, distKey: null } };
}

export const EndorsementCreate = z
  .object({
    ...fields,
    officeLevel: fields.officeLevel.default('us_house'),
    district: fields.district.optional(),
    distKey: fields.distKey.optional(),
    party: fields.party.optional(),
    roleLabel: fields.roleLabel.optional(),
    bio: fields.bio.optional(),
    raceStatus: fields.raceStatus.default('active'),
    photoAlt: fields.photoAlt.optional(),
    websiteUrl: fields.websiteUrl.optional(),
    donateUrl: fields.donateUrl.optional(),
    volunteerUrl: fields.volunteerUrl.optional(),
    sortOrder: fields.sortOrder.default(0),
  })
  .strict()
  .transform((input, ctx) => {
    const seat = resolveSeat(input);
    if ('error' in seat) {
      ctx.addIssue({ code: 'custom', path: ['distKey'], message: seat.error });
      return z.NEVER;
    }
    return { ...input, ...seat.value };
  });

/** Changed fields plus the `updatedAt` the editor last saw. The seat is re-resolved against the stored record. */
export const EndorsementPatch = z
  .object({ ...fields, updatedAt: UpdatedAt })
  .partial()
  .required({ updatedAt: true })
  .strict();

export const EndorsementListQuery = PageQuery.extend({
  status: z.enum(CONTENT_STATUSES).optional(),
  cycle: z.coerce.number().int().min(2000).max(2100).optional(),
});

import { z } from 'zod';
import { countyGeoid } from '../boundaries.js';
import { STATE_NAMES } from '../districts.js';
import { parseCsvLine } from '../ratings-csv.js';
import { CONTENT_STATUSES, PageQuery, UpdatedAt, optionalText, optionalUrl } from './common.js';

export const LOCAL_OFFICE_CATEGORIES = ['county', 'city', 'school_board', 'judicial', 'statewide'];
export const MAX_LOCAL_OFFICIALS_CSV_BYTES = 1024 * 1024;

const state = z
  .string()
  .trim()
  .toUpperCase()
  .refine((s) => s in STATE_NAMES, 'Unknown state');

/** "YYYY-MM-DD"; blank becomes null. */
const optionalDate = z.preprocess(
  (v) => (typeof v === 'string' ? v.trim() || null : v),
  z.iso.date('Use a date like 2026-11-03').nullable(),
);

const fields = {
  state,
  countyKey: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim() || null : v),
    z.string().regex(/^\d{5}$/, 'County must be a five-digit GEOID').nullable(),
  ),
  officeTitle: z.string().trim().min(1, 'Office title is required').max(200),
  officeCategory: z.preprocess(
    (v) => (typeof v === 'string' ? v.trim() || null : v),
    z.enum(LOCAL_OFFICE_CATEGORIES).nullable(),
  ),
  name: z.string().trim().min(1, 'Name is required').max(200),
  party: optionalText(100),
  termEnds: optionalDate,
  nextElectionDate: optionalDate,
  websiteUrl: optionalUrl,
  imageUrl: optionalUrl,
  notes: optionalText(2000),
  sortOrder: z.coerce.number().int().min(-10000).max(10000),
};

/** A county must belong to the state (its GEOID starts with the state's FIPS code). */
function checkCounty(v, ctx) {
  if (!v.countyKey || !v.state) return;
  try {
    countyGeoid(v.state, v.countyKey);
  } catch {
    ctx.addIssue({ code: 'custom', path: ['countyKey'], message: `County ${v.countyKey} is not in ${v.state}` });
  }
}

export const LocalOfficialCreate = z
  .object({
    ...fields,
    countyKey: fields.countyKey.optional().default(null),
    officeCategory: fields.officeCategory.optional().default(null),
    party: fields.party.optional(),
    termEnds: fields.termEnds.optional(),
    nextElectionDate: fields.nextElectionDate.optional(),
    websiteUrl: fields.websiteUrl.optional(),
    imageUrl: fields.imageUrl.optional(),
    notes: fields.notes.optional(),
    sortOrder: fields.sortOrder.default(0),
  })
  .strict()
  .superRefine(checkCounty);

/** Changed fields plus the `updatedAt` the editor last saw (optimistic concurrency). */
export const LocalOfficialPatch = z
  .object({ ...fields, updatedAt: UpdatedAt })
  .partial()
  .required({ updatedAt: true })
  .strict();

export const LocalOfficialListQuery = PageQuery.extend({
  state: state.optional(),
  countyKey: z.string().regex(/^\d{5}$/).optional(),
  /** `statewide=1`: only offices with no county. */
  statewide: z.enum(['0', '1']).optional(),
  status: z.enum(CONTENT_STATUSES).optional(),
});

const CSV_COLUMNS = [
  'state',
  'county_fips',
  'office_title',
  'office_category',
  'name',
  'party',
  'term_ends',
  'next_election_date',
  'website_url',
];
const CSV_REQUIRED = ['state', 'office_title', 'name'];

/**
 * Parses the local officials import CSV
 * (`state,county_fips,office_title,office_category,name,party,term_ends,next_election_date,website_url`).
 * `county_fips` is the five-digit GEOID or the three-digit county code; blank means a statewide office.
 * @param {string} text
 * @returns {{ rows: { line: number, value: import('./index.d.ts').LocalOfficialCreateValue }[], errors: { line: number, message: string }[], warnings: { line: number, message: string }[] }}
 */
export function parseLocalOfficialsCsv(text) {
  const rows = [];
  const errors = [];
  const warnings = [];
  const lines = String(text ?? '')
    .replace(/^﻿/, '')
    .split(/\r?\n/)
    .map((content, i) => ({ line: i + 1, content }))
    .filter((l) => l.content.trim() !== '');
  const header = lines.shift();
  if (!header) return { rows, errors: [{ line: 1, message: 'File is empty' }], warnings };

  const names = parseCsvLine(header.content).map((h) => h.trim().toLowerCase());
  for (const [i, n] of names.entries()) {
    if (!CSV_COLUMNS.includes(n)) warnings.push({ line: header.line, message: `Unknown column "${n}" ignored` });
    else if (names.indexOf(n) !== i) errors.push({ line: header.line, message: `Duplicate column "${n}"` });
  }
  for (const c of CSV_REQUIRED) if (!names.includes(c)) errors.push({ line: header.line, message: `Missing required column "${c}"` });
  if (errors.length) return { rows, errors, warnings };
  if (!lines.length) return { rows, errors: [{ line: header.line, message: 'No rows found' }], warnings };

  for (const { line, content } of lines) {
    const cells = parseCsvLine(content).map((c) => c.trim());
    if (cells.length !== names.length) {
      errors.push({ line, message: `Expected ${names.length} columns, found ${cells.length} (quote values that contain commas)` });
      continue;
    }
    const cell = (n) => (names.includes(n) ? cells[names.indexOf(n)] : '');
    const st = cell('state').toUpperCase();
    let countyKey = null;
    const fips = cell('county_fips');
    if (fips) {
      try {
        countyKey = countyGeoid(st, fips);
      } catch (err) {
        errors.push({ line, message: `county_fips: ${err.message}` });
        continue;
      }
    }
    const category = cell('office_category').toLowerCase().replace(/[\s-]+/g, '_');
    const parsed = LocalOfficialCreate.safeParse({
      state: st,
      countyKey,
      officeTitle: cell('office_title'),
      officeCategory: category || (countyKey ? null : 'statewide'),
      name: cell('name'),
      party: cell('party'),
      termEnds: cell('term_ends'),
      nextElectionDate: cell('next_election_date'),
      websiteUrl: cell('website_url'),
    });
    if (!parsed.success) {
      for (const issue of parsed.error.issues) errors.push({ line, message: `${issue.path.join('.') || 'row'}: ${issue.message}` });
      continue;
    }
    rows.push({ line, value: parsed.data });
  }
  return { rows, errors, warnings };
}

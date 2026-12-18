import { z } from 'zod';
import { STATE_NAMES } from '../districts.js';
import { DEADLINE_KINDS, ELECTION_KINDS, isYmd } from '../elections.js';
import { parseCsvLine } from '../ratings-csv.js';
import { CONTENT_STATUSES, optionalText, optionalUrl, PageQuery, UpdatedAt } from './common.js';

const STATES = Object.keys(STATE_NAMES);
const ymd = z.string().trim().refine(isYmd, 'Use a real date, YYYY-MM-DD');
const state = z.string().trim().toUpperCase().refine((s) => STATES.includes(s), 'Unknown state');
const cycle = z.coerce.number().int().min(2000).max(2100);

export const ELECTION_SCOPES = ['statewide', 'districts'];
/** Boundary keys as stored in `boundaries.key` / `users.*_key`: "TX-18", "TX-U-4", "TX-L-121", "48453". */
const BOUNDARY_KEY_RE = /^[A-Z0-9][A-Z0-9-]{0,30}$/;

export const DeadlineInput = z
  .object({
    kind: z.enum(DEADLINE_KINDS),
    date: ymd,
    timeNote: optionalText(200).optional().default(null),
    notes: optionalText(1000).optional().default(null),
  })
  .strict();

const deadlines = z
  .array(DeadlineInput)
  .max(DEADLINE_KINDS.length)
  .refine((list) => new Set(list.map((d) => d.kind)).size === list.length, 'Each deadline kind may appear once');

const fields = {
  state,
  name: z.string().trim().min(1).max(200),
  kind: z.enum(ELECTION_KINDS),
  electionDate: ymd,
  cycle,
  scope: z.enum(ELECTION_SCOPES),
  boundaryKeys: z
    .array(z.string().trim().toUpperCase().regex(BOUNDARY_KEY_RE, 'Unknown boundary key'))
    .max(500)
    .nullable()
    .transform((keys) => (keys?.length ? [...new Set(keys)] : null)),
  description: optionalText(2000),
  infoUrl: optionalUrl,
  sourceUrl: optionalUrl,
  deadlines,
};

const scopeRule = (v, ctx) => {
  if (v.scope === 'districts' && !v.boundaryKeys?.length) {
    ctx.addIssue({ code: 'custom', path: ['boundaryKeys'], message: 'District-scoped elections need at least one boundary key' });
  }
};

export const ElectionCreate = z
  .object({
    ...fields,
    cycle: cycle.optional(),
    scope: fields.scope.default('statewide'),
    boundaryKeys: fields.boundaryKeys.optional().default(null),
    description: fields.description.optional().default(null),
    infoUrl: fields.infoUrl.optional().default(null),
    sourceUrl: fields.sourceUrl.optional().default(null),
    deadlines: deadlines.default([]),
  })
  .strict()
  .transform((v) => ({ ...v, cycle: v.cycle ?? Number(v.electionDate.slice(0, 4)) }))
  .superRefine(scopeRule);

/** Every field optional; `deadlines`, when given, replaces the whole list. */
export const ElectionPatch = z
  .object({ ...fields, updatedAt: UpdatedAt })
  .partial()
  .required({ updatedAt: true })
  .strict();

export const ElectionListQuery = PageQuery.extend({
  state: state.optional(),
  cycle: cycle.optional(),
  status: z.enum(CONTENT_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});

export const ElectionBulkCreate = z
  .object({
    name: fields.name,
    kind: fields.kind,
    electionDate: ymd,
    cycle: cycle.optional(),
    states: z.union([z.literal('all'), z.array(state).min(1).max(STATES.length)]),
    sourceUrl: optionalUrl.optional().default(null),
  })
  .strict()
  .transform((v) => ({
    ...v,
    cycle: v.cycle ?? Number(v.electionDate.slice(0, 4)),
    states: v.states === 'all' ? [...STATES] : [...new Set(v.states)],
  }));

export const PublicElectionsQuery = z.object({
  state,
  from: ymd.optional(),
});

export const ElectionImportBody = z.object({
  csv: z.string().min(1).max(2_000_000),
  /** false (default) previews; true creates the drafts. */
  commit: z.boolean().optional().default(false),
});

const CSV_COLUMNS = [
  'state',
  'election_name',
  'kind',
  'election_date',
  'cycle',
  'deadline_kind',
  'deadline_date',
  'time_note',
  'info_url',
  'source_url',
];

/**
 * Parses the election import CSV (one row per deadline; rows group by state + election name + date) into
 * `ElectionCreate` inputs. Returns `{ elections, errors }`; errors carry 1-based line numbers. Nothing is invented:
 * rows without a deadline kind create the election only.
 */
export function parseElectionCsv(text) {
  const errors = [];
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  const headerIdx = lines.findIndex((l) => l.trim() !== '');
  if (headerIdx < 0) return { elections: [], errors: [{ line: 1, message: 'The file is empty' }] };
  const headers = parseCsvLine(lines[headerIdx]).map((h) => h.trim().toLowerCase());
  const missing = CSV_COLUMNS.filter((c) => !['cycle', 'time_note', 'info_url', 'deadline_kind', 'deadline_date'].includes(c) && !headers.includes(c));
  if (missing.length) {
    return { elections: [], errors: [{ line: headerIdx + 1, message: `Missing column(s): ${missing.join(', ')}` }] };
  }
  const groups = new Map();
  for (let i = headerIdx + 1; i < lines.length; i++) {
    if (!lines[i].trim()) continue;
    const cells = parseCsvLine(lines[i]).map((c) => c.trim());
    const row = Object.fromEntries(headers.map((h, j) => [h, cells[j] ?? '']));
    const line = i + 1;
    const key = `${row.state.toUpperCase()}|${row.election_name}|${row.election_date}`;
    let group = groups.get(key);
    if (!group) {
      group = {
        line,
        input: {
          state: row.state,
          name: row.election_name,
          kind: row.kind,
          electionDate: row.election_date,
          cycle: row.cycle || undefined,
          infoUrl: row.info_url || null,
          sourceUrl: row.source_url || null,
          deadlines: [],
        },
      };
      groups.set(key, group);
    }
    if (row.deadline_kind || row.deadline_date) {
      const d = DeadlineInput.safeParse({ kind: row.deadline_kind, date: row.deadline_date, timeNote: row.time_note || null });
      if (!d.success) {
        errors.push({ line, message: d.error.issues.map((x) => `${x.path.join('.') || 'deadline'}: ${x.message}`).join('; ') });
        continue;
      }
      group.input.deadlines.push(d.data);
    }
  }
  const elections = [];
  for (const { line, input } of groups.values()) {
    const parsed = ElectionCreate.safeParse(input);
    if (!parsed.success) {
      errors.push({ line, message: parsed.error.issues.map((x) => `${x.path.join('.') || 'row'}: ${x.message}`).join('; ') });
    } else {
      elections.push(parsed.data);
    }
  }
  return { elections, errors };
}

/** Email preferences as the unsubscribe page edits them. */
export const EmailPrefsUpdate = z
  .object({
    electionReminders: z.boolean().optional(),
    actionAlerts: z.boolean().optional(),
    newsletter: z.boolean().optional(),
    unsubscribeAll: z.boolean().optional(),
  })
  .strict();

export const EMAIL_STATUSES = ['queued', 'sending', 'sent', 'delivered', 'suppressed', 'skipped', 'failed', 'bounced'];
export const EMAIL_CATEGORIES = ['transactional', 'reminder', 'campaign'];

export const EmailMessagesQuery = PageQuery.extend({
  status: z.enum(EMAIL_STATUSES).optional(),
  category: z.enum(EMAIL_CATEGORIES).optional(),
  campaignId: z.uuid().optional(),
  email: z.string().trim().max(320).optional(),
});

export const EmailStatsQuery = z.object({
  from: ymd.optional(),
  to: ymd.optional(),
});

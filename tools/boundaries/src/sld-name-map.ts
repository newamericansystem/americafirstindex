import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  bulkCsvUrl,
  chamberType,
  LEGISLATURE_STATES,
  matchDistrict,
  overrideKey,
  parseLegislatorsCsv,
  SLD_OVERRIDES,
  type BoundaryRef,
  type Chamber,
} from '@afi/openstates';
import type { Context } from './context.ts';

export type NameMapReport = {
  generatedAt: string;
  states: {
    state: string;
    districts: number;
    matched: Record<'override' | 'name' | 'code' | 'computed', number>;
    /** Open States districts with no boundary: add `"<overrideKey>": "<boundary key>"` to sld-overrides.json. */
    unmatched: { overrideKey: string; chamber: Chamber; district: string; reason: string }[];
    /** Our boundaries no Open States district matched: the other half of each pair. */
    unclaimed: { key: string; code: string; name: string }[];
    /** Overrides that point at a boundary key that does not exist. */
    badOverrides: string[];
  }[];
};

/**
 * Matches every state's Open States district names to the loaded `sldu`/`sldl` boundaries with the same rules as
 * the `syncStateLegislators` job (override, then TIGER name, then code), and reports what is left unpaired, so
 * the human can file the pairs in `data/boundaries/sld-overrides.json`.
 */
export async function sldNameMap(
  ctx: Context,
  opts: { states?: string[]; fetch?: typeof fetch; overrides?: Record<string, string>; reportPath?: string } = {},
): Promise<NameMapReport> {
  const fetchImpl = opts.fetch ?? fetch;
  const overrides = opts.overrides ?? SLD_OVERRIDES;
  const report: NameMapReport = { generatedAt: new Date().toISOString(), states: [] };

  for (const state of opts.states ?? LEGISLATURE_STATES) {
    const res = await fetchImpl(bulkCsvUrl(state));
    if (!res.ok) {
      ctx.log(`${state}: Open States download failed (HTTP ${res.status}); skipped`);
      continue;
    }
    const { legislators } = parseLegislatorsCsv(await res.text(), state);
    const { rows } = await ctx.pool.query<BoundaryRef & { type: 'sldu' | 'sldl' }>(
      `SELECT type, key, code, name FROM boundaries WHERE state = $1 AND type IN ('sldu', 'sldl') ORDER BY key`,
      [state],
    );
    const entry: NameMapReport['states'][number] = {
      state,
      districts: 0,
      matched: { override: 0, name: 0, code: 0, computed: 0 },
      unmatched: [],
      unclaimed: [],
      badOverrides: [],
    };
    const claimed = new Set<string>();
    const seen = new Set<string>();
    for (const l of legislators) {
      const ok = overrideKey(state, l.chamber, l.district);
      if (seen.has(ok)) continue; // multi-member districts
      seen.add(ok);
      entry.districts++;
      const type = chamberType(l.chamber, state);
      const m = matchDistrict(state, l.chamber, l.district, rows.filter((r) => r.type === type), overrides);
      if (m.key !== null) {
        entry.matched[m.how]++;
        claimed.add(m.key);
        if (m.how === 'override' && rows.length && !rows.some((r) => r.key === m.key)) entry.badOverrides.push(`${ok} → ${m.key}`);
      } else {
        entry.unmatched.push({ overrideKey: ok, chamber: l.chamber, district: l.district, reason: m.how });
      }
    }
    entry.unclaimed = rows.filter((r) => !claimed.has(r.key)).map(({ key, code, name }) => ({ key, code, name }));
    report.states.push(entry);

    const m = entry.matched;
    const loaded = rows.length ? '' : ' (no boundaries loaded: keys computed from codes)';
    ctx.log(
      `${state}: ${entry.districts} districts; name ${m.name}, code ${m.code}, override ${m.override}, computed ${m.computed}; ` +
        `unmatched ${entry.unmatched.length}, unclaimed boundaries ${entry.unclaimed.length}${loaded}`,
    );
    for (const u of entry.unmatched) ctx.log(`  unmatched ${u.overrideKey} (${u.reason})`);
    for (const b of entry.badOverrides) ctx.log(`  override to a missing boundary: ${b}`);
  }

  const reportPath = opts.reportPath ?? join(ctx.rawDir, 'sld-name-map-report.json');
  await writeFile(reportPath, JSON.stringify(report, null, 2) + '\n');
  ctx.log(`Report: ${reportPath}`);
  return report;
}

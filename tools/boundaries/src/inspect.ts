import type { Layer } from './manifest.ts';
import { openFeatures } from './read.ts';

const SAMPLES = 4;

/** Prints what a manifest entry needs: coordinate system, feature count, and each property with sample values. */
export async function inspectFile(path: string, opts: { entry?: string; srid?: number }, log = console.log) {
  const layer: Layer = {
    id: 'inspect',
    type: 'vtd',
    vintage: '',
    license: '',
    fields: {},
    entry: opts.entry,
    srid: opts.srid,
  };
  const source = await openFeatures(path, layer);
  const fields = new Map<string, { values: Set<string>; samples: string[]; empty: number }>();
  const geometryTypes = new Map<string, number>();
  let count = 0;
  let bbox = [Infinity, Infinity, -Infinity, -Infinity];
  const extend = (c: unknown): void => {
    if (Array.isArray(c) && typeof c[0] === 'number') {
      const [x, y] = c as number[];
      bbox = [Math.min(bbox[0]!, x!), Math.min(bbox[1]!, y!), Math.max(bbox[2]!, x!), Math.max(bbox[3]!, y!)];
    } else if (Array.isArray(c)) c.forEach(extend);
  };
  try {
    for await (const f of source.features) {
      count++;
      const g = f.geometry?.type ?? 'null';
      geometryTypes.set(g, (geometryTypes.get(g) ?? 0) + 1);
      if (count <= 2000 && f.geometry && 'coordinates' in f.geometry) extend(f.geometry.coordinates);
      for (const [k, v] of Object.entries(f.properties)) {
        let s = fields.get(k);
        if (!s) fields.set(k, (s = { values: new Set(), samples: [], empty: 0 }));
        const text = v == null ? '' : String(v).trim();
        if (!text) s.empty++;
        else if (s.values.size < 100_000) {
          if (!s.values.has(text) && s.samples.length < SAMPLES) s.samples.push(text);
          s.values.add(text);
        }
      }
    }
  } finally {
    await source.close();
  }
  log(`${path}`);
  log(`  srid ${source.srid}${opts.srid ? ' (from --srid)' : ' (detected)'}; ${count} features; ${[...geometryTypes].map(([t, n]) => `${t} ${n}`).join(', ')}`);
  log(`  bbox of first 2000 features (source coordinates): ${bbox.map((n) => Math.round(n * 1000) / 1000).join(', ')}`);
  for (const [k, s] of fields) {
    log(`  ${k.padEnd(20)} distinct ${String(s.values.size).padStart(6)}${s.empty ? `, empty ${s.empty}` : ''}  e.g. ${s.samples.map((v) => JSON.stringify(v.slice(0, 40))).join(', ')}`);
  }
}

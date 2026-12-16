import { readFile, writeFile } from 'node:fs/promises';
import { STATE_NAMES, USPS_TO_STATE_FIPS, type BoundaryType } from '@afi/shared';

/**
 * Field names in the source file. `geoid` is an 11-character VTD GEOID20 (state + county + precinct). `code` may list
 * several fields, joined with "-". A precinct layer without `geoid` or `county` gets each precinct's county from the
 * loaded county boundaries (largest overlap).
 */
export type LayerFields = {
  code?: string | string[];
  name?: string | null;
  state?: string;
  /** County FIPS, three or five digits. */
  county?: string;
  geoid?: string;
};

export type Layer = {
  id: string;
  type: BoundaryType;
  vintage: string;
  license: string;
  /** Credit shown with the published tiles, when the license requires it. */
  attribution?: string;
  /** One file: national, or a single state's when `state` is set. */
  url?: string;
  /** Several files that together cover `state` (e.g. one per county). */
  urls?: string[];
  /** Local file name for `url` when its path doesn't end in a usable, unique name (ArcGIS Hub downloads). */
  fileName?: string;
  /** One file per state: `{FIPS}` (two digits), `{ST}` / `{st}` (USPS code). */
  urlPattern?: string;
  state?: string;
  /** Pattern layers: only these states (default all 50 + DC). */
  states?: string[];
  exceptStates?: string[];
  /** Coordinate system of a projected input; geographic NAD83/WGS84 inputs need none. */
  srid?: number;
  /** Regex selecting the data file inside a zip that contains several. */
  entry?: string;
  /** Keep only features whose property is one of the listed values. */
  where?: Record<string, string[]>;
  /** Skip features whose property is one of the listed values (placeholder water polygons). */
  exclude?: Record<string, string[]>;
  fields: LayerFields;
  /** GeoJSON properties skipped while parsing (DRA election and demographic data). */
  dropProperties?: string[];
  note?: string;
};

export type Manifest = {
  layers: Layer[];
  checksums: Record<string, string>;
  zcta: { id: string; url: string; vintage: string; fields: { zip: string } };
};

/** One downloadable input of a layer. `state` is null for national files. */
export type SourceFile = { layer: Layer; url: string; fileName: string; state: string | null };

export const ALL_STATES = Object.keys(STATE_NAMES).sort();

export async function readManifest(path: string): Promise<Manifest> {
  return JSON.parse(await readFile(path, 'utf8')) as Manifest;
}

/** Rewrites the manifest with checksums sorted, keeping everything else as written. */
export async function writeChecksums(path: string, checksums: Record<string, string>) {
  const manifest = await readManifest(path);
  manifest.checksums = Object.fromEntries(Object.entries({ ...manifest.checksums, ...checksums }).sort(([a], [b]) => a.localeCompare(b)));
  await writeFile(path, JSON.stringify(manifest, null, 2) + '\n');
}

export const fileNameOf = (url: string) => decodeURIComponent(new URL(url).pathname.split('/').pop()!);

function expandPattern(pattern: string, state: string) {
  return pattern
    .replaceAll('{FIPS}', USPS_TO_STATE_FIPS[state]!)
    .replaceAll('{ST}', state)
    .replaceAll('{st}', state.toLowerCase());
}

/**
 * The files to load for a type. With `states`, per-state files are limited to those states; national files are
 * always included (the loader filters their features).
 */
export function sourceFiles(manifest: Manifest, type: BoundaryType, states?: readonly string[]): SourceFile[] {
  const files: SourceFile[] = [];
  const wanted = (st: string) => !states || states.includes(st);
  for (const layer of manifest.layers.filter((l) => l.type === type)) {
    if (layer.url) {
      if (layer.state && !wanted(layer.state)) continue;
      files.push({ layer, url: layer.url, fileName: layer.fileName ?? fileNameOf(layer.url), state: layer.state ?? null });
    } else if (layer.urls) {
      if (!layer.state) throw new Error(`Layer ${layer.id}: "urls" requires "state"`);
      if (!wanted(layer.state)) continue;
      for (const url of layer.urls) files.push({ layer, url, fileName: fileNameOf(url), state: layer.state });
    } else if (layer.urlPattern) {
      for (const st of layer.states ?? ALL_STATES) {
        if (layer.exceptStates?.includes(st) || !wanted(st)) continue;
        const url = expandPattern(layer.urlPattern, st);
        files.push({ layer, url, fileName: fileNameOf(url), state: st });
      }
    } else {
      throw new Error(`Layer ${layer.id} has no url, urls or urlPattern`);
    }
  }
  return files;
}

/** Fails when two layers of a type would load the same state, or a state-specific layer is not excluded elsewhere. */
export function validateManifest(manifest: Manifest) {
  const ids = new Set<string>();
  const coverage = new Map<string, string>();
  const fileNames = new Map<string, string>();
  for (const layer of manifest.layers) {
    if (ids.has(layer.id)) throw new Error(`Duplicate layer id ${layer.id}`);
    ids.add(layer.id);
    for (const { fileName } of sourceFiles({ ...manifest, layers: [layer] }, layer.type)) {
      const other = fileNames.get(fileName);
      if (other) throw new Error(`File name ${fileName} is used by ${other} and ${layer.id}; set "fileName"`);
      fileNames.set(fileName, layer.id);
    }
    if (layer.url && !layer.state) continue; // national file
    const states = layer.state ? [layer.state] : (layer.states ?? ALL_STATES).filter((s) => !layer.exceptStates?.includes(s));
    for (const st of states) {
      if (!(st in STATE_NAMES)) throw new Error(`Layer ${layer.id}: unknown state ${st}`);
      const k = `${layer.type}:${st}`;
      const other = coverage.get(k);
      if (other) throw new Error(`${st} ${layer.type} is in both ${other} and ${layer.id}; add it to one layer's exceptStates`);
      coverage.set(k, layer.id);
    }
  }
}

import { createHash } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { once } from 'node:events';
import Cursor from 'pg-cursor';
import { tileIdToZxy } from 'pmtiles';
import { BOUNDARY_TYPES, type BoundaryType } from '@afi/shared';
import type { Context } from './context.ts';
import { dockerRun, ensureTippecanoeImage, TIPPECANOE_IMAGE } from './docker.ts';
import { readManifest } from './manifest.ts';
import { largestTilePerLayer, layerCounts, readArchive } from './pmtiles.ts';
import { getSetting, putSetting, VERSION_KEY } from './settings.ts';
import { allowLocalRangeRequests, mediaContainer, PMTILES_TYPE, uploadFileIfMissing, type Media } from './storage.ts';

/** Zoom range of each layer; MapLibre overzooms past the maximum. */
export const LAYER_ZOOMS: Record<BoundaryType, [number, number]> = {
  state: [0, 10],
  cd: [3, 12],
  sldu: [5, 12],
  sldl: [5, 12],
  county: [5, 12],
  vtd: [9, 13],
};

export const MAP_TILES_KEY = 'map.tiles';
const MAX_ZOOM = 13;
/** Retries when a tile can't be made small enough: lower detail, never drop features. */
const SIMPLIFICATION_STEPS = [null, 2, 4, 8];

export type MapTilesSetting = {
  url: string;
  version: string;
  layers: Partial<Record<BoundaryType, number>>;
  attribution: string;
  publishedAt: string;
};

/** Writes one newline-delimited GeoJSON file per type, in key order so unchanged rows produce identical files. */
async function exportLayers(ctx: Context, dir: string) {
  const counts: Partial<Record<BoundaryType, number>> = {};
  const client = await ctx.pool.connect();
  try {
    for (const type of BOUNDARY_TYPES) {
      const [minzoom, maxzoom] = LAYER_ZOOMS[type];
      const out = createWriteStream(join(dir, `${type}.geojsonl`));
      const cursor = client.query(
        new Cursor(
          `SELECT key, state, code, name, ST_AsGeoJSON(geom, 6) AS geometry
           FROM boundaries WHERE type = $1 ORDER BY key`,
          [type],
        ),
      );
      let n = 0;
      for (;;) {
        const rows: { key: string; state: string; code: string; name: string; geometry: string }[] = await cursor.read(500);
        if (!rows.length) break;
        for (const r of rows) {
          const properties = JSON.stringify({ key: r.key, type, state: r.state, code: r.code, name: r.name });
          const line = `{"type":"Feature","tippecanoe":{"minzoom":${minzoom},"maxzoom":${maxzoom}},"properties":${properties},"geometry":${r.geometry}}\n`;
          if (!out.write(line)) await once(out, 'drain');
        }
        n += rows.length;
      }
      await cursor.close();
      out.end();
      await once(out, 'finish');
      counts[type] = n;
    }
  } finally {
    client.release();
  }
  return counts;
}

/** Census always; DRA and each state precinct source when their rows are loaded. */
async function attribution(ctx: Context) {
  const manifest = await readManifest(ctx.manifestPath);
  const { rows } = await ctx.pool.query<{ source: string }>('SELECT DISTINCT source FROM boundaries ORDER BY source');
  const credits = new Set<string>();
  for (const { source } of rows) {
    const layer = manifest.layers.find((l) => l.id === source);
    if (layer?.attribution) credits.add(layer.attribution);
  }
  return [...credits].join('; ');
}

function tippecanoeArgs(types: BoundaryType[], credit: string, simplification: number | null) {
  return [
    '-o', 'boundaries.pmtiles',
    '--force',
    '--read-parallel',
    '-Z0', `-z${MAX_ZOOM}`,
    '--detect-shared-borders',
    '--no-tiny-polygon-reduction',
    '--no-feature-limit',
    ...(simplification ? [`--simplification=${simplification}`] : []),
    '--name', 'America First Index boundaries',
    '--description', 'States, congressional and state legislative districts, counties, and precincts. CC BY-SA 4.0 where precinct data is included.',
    '--attribution', credit,
    ...types.flatMap((t) => ['-L', JSON.stringify({ file: `${t}.geojsonl`, layer: t })]),
  ];
}

async function hashInputs(dir: string, types: BoundaryType[], args: string[]) {
  const hash = createHash('sha256').update(`${TIPPECANOE_IMAGE}\n${JSON.stringify(args)}\n`);
  for (const t of types) {
    for await (const chunk of createReadStream(join(dir, `${t}.geojsonl`))) hash.update(chunk);
  }
  return hash.digest('hex').slice(0, 16);
}

async function runTippecanoe(ctx: Context, dir: string, types: BoundaryType[], credit: string) {
  await ensureTippecanoeImage(ctx.log);
  for (const simplification of SIMPLIFICATION_STEPS) {
    const result = await dockerRun(TIPPECANOE_IMAGE, dir, ['tippecanoe', ...tippecanoeArgs(types, credit, simplification)], ctx.log, {
      quiet: true,
    });
    if (result.code === 0) return { simplification, output: result.output };
    if (!/could not make tile|too (large|many)/i.test(result.output)) {
      throw new Error(`tippecanoe failed (exit ${result.code}):\n${result.output.slice(-4000)}`);
    }
    ctx.log(`  tippecanoe could not fit every tile at simplification ${simplification ?? 1}; retrying with less detail`);
  }
  throw new Error('tippecanoe could not make tiles small enough even at the lowest detail');
}

export type PublishTilesResult = MapTilesSetting & { changed: boolean; bytes: number; tileCounts: Record<string, number> };

/**
 * Exports every boundary type, builds one PMTiles file named by its inputs, uploads it to the public media container
 * if it isn't there yet, and points `map.tiles` at it.
 */
export async function publishTiles(ctx: Context, opts: { media?: Media; now?: () => Date } = {}): Promise<PublishTilesResult> {
  const media = opts.media ?? (await mediaContainer());
  const dir = join(ctx.rawDir, 'tiles-build');
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });

  ctx.log('publish-tiles: exporting boundaries');
  const counts = await exportLayers(ctx, dir);
  const types = BOUNDARY_TYPES.filter((t) => counts[t]);
  if (!types.length) throw new Error('No boundaries loaded');
  const credit = await attribution(ctx);
  const name = await hashInputs(dir, types, tippecanoeArgs(types, credit, null));
  const path = `tiles/boundaries/${name}.pmtiles`;
  const exists = await media.container.getBlockBlobClient(path).exists();

  let largest: Awaited<ReturnType<typeof largestTilePerLayer>> | null = null;
  let changed = false;
  if (!exists) {
    ctx.log(`  running tippecanoe (${types.map((t) => `${t} ${counts[t]}`).join(', ')})`);
    const { simplification } = await runTippecanoe(ctx, dir, types, credit);
    if (simplification) ctx.log(`  built with --simplification=${simplification}`);
    const file = join(dir, 'boundaries.pmtiles');
    largest = await largestTilePerLayer(file);
    changed = (await uploadFileIfMissing(media, path, file, PMTILES_TYPE)).uploaded;
  }
  await allowLocalRangeRequests(media);

  const url = `${media.baseUrl}/${path}`;
  const props = await media.container.getBlockBlobClient(path).getProperties();
  const { metadata } = await readArchive(url);
  const tileCounts = layerCounts(metadata);

  const version = (await getSetting<string>(ctx.pool, VERSION_KEY)) ?? '';
  const setting: MapTilesSetting = {
    url,
    version,
    layers: Object.fromEntries(types.map((t) => [t, counts[t]])),
    attribution: credit,
    publishedAt: (opts.now?.() ?? new Date()).toISOString(),
  };
  const previous = await getSetting<MapTilesSetting>(ctx.pool, MAP_TILES_KEY);
  if (previous?.url !== url || previous.version !== version || previous.attribution !== credit) {
    await putSetting(ctx.pool, MAP_TILES_KEY, setting, true);
  } else {
    setting.publishedAt = previous.publishedAt;
  }

  ctx.log(`  ${url}`);
  ctx.log(`  ${((props.contentLength ?? 0) / 1e6).toFixed(1)} MB, ${changed ? 'new content uploaded' : 'unchanged (blob already published)'}`);
  for (const t of types) {
    const big = largest?.[t];
    const where = big ? ` at ${tileIdToZxy(big.tileId).join('/')}` : '';
    ctx.log(`  ${t.padEnd(6)} ${String(counts[t]).padStart(7)} rows, ${String(tileCounts[t] ?? 0).padStart(7)} in tiles${big ? `, largest tile ${(big.bytes / 1024).toFixed(0)} KB${where}` : ''}`);
  }
  if (!exists) await rm(join(dir, 'boundaries.pmtiles'), { force: true });
  return { ...setting, changed, bytes: props.contentLength ?? 0, tileCounts };
}

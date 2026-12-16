import { mkdir, readdir, rm, stat } from 'node:fs/promises';
import { join, relative, sep } from 'node:path';
import type { Context } from './context.ts';
import { download } from './download.ts';
import { dockerRun, PMTILES_IMAGE, run } from './docker.ts';
import { putSetting } from './settings.ts';
import { IMMUTABLE, mediaContainer, PMTILES_TYPE, uploadFileIfMissing, type Media } from './storage.ts';

/** protomaps/basemaps-assets: fonts (glyphs) and sprites matching the basemap style. */
export const ASSETS_COMMIT = '028c18f713baecad011301ff7a69acc39bcc2ae7';
export const US_BBOX = '-180,17.5,-64,72';
export const MAP_BASEMAP_KEY = 'map.basemap';
const MAX_BYTES = 25e9;
const BUILDS_URL = 'https://build-metadata.protomaps.dev/builds.json';

const CONTENT_TYPES: Record<string, string> = { '.pbf': 'application/x-protobuf', '.json': 'application/json', '.png': 'image/png' };

async function latestBuild(): Promise<string> {
  const res = await fetch(BUILDS_URL, { signal: AbortSignal.timeout(30_000) });
  if (!res.ok) throw new Error(`GET ${BUILDS_URL}: HTTP ${res.status}`);
  const builds = (await res.json()) as { key: string }[];
  const keys = builds.map((b) => /^(\d{8})\.pmtiles$/.exec(b.key)?.[1]).filter((k): k is string => !!k).sort();
  if (!keys.length) throw new Error('No Protomaps builds listed');
  return keys.at(-1)!;
}

async function listFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await listFiles(p)));
    else out.push(p);
  }
  return out;
}

async function uploadAssets(ctx: Context, media: Media, dir: string): Promise<string> {
  const tarball = await download(
    ctx,
    `https://codeload.github.com/protomaps/basemaps-assets/tar.gz/${ASSETS_COMMIT}`,
    `basemaps-assets-${ASSETS_COMMIT}.tar.gz`,
  );
  const extracted = join(dir, 'assets');
  await rm(extracted, { recursive: true, force: true });
  await mkdir(extracted, { recursive: true });
  const tar = await run('tar', ['-xzf', tarball, '-C', extracted, '--strip-components=1'], ctx.log);
  if (tar.code !== 0) throw new Error('Could not extract basemaps-assets');

  const prefix = `tiles/basemap/assets/${ASSETS_COMMIT.slice(0, 12)}`;
  const files = [...(await listFiles(join(extracted, 'fonts'))), ...(await listFiles(join(extracted, 'sprites', 'v4')))].filter(
    (f) => CONTENT_TYPES[f.slice(f.lastIndexOf('.'))],
  );
  let uploaded = 0;
  const queue = [...files];
  await Promise.all(
    Array.from({ length: 16 }, async () => {
      for (let f = queue.shift(); f; f = queue.shift()) {
        const path = `${prefix}/${relative(extracted, f).split(sep).join('/')}`;
        const blob = media.container.getBlockBlobClient(path);
        if (await blob.exists()) continue;
        await blob.uploadFile(f, {
          blobHTTPHeaders: { blobContentType: CONTENT_TYPES[f.slice(f.lastIndexOf('.'))]!, blobCacheControl: IMMUTABLE },
        });
        uploaded++;
      }
    }),
  );
  ctx.log(`  assets: ${files.length} files under ${prefix} (${uploaded} uploaded)`);
  return `${media.baseUrl}/${prefix}`;
}

/**
 * Extracts the United States (or `bbox`) from a Protomaps daily planet build, uploads it with the matching fonts and
 * sprites, and points `map.basemap` at it. Run rarely (a yearly runbook item).
 */
export async function publishBasemap(
  ctx: Context,
  opts: { build?: string; bbox?: string; maxzoom?: number; media?: Media } = {},
) {
  const media = opts.media ?? (await mediaContainer());
  const build = opts.build ?? (await latestBuild());
  if (!/^\d{8}$/.test(build)) throw new Error(`Invalid build "${build}" (expected YYYYMMDD)`);
  const bbox = opts.bbox ?? US_BBOX;
  const dir = join(ctx.rawDir, 'basemap');
  await mkdir(dir, { recursive: true });
  const file = `${build}.pmtiles`;
  const path = `tiles/basemap/${file}`;

  if (await media.container.getBlockBlobClient(path).exists()) {
    ctx.log(`publish-basemap: ${path} already published`);
  } else {
    for (const maxzoom of opts.maxzoom ? [opts.maxzoom] : [14, 13]) {
      ctx.log(`publish-basemap: extracting build ${build}, bbox ${bbox}, maxzoom ${maxzoom}`);
      await rm(join(dir, file), { force: true });
      const result = await dockerRun(
        PMTILES_IMAGE,
        dir,
        ['extract', `https://build.protomaps.com/${file}`, file, `--bbox=${bbox}`, `--maxzoom=${maxzoom}`],
        ctx.log,
      );
      if (result.code !== 0) throw new Error(`pmtiles extract failed (exit ${result.code})`);
      const { size } = await stat(join(dir, file));
      ctx.log(`  ${(size / 1e9).toFixed(2)} GB at maxzoom ${maxzoom}`);
      if (size <= MAX_BYTES || opts.maxzoom) break;
      if (maxzoom === 13) throw new Error('Extract exceeds 25 GB even at maxzoom 13');
    }
    await uploadFileIfMissing(media, path, join(dir, file), PMTILES_TYPE);
    await rm(join(dir, file), { force: true });
  }

  const assets = await uploadAssets(ctx, media, dir);
  const setting = {
    url: `${media.baseUrl}/${path}`,
    glyphs: `${assets}/fonts/{fontstack}/{range}.pbf`,
    sprite: `${assets}/sprites/v4/dark`,
    build,
    attribution: '© OpenStreetMap contributors, Protomaps',
  };
  await putSetting(ctx.pool, MAP_BASEMAP_KEY, setting, true);
  ctx.log(`  map.basemap → ${setting.url}`);
  return setting;
}

// npm run boundaries -- <command> [options]; DATABASE_URL from the environment (locally apps/api/.env).
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { BOUNDARY_TYPES, STATE_NAMES, type BoundaryType } from '@afi/shared';
import { publishBasemap } from './basemap.ts';
import { defaultContext } from './context.ts';
import { inspectFile } from './inspect.ts';
import { fetchSources, loadAll, loadType } from './load.ts';
import { sldNameMap } from './sld-name-map.ts';
import { publishTiles } from './tiles.ts';
import { verify } from './verify.ts';
import { buildZips } from './zips.ts';

const USAGE = `usage: npm run boundaries -- <command> [options]

  load --type <type> [--state XX] [--record-checksums]
  load-all [--states TX,WY] [--record-checksums]
  build-zips [--states TX,WY] [--record-checksums]
  publish-tiles
  publish-basemap [--build YYYYMMDD] [--bbox minLon,minLat,maxLon,maxLat] [--maxzoom N]
  verify [--states TX,WY] [--skip-openstates]
  sld-name-map [--states NH,VT,MA]                       pair Open States district names with sldu/sldl boundaries
  fetch [--type <type>] [--states TX,WY] --record-checksums   download and checksum without loading
  inspect <file.zip|file.geojson> [--entry <regex>] [--srid N]  list a source file's fields (no database)

Every command except inspect accepts --manifest <path> (default data/boundaries/sources.json).
types: ${BOUNDARY_TYPES.join(', ')}`;

function parseStates(raw: string | undefined): string[] | undefined {
  if (!raw) return undefined;
  const states = raw.split(',').map((s) => s.trim().toUpperCase()).filter(Boolean);
  const bad = states.filter((s) => !(s in STATE_NAMES));
  if (bad.length) throw new Error(`Unknown state(s): ${bad.join(', ')}`);
  return states;
}

function parseType(raw: string | undefined): BoundaryType {
  if (!raw || !BOUNDARY_TYPES.includes(raw as BoundaryType)) throw new Error(`--type must be one of ${BOUNDARY_TYPES.join(', ')}`);
  return raw as BoundaryType;
}

async function main() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      type: { type: 'string' },
      state: { type: 'string' },
      states: { type: 'string' },
      'record-checksums': { type: 'boolean', default: false },
      'skip-openstates': { type: 'boolean', default: false },
      build: { type: 'string' },
      bbox: { type: 'string' },
      maxzoom: { type: 'string' },
      entry: { type: 'string' },
      manifest: { type: 'string' },
      srid: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  const command = positionals[0];
  if (!command || values.help) {
    console.log(USAGE);
    process.exitCode = command ? 0 : 2;
    return;
  }

  if (command === 'inspect') {
    if (!positionals[1]) throw new Error('inspect needs a file path');
    await inspectFile(positionals[1], { entry: values.entry, srid: values.srid ? Number(values.srid) : undefined });
    return;
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) throw new Error('DATABASE_URL is not set');
  const ctx = defaultContext(databaseUrl, values.manifest ? resolve(values.manifest) : undefined);
  const recordChecksums = values['record-checksums'];
  const states = parseStates(values.states ?? values.state);
  try {
    switch (command) {
      case 'load':
        await loadType(ctx, parseType(values.type), { states, recordChecksums });
        break;
      case 'load-all':
        await loadAll(ctx, { states, recordChecksums });
        break;
      case 'build-zips':
        await buildZips(ctx, { states, recordChecksums });
        break;
      case 'publish-tiles':
        await publishTiles(ctx);
        break;
      case 'publish-basemap':
        await publishBasemap(ctx, {
          build: values.build,
          bbox: values.bbox,
          maxzoom: values.maxzoom ? Number(values.maxzoom) : undefined,
        });
        break;
      case 'verify': {
        const result = await verify(ctx, {
          states,
          openStatesKey: process.env.OPENSTATES_API_KEY || undefined,
          skipOpenStates: values['skip-openstates'],
        });
        if (!result.ok) process.exitCode = 1;
        break;
      }
      case 'sld-name-map':
        await sldNameMap(ctx, { states });
        break;
      case 'fetch':
        await fetchSources(ctx, { states, recordChecksums, types: values.type ? [parseType(values.type)] : undefined });
        break;
      default:
        console.error(`Unknown command "${command}"\n\n${USAGE}`);
        process.exitCode = 2;
    }
  } finally {
    await ctx.pool.end();
  }
}

main().catch((err) => {
  console.error((err as Error).message);
  process.exitCode = 1;
});

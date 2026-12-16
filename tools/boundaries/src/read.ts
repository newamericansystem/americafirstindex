import { createReadStream } from 'node:fs';
import type { Duplex, Readable } from 'node:stream';
import type { Geometry } from 'geojson';
import * as shapefile from 'shapefile';
import yauzl from 'yauzl';
import { parser } from 'stream-json';
import { ignore } from 'stream-json/filters/ignore.js';
import { pick } from 'stream-json/filters/pick.js';
import { streamArray } from 'stream-json/streamers/stream-array.js';
import type { Layer } from './manifest.ts';

export type RawFeature = { properties: Record<string, unknown>; geometry: Geometry | null };

export type FeatureSource = {
  /** Coordinate system of the geometries, as an EPSG code. */
  srid: number;
  features: AsyncIterable<RawFeature>;
  close(): Promise<void>;
};

const GEOGRAPHIC_DATUMS = /North_American_1983|NAD83|NAD_1983|WGS_1984|WGS 84|WGS84/i;

/**
 * EPSG code for a shapefile `.prj`: geographic NAD83/WGS84 → 4326 (TIGER is NAD83; the sub-meter difference is
 * ignored), a trailing EPSG authority on a projected system → that code, anything else → null.
 */
export function sridFromPrj(prj: string): number | null {
  const wkt = prj.trim();
  if (/^GEOGCS\[/i.test(wkt) && GEOGRAPHIC_DATUMS.test(wkt)) return 4326;
  const authority = /AUTHORITY\["EPSG",\s*"?(\d+)"?\]\]\s*$/i.exec(wkt);
  return authority ? Number(authority[1]) : null;
}

/** EPSG code named by a GeoJSON `crs` member near the start of the document; RFC 7946 GeoJSON has none (4326). */
export function sridFromGeojsonHead(head: string): number {
  const m = /"crs"\s*:\s*\{[^}]*"name"\s*:\s*"([^"]+)"/.exec(head);
  if (!m) return 4326;
  const name = m[1]!;
  if (/CRS84$/i.test(name)) return 4326;
  const code = /EPSG:+(\d+)$/i.exec(name);
  if (!code) throw new Error(`Unsupported GeoJSON crs "${name}"`);
  return Number(code[1]);
}

function resolveSrid(layer: Layer, detected: number | null, what: string): number {
  if (layer.srid) return layer.srid;
  if (detected == null) {
    throw new Error(`${what} uses a projected coordinate system; set "srid" on layer ${layer.id} in the manifest`);
  }
  return detected;
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Streams the `features` array of a GeoJSON document without holding it in memory, skipping `dropProperties`. */
function geojsonFeatures(input: Readable, layer: Layer): AsyncIterable<RawFeature> {
  const drop = layer.dropProperties ?? [];
  const stages: Duplex[] = [
    parser.asStream(),
    ...(drop.length
      ? [ignore.asStream({ filter: new RegExp(`^features\\.\\d+\\.properties\\.(${drop.map(escapeRegex).join('|')})\\b`) })]
      : []),
    pick.asStream({ filter: 'features' }),
    streamArray.asStream(),
  ];
  const items = stages.reduce<Readable>((stream, stage) => stream.compose(stage), input) as AsyncIterable<{ value: RawFeature }>;
  return (async function* () {
    for await (const { value } of items) yield value;
  })();
}

async function readHead(open: () => Promise<Readable>, bytes = 65536): Promise<string> {
  const stream = await open();
  let head = '';
  for await (const chunk of stream) {
    head += chunk.toString('utf8');
    if (head.length >= bytes) break;
  }
  stream.destroy();
  return head;
}

function openZip(path: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) =>
    yauzl.open(path, { lazyEntries: true, autoClose: false }, (err, zip) => (err ? reject(err) : resolve(zip!))),
  );
}

async function zipEntries(zip: yauzl.ZipFile): Promise<yauzl.Entry[]> {
  const entries: yauzl.Entry[] = [];
  await new Promise<void>((resolve, reject) => {
    zip.on('entry', (e: yauzl.Entry) => {
      entries.push(e);
      zip.readEntry();
    });
    zip.once('end', resolve);
    zip.once('error', reject);
    zip.readEntry();
  });
  return entries;
}

const entryStream = (zip: yauzl.ZipFile, entry: yauzl.Entry) =>
  new Promise<Readable>((resolve, reject) => zip.openReadStream(entry, (err, s) => (err ? reject(err) : resolve(s!))));

async function entryText(zip: yauzl.ZipFile, entry: yauzl.Entry): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of await entryStream(zip, entry)) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

async function* shapefileFeatures(source: shapefile.Source<GeoJSON.Feature>): AsyncIterable<RawFeature> {
  for (;;) {
    const { done, value } = await source.read();
    if (done) return;
    yield { properties: (value.properties ?? {}) as Record<string, unknown>, geometry: value.geometry };
  }
}

/** Opens a zipped shapefile, a zipped GeoJSON file, or a plain GeoJSON file. */
export async function openFeatures(path: string, layer: Layer): Promise<FeatureSource> {
  if (/\.(geo)?json$/i.test(path)) {
    const srid = resolveSrid(layer, sridFromGeojsonHead(await readHead(async () => createReadStream(path))), path);
    return { srid, features: geojsonFeatures(createReadStream(path), layer), close: async () => {} };
  }
  if (!/\.zip$/i.test(path)) throw new Error(`Unsupported input ${path}`);

  const zip = await openZip(path);
  const close = async () => zip.close();
  try {
    const entries = (await zipEntries(zip)).filter((e) => !e.fileName.endsWith('/') && !e.fileName.startsWith('__MACOSX/'));
    const select = layer.entry ? new RegExp(layer.entry, 'i') : null;
    const candidates = entries.filter((e) => /\.(shp|geojson|json)$/i.test(e.fileName) && (!select || select.test(e.fileName)));
    const data = candidates.filter((e) => !/_graph\.json$/i.test(e.fileName));
    if (data.length !== 1) {
      throw new Error(`${path}: expected one data file, found ${data.map((e) => e.fileName).join(', ') || 'none'}; set "entry" on layer ${layer.id}`);
    }
    const main = data[0]!;

    if (/\.shp$/i.test(main.fileName)) {
      const base = main.fileName.slice(0, -4).toLowerCase();
      const sidecar = (ext: string) => entries.find((e) => e.fileName.toLowerCase() === `${base}.${ext}`);
      const dbf = sidecar('dbf');
      if (!dbf) throw new Error(`${path}: ${main.fileName} has no .dbf`);
      const prj = sidecar('prj');
      const cpg = sidecar('cpg');
      const srid = resolveSrid(layer, prj ? sridFromPrj(await entryText(zip, prj)) : null, main.fileName);
      const encoding = cpg ? (await entryText(zip, cpg)).trim().toLowerCase().replace(/^utf8$/, 'utf-8') || 'utf-8' : 'utf-8';
      const source = await shapefile.open(await entryStream(zip, main), await entryStream(zip, dbf), {
        encoding: /^(utf-8|windows-1252|iso-8859-1)$/.test(encoding) ? encoding : 'utf-8',
      });
      return { srid, features: shapefileFeatures(source), close };
    }

    const srid = resolveSrid(layer, sridFromGeojsonHead(await readHead(() => entryStream(zip, main))), main.fileName);
    return { srid, features: geojsonFeatures(await entryStream(zip, main), layer), close };
  } catch (err) {
    await close();
    throw err;
  }
}

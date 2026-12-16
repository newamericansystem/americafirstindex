import { open, type FileHandle } from 'node:fs/promises';
import { gunzipSync } from 'node:zlib';
import { Compression, PMTiles, type Entry, type RangeResponse, type Source } from 'pmtiles';

export type TileStats = { layers: { layer: string; count: number }[] };
export type ArchiveMetadata = { tilestats?: TileStats; vector_layers?: { id: string; minzoom: number; maxzoom: number; fields?: Record<string, string> }[]; attribution?: string };

class NodeFileSource implements Source {
  constructor(
    private readonly handle: FileHandle,
    private readonly path: string,
  ) {}
  getKey() {
    return this.path;
  }
  async getBytes(offset: number, length: number): Promise<RangeResponse> {
    const buf = Buffer.alloc(length);
    await this.handle.read(buf, 0, length, offset);
    return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + length) as ArrayBuffer };
  }
}

/** Layer feature counts as recorded by tippecanoe (`tilestats`). */
export function layerCounts(meta: ArchiveMetadata): Record<string, number> {
  return Object.fromEntries((meta.tilestats?.layers ?? []).map((l) => [l.layer, l.count]));
}

/** Header and metadata of a local file or a URL. */
export async function readArchive(pathOrUrl: string) {
  if (/^https?:/.test(pathOrUrl)) {
    const archive = new PMTiles(pathOrUrl);
    return { header: await archive.getHeader(), metadata: (await archive.getMetadata()) as ArchiveMetadata };
  }
  const handle = await open(pathOrUrl, 'r');
  try {
    const archive = new PMTiles(new NodeFileSource(handle, pathOrUrl));
    return { header: await archive.getHeader(), metadata: (await archive.getMetadata()) as ArchiveMetadata };
  } finally {
    await handle.close();
  }
}

function readVarint(buf: Buffer, pos: { i: number }): number {
  let result = 0;
  let shift = 0;
  for (;;) {
    const b = buf[pos.i++]!;
    result += (b & 0x7f) * 2 ** shift;
    if (b < 0x80) return result;
    shift += 7;
  }
}

/** Bytes per layer in one Mapbox Vector Tile: top-level field 3 holds layers, whose field 1 is the name. */
export function mvtLayerSizes(tile: Buffer): Map<string, number> {
  const sizes = new Map<string, number>();
  const pos = { i: 0 };
  while (pos.i < tile.length) {
    const tag = readVarint(tile, pos);
    const wire = tag & 7;
    if (wire === 2) {
      const len = readVarint(tile, pos);
      const start = pos.i;
      if (tag >> 3 === 3) {
        const layer = tile.subarray(start, start + len);
        const lp = { i: 0 };
        while (lp.i < layer.length) {
          const t = readVarint(layer, lp);
          const w = t & 7;
          if (t >> 3 === 1 && w === 2) {
            const n = readVarint(layer, lp);
            sizes.set(layer.toString('utf8', lp.i, lp.i + n), len);
            break;
          }
          if (w === 2) lp.i += readVarint(layer, lp);
          else if (w === 0) readVarint(layer, lp);
          else lp.i += w === 1 ? 8 : 4;
        }
      }
      pos.i = start + len;
    } else if (wire === 0) readVarint(tile, pos);
    else pos.i += wire === 1 ? 8 : 4;
  }
  return sizes;
}

/** Largest uncompressed size of each layer across every tile of a local archive. */
export async function largestTilePerLayer(path: string): Promise<Record<string, { bytes: number; tileId: number }>> {
  const handle = await open(path, 'r');
  try {
    const source = new NodeFileSource(handle, path);
    const archive = new PMTiles(source);
    const header = await archive.getHeader();
    const largest: Record<string, { bytes: number; tileId: number }> = {};
    const seen = new Set<number>();

    const walk = async (offset: number, length: number) => {
      const entries: Entry[] = await archive.cache.getDirectory(source, offset, length, header);
      for (const e of entries) {
        if (e.runLength === 0) {
          await walk(header.leafDirectoryOffset + e.offset, e.length);
          continue;
        }
        if (seen.has(e.offset)) continue;
        seen.add(e.offset);
        const raw = Buffer.alloc(e.length);
        await handle.read(raw, 0, e.length, header.tileDataOffset + e.offset);
        const tile = header.tileCompression === Compression.Gzip ? gunzipSync(raw) : raw;
        for (const [layer, bytes] of mvtLayerSizes(tile)) {
          if (bytes > (largest[layer]?.bytes ?? 0)) largest[layer] = { bytes, tileId: e.tileId };
        }
      }
    };
    await walk(header.rootDirectoryOffset, header.rootDirectoryLength);
    return largest;
  } finally {
    await handle.close();
  }
}

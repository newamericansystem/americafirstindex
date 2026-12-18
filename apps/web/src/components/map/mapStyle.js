import { layers as basemapLayers, namedFlavor } from '@protomaps/basemaps';

/** Contiguous U.S.: the initial national view (Alaska and Hawaii render in place; insets are backlog). */
export const CONUS_BOUNDS = [[-125, 24], [-66.5, 49.5]];

/** Zooming out this many levels below the personal fit enters Explore mode. */
export const EXPLORE_ZOOM_OUT = 1.5;
export const PRECINCT_MIN_ZOOM = 9;

/** Personal-mode levels, broadest first, with their legend labels. */
export const PERSONAL_LEVELS = [
  { type: 'cd', label: 'Congressional district', short: 'Congress', swatch: 'solid' },
  { type: 'sldu', label: 'State senate district', short: 'State Senate', swatch: 'dashed' },
  { type: 'sldl', label: 'State house district', short: 'State House', swatch: 'dotted' },
  { type: 'vtd', label: 'Precinct', short: 'Precinct', swatch: 'fill' },
];

/** Explore-mode layer selector. */
export const EXPLORE_LAYERS = [
  { type: 'cd', label: 'Congress' },
  { type: 'sldu', label: 'State Senate' },
  { type: 'sldl', label: 'State House' },
  { type: 'county', label: 'Counties' },
  { type: 'vtd', label: 'Precincts' },
];

const GOLD = '#d4ad52';

const OUTLINE = {
  cd: { color: '#f0d060', width: 3.5 },
  sldu: { color: '#fff2d0', width: 2.25, dasharray: [3, 2] },
  sldl: { color: '#d4ad52', width: 2.25, dasharray: [0.5, 1.75] },
  vtd: { color: '#b89838', width: 1.25 },
};

/** The boundary type of a key: "TX-23" cd, "TX-U-14" sldu, "TX-L-121" sldl, "48453" county, "TX-V-…" vtd, "TX" state. */
export function boundaryTypeOfKey(key) {
  if (/^[A-Z]{2}$/.test(key)) return 'state';
  if (/^[A-Z]{2}-\d+$/.test(key)) return 'cd';
  if (/^[A-Z]{2}-U-/.test(key)) return 'sldu';
  if (/^[A-Z]{2}-L-/.test(key)) return 'sldl';
  if (/^[A-Z]{2}-V-/.test(key)) return 'vtd';
  if (/^\d{5}$/.test(key)) return 'county';
  return null;
}

/** The sprite set's flavor ("…/sprites/v4/dark" → "dark"), so basemap colors and icons match. */
export function basemapFlavor(basemap) {
  const name = basemap?.sprite?.match(/\/([a-z]+)\/?$/)?.[1];
  return ['light', 'dark', 'white', 'grayscale', 'black'].includes(name) ? name : 'dark';
}

/**
 * The starting style: the street basemap when `map.basemap` is published, otherwise a plain grey background
 * (no glyphs or sprite needed, so nothing fails to load).
 */
export function baseStyle(basemap) {
  const background = { id: 'background', type: 'background', paint: { 'background-color': '#34312b' } };
  if (!basemap?.url) return { version: 8, sources: {}, layers: [background] };
  return {
    version: 8,
    glyphs: basemap.glyphs,
    sprite: basemap.sprite,
    sources: {
      basemap: { type: 'vector', url: `pmtiles://${basemap.url}` },
    },
    layers: basemapLayers('basemap', namedFlavor(basemapFlavor(basemap)), { lang: 'en' }),
  };
}

/** A world rectangle with the state's outer rings as holes: dims everything outside the visitor's state. */
export function maskFeature(stateGeometry) {
  const world = [[-180, -85], [180, -85], [180, 85], [-180, 85], [-180, -85]];
  const polys = stateGeometry?.type === 'Polygon' ? [stateGeometry.coordinates] : stateGeometry?.coordinates ?? [];
  const holes = polys.map((p) => [...p[0]].reverse()).filter((ring) => ring.length >= 4);
  return { type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [world, ...holes] } };
}

export const personalSourceId = (type) => `mine-${type}`;

export const personalHitLayerId = (type) => `mine-${type}-hit`;

/** The tint of a personal level's hit layer: a light wash on the selected level (stronger on hover), none on the rest. */
export const personalHitOpacity = (active) => (active ? hoverOr(0.2, 0.07) : 0);

/**
 * Layers for the visitor's own boundaries (GeoJSON sources `mine-<type>`), drawn above the basemap. Each level has a
 * fill "hit" layer under the outlines, so the selected level can be tapped to open who represents it.
 */
export function personalLayers(types, activeLevel = 'cd') {
  const out = [];
  if (types.includes('state')) {
    out.push({ id: 'mine-mask', type: 'fill', source: 'mine-mask', paint: { 'fill-color': '#0f0d08', 'fill-opacity': 0.55 } });
  }
  if (types.includes('vtd')) {
    out.push({ id: 'mine-vtd-fill', type: 'fill', source: personalSourceId('vtd'), paint: { 'fill-color': GOLD, 'fill-opacity': 0.16 } });
  }
  for (const type of ['cd', 'sldu', 'sldl', 'vtd']) {
    if (!types.includes(type)) continue;
    out.push({
      id: personalHitLayerId(type),
      type: 'fill',
      source: personalSourceId(type),
      paint: { 'fill-color': GOLD, 'fill-opacity': personalHitOpacity(type === activeLevel) },
    });
  }
  for (const type of ['vtd', 'sldl', 'sldu', 'cd']) {
    if (!types.includes(type)) continue;
    const o = OUTLINE[type];
    out.push({
      id: `mine-${type}-line`,
      type: 'line',
      source: personalSourceId(type),
      layout: { 'line-join': 'round', 'line-cap': type === 'sldl' ? 'round' : 'butt' },
      paint: { 'line-color': o.color, 'line-width': o.width, ...(o.dasharray ? { 'line-dasharray': o.dasharray } : {}) },
    });
  }
  return out;
}

export const TILES_SOURCE = 'boundaries';

/** The vector source for the published boundary tiles; `key` becomes the feature id for feature-state. */
export function tilesSource(tiles) {
  return { type: 'vector', url: `pmtiles://${tiles.url}`, promoteId: 'key' };
}

const selectedOr = (selected, fallback) => ['case', ['boolean', ['feature-state', 'selected'], false], selected, fallback];
const hoverOr = (hover, fallback) => ['case', ['boolean', ['feature-state', 'hover'], false], hover, fallback];

/** Explore layers for one boundary type: gold outlines, a light fill on hover and selection. */
export function exploreLayers(type) {
  const isCd = type === 'cd';
  const minzoom = type === 'vtd' ? PRECINCT_MIN_ZOOM : 0;
  return [
    {
      id: `explore-${type}-fill`,
      type: 'fill',
      source: TILES_SOURCE,
      'source-layer': type,
      minzoom,
      paint: {
        'fill-color': GOLD,
        'fill-opacity': selectedOr(0.35, hoverOr(0.22, 0.04)),
      },
    },
    {
      id: `explore-${type}-line`,
      type: 'line',
      source: TILES_SOURCE,
      'source-layer': type,
      minzoom,
      paint: {
        'line-color': selectedOr('#fff2d0', isCd ? GOLD : '#b89838'),
        'line-width': selectedOr(3, hoverOr(2, type === 'vtd' ? 0.6 : 1)),
        'line-opacity': selectedOr(1, 0.7),
      },
    },
  ];
}

/** State outlines for context in Explore mode. */
export const STATE_LINES = {
  id: 'explore-state-line',
  type: 'line',
  source: TILES_SOURCE,
  'source-layer': 'state',
  paint: { 'line-color': '#8a7228', 'line-width': 1.2 },
};

/** The `[[w, s], [e, n]]` bounds of a `[w, s, e, n]` bbox. */
export const bboxBounds = (bbox) => [[bbox[0], bbox[1]], [bbox[2], bbox[3]]];

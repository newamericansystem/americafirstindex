import { useEffect, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
// Vite pre-bundles maplibre-gl, which breaks its own relative worker URL; point it at the worker file explicitly.
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import { Protocol } from 'pmtiles';
import { api } from '../../lib/api';
import {
  CONUS_BOUNDS,
  EXPLORE_LAYERS,
  EXPLORE_ZOOM_OUT,
  PERSONAL_LEVELS,
  PRECINCT_MIN_ZOOM,
  STATE_LINES,
  TILES_SOURCE,
  baseStyle,
  bboxBounds,
  exploreLayers,
  maskFeature,
  personalHitLayerId,
  personalHitOpacity,
  personalLayers,
  personalSourceId,
  tilesSource,
} from './mapStyle';
import './AfiMap.css';

let protocolAdded = false;
function ensureProtocol() {
  if (protocolAdded) return;
  maplibregl.setWorkerUrl(workerUrl);
  maplibregl.addProtocol('pmtiles', new Protocol().tile);
  protocolAdded = true;
}

const boundaryCache = new Map();

/** One boundary as GeoJSON plus its bbox, cached for the page's lifetime (the URL is immutable per version). */
export function fetchBoundary(type, key, version) {
  const id = `${version ?? ''}|${type}|${key}`;
  if (!boundaryCache.has(id)) {
    const q = version ? `?v=${encodeURIComponent(version)}` : '';
    const p = api(`/v1/boundaries/${type}/${encodeURIComponent(key)}${q}`).catch((err) => {
      boundaryCache.delete(id);
      throw err;
    });
    boundaryCache.set(id, p);
  }
  return boundaryCache.get(id);
}

const smallScreen = () => typeof window !== 'undefined' && window.matchMedia?.('(max-width: 768px)').matches;

function setVisibility(map, ids, visible) {
  for (const id of ids) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
}

/**
 * The site map (MapLibre GL + PMTiles), used by the landing page in two modes:
 * - `personal`: only the visitor's own boundaries (GeoJSON from `/v1/boundaries/:type/:key`) over the basemap,
 *   with the rest of the country dimmed; no boundary tiles are downloaded.
 * - `explore`: the national map from the published boundary tiles, one boundary type at a time.
 * In both, tapping a district (the selected level in personal mode) calls `onSelect({ type, key, name })`.
 * Zooming out well past the personal view, or the Explore button, asks the parent to switch with `onModeChange`.
 */
export default function AfiMap({
  mode,
  onModeChange,
  personal = null,
  tiles = null,
  basemap = null,
  focus = null,
  onSelect,
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const [ready, setReady] = useState(false);
  const [level, setLevel] = useState('cd');
  const [layer, setLayer] = useState('cd');
  const [zoom, setZoom] = useState(3);
  const [shapes, setShapes] = useState({});
  const [error, setError] = useState(null);
  const fitZoomRef = useRef(null);
  const programmaticRef = useRef(false);
  const fitIdRef = useRef(0);
  const modeRef = useRef(mode);
  const layerRef = useRef(layer);
  const levelRef = useRef(level);
  const personalHoverRef = useRef(null);
  const selectedRef = useRef(null);
  const hoverRef = useRef(null);
  const onSelectRef = useRef(onSelect);
  const onModeChangeRef = useRef(onModeChange);
  modeRef.current = mode;
  layerRef.current = layer;
  levelRef.current = level;
  onSelectRef.current = onSelect;
  onModeChangeRef.current = onModeChange;

  /** Fits the map without counting as the visitor zooming out. */
  function fit(bounds, { record = false, maxZoom = 15 } = {}) {
    const map = mapRef.current;
    if (!map) return;
    const fitId = ++fitIdRef.current;
    programmaticRef.current = true;
    // End a fit still animating first: its `moveend` (fired by stopping it) must not mark this one finished, or this
    // fit's zoom-out (e.g. from a State Senate district to a larger congressional one) would count as the visitor's.
    map.stop();
    map.once('moveend', () => {
      if (fitId !== fitIdRef.current) return;
      programmaticRef.current = false;
      if (record) fitZoomRef.current = map.getZoom();
    });
    map.fitBounds(bounds, { padding: smallScreen() ? 24 : 48, maxZoom, duration: 600 });
  }

  // Create the map once.
  useEffect(() => {
    ensureProtocol();
    const credits = [basemap?.attribution, tiles?.attribution].filter(Boolean);
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: baseStyle(basemap),
      bounds: CONUS_BOUNDS,
      attributionControl: false,
      cooperativeGestures: smallScreen(),
      dragRotate: false,
      pitchWithRotate: false,
      maxZoom: 16,
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    map.addControl(new maplibregl.AttributionControl({ compact: true, customAttribution: credits }), 'bottom-right');
    // The compact attribution starts expanded and would cover the legend on phones; start it collapsed (ⓘ opens it).
    // Collapsing it at once, not on `load`, keeps it from jumping seconds after the page appears (layout shift).
    const collapseAttribution = () =>
      containerRef.current?.querySelector('.maplibregl-compact-show')?.classList.remove('maplibregl-compact-show');
    collapseAttribution();
    map.once('styledata', collapseAttribution);
    map.touchZoomRotate?.disableRotation?.();
    // Sources and layers can be added once the style is in; `load` would also wait for the first full set of
    // basemap tiles, which delays the visitor's own district for seconds on a slow connection.
    const markReady = () => setReady(true);
    map.once('style.load', markReady);
    map.once('load', markReady);
    map.once('load', collapseAttribution);
    map.on('error', (e) => console.warn('map error', e?.error?.message ?? e));

    // Personal mode: the selected level's district opens who represents it.
    const personalFeatureAt = (point) => {
      if (modeRef.current !== 'personal') return null;
      const id = personalHitLayerId(levelRef.current);
      if (!map.getLayer(id)) return null;
      return map.queryRenderedFeatures(point, { layers: [id] })?.[0] ?? null;
    };
    const setPersonalHover = (next) => {
      if (personalHoverRef.current?.id === next?.id && personalHoverRef.current?.source === next?.source) return;
      if (personalHoverRef.current) map.setFeatureState(personalHoverRef.current, { hover: false });
      personalHoverRef.current = next;
      if (next) map.setFeatureState(next, { hover: true });
    };
    map.on('click', (e) => {
      const f = personalFeatureAt(e.point);
      if (!f) return;
      onSelectRef.current?.({ type: levelRef.current, key: f.properties.key, name: f.properties.name });
    });
    map.on('mousemove', (e) => {
      if (modeRef.current !== 'personal') return;
      const f = personalFeatureAt(e.point);
      map.getCanvas().style.cursor = f ? 'pointer' : '';
      setPersonalHover(f ? { source: personalSourceId(levelRef.current), id: f.properties.key } : null);
    });
    map.on('zoomend', () => {
      const z = map.getZoom();
      setZoom(z);
      if (programmaticRef.current || modeRef.current !== 'personal' || fitZoomRef.current == null) return;
      if (z < fitZoomRef.current - EXPLORE_ZOOM_OUT) onModeChangeRef.current?.('explore');
    });
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps -- the style is fixed for the page's lifetime

  // Personal mode: fetch and draw the visitor's own boundaries.
  const keys = personal?.keys ?? {};
  const personalId = personal ? ['state', 'cd', 'sldu', 'sldl', 'vtd'].map((t) => (t === 'state' ? personal.state : keys[t]) ?? '').join('|') : '';
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || !personal) return;
    let active = true;
    const wanted = [['state', personal.state], ...['cd', 'sldu', 'sldl', 'vtd'].map((t) => [t, keys[t]])].filter(([, k]) => k);
    Promise.all(
      wanted.map(([type, key]) =>
        fetchBoundary(type, key, personal.version).then(
          (f) => [type, f],
          () => [type, null],
        ),
      ),
    ).then((results) => {
      if (!active || !mapRef.current) return;
      const next = Object.fromEntries(results.filter(([, f]) => f));
      // Replace any previous location's shapes.
      for (const l of map.getStyle()?.layers ?? []) if (l.id.startsWith('mine-')) map.removeLayer(l.id);
      for (const id of Object.keys(map.getStyle()?.sources ?? {})) if (id.startsWith('mine-')) map.removeSource(id);
      for (const [type, f] of Object.entries(next)) {
        if (type === 'state') {
          map.addSource('mine-mask', { type: 'geojson', data: maskFeature(f.geometry) });
        } else {
          map.addSource(personalSourceId(type), {
            type: 'geojson',
            promoteId: 'key',
            data: { type: 'Feature', properties: { key: f.key, name: f.name }, geometry: f.geometry },
          });
        }
      }
      for (const l of personalLayers(Object.keys(next), levelRef.current)) map.addLayer(l);
      setShapes(next);
      if (!next.cd && !next.state) setError('Your district map could not be loaded.');
    });
    return () => {
      active = false;
    };
  }, [ready, personalId]); // eslint-disable-line react-hooks/exhaustive-deps -- keyed by the location

  // Fit the selected level (default: congressional district) whenever personal mode shows.
  const fitTarget = shapes[level] ?? shapes.cd ?? shapes.state;
  useEffect(() => {
    if (!ready || mode !== 'personal' || !fitTarget) return;
    fit(bboxBounds(fitTarget.bbox), { record: true });
  }, [ready, mode, fitTarget]); // eslint-disable-line react-hooks/exhaustive-deps

  // Personal layers show only in personal mode; Explore's boundary tiles (the chosen type and state lines) only in
  // Explore, so returning to My Area leaves just the visitor's own districts.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const ids = (map.getStyle()?.layers ?? []).map((l) => l.id).filter((id) => id.startsWith('mine-'));
    setVisibility(map, ids, mode === 'personal');
    setLayerVisibility(layer);
    if (mode !== 'personal') {
      if (personalHoverRef.current) map.setFeatureState(personalHoverRef.current, { hover: false });
      personalHoverRef.current = null;
    }
  }, [ready, mode, shapes]); // eslint-disable-line react-hooks/exhaustive-deps

  // Tint the selected personal level, the one a tap opens.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    for (const { type } of PERSONAL_LEVELS) {
      const id = personalHitLayerId(type);
      if (map.getLayer(id)) map.setPaintProperty(id, 'fill-opacity', personalHitOpacity(type === level));
    }
  }, [ready, level, shapes]);

  // Explore mode: add the boundary tiles the first time it is entered, never before.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map || mode !== 'explore' || !tiles?.url || map.getSource(TILES_SOURCE)) return;
    map.addSource(TILES_SOURCE, tilesSource(tiles));
    for (const { type } of EXPLORE_LAYERS) for (const l of exploreLayers(type)) map.addLayer(l);
    map.addLayer(STATE_LINES);

    const featureAt = (e) => e.features?.[0];
    for (const { type } of EXPLORE_LAYERS) {
      const fillId = `explore-${type}-fill`;
      map.on('mousemove', fillId, (e) => {
        const f = featureAt(e);
        if (!f || layerRef.current !== type) return;
        map.getCanvas().style.cursor = 'pointer';
        if (hoverRef.current?.id === f.id) return;
        if (hoverRef.current) map.setFeatureState(hoverRef.current, { hover: false });
        hoverRef.current = { source: TILES_SOURCE, sourceLayer: type, id: f.id };
        map.setFeatureState(hoverRef.current, { hover: true });
      });
      map.on('mouseleave', fillId, () => {
        map.getCanvas().style.cursor = '';
        if (hoverRef.current) map.setFeatureState(hoverRef.current, { hover: false });
        hoverRef.current = null;
      });
      map.on('click', fillId, (e) => {
        const f = featureAt(e);
        if (!f || layerRef.current !== type) return;
        select(type, f.properties.key);
        onSelectRef.current?.({ type, key: f.properties.key, name: f.properties.name, state: f.properties.state });
      });
    }
    setLayerVisibility(layerRef.current);
  }, [ready, mode, tiles?.url]); // eslint-disable-line react-hooks/exhaustive-deps

  function select(type, key) {
    const map = mapRef.current;
    if (!map || !map.getSource(TILES_SOURCE)) return;
    if (selectedRef.current) map.setFeatureState(selectedRef.current, { selected: false });
    selectedRef.current = key ? { source: TILES_SOURCE, sourceLayer: type, id: key } : null;
    if (selectedRef.current) map.setFeatureState(selectedRef.current, { selected: true });
  }

  function setLayerVisibility(type) {
    const map = mapRef.current;
    if (!map) return;
    const explore = modeRef.current === 'explore';
    for (const l of EXPLORE_LAYERS) setVisibility(map, [`explore-${l.type}-fill`, `explore-${l.type}-line`], explore && l.type === type);
    setVisibility(map, [STATE_LINES.id], explore);
  }

  useEffect(() => {
    if (ready) setLayerVisibility(layer);
  }, [ready, layer]); // eslint-disable-line react-hooks/exhaustive-deps

  // Fly to a boundary (deep links, carousel cards) and select it.
  useEffect(() => {
    if (!ready || !focus?.key) return;
    let active = true;
    if (mode === 'explore' && EXPLORE_LAYERS.some((l) => l.type === focus.type)) setLayer(focus.type);
    fetchBoundary(focus.type, focus.key).then(
      (f) => {
        if (!active) return;
        fit(bboxBounds(f.bbox), { maxZoom: focus.type === 'vtd' ? 14 : 11 });
        select(focus.type, focus.key);
      },
      () => {},
    );
    return () => {
      active = false;
    };
  }, [ready, focus?.seq, focus?.key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Entering Explore by button with nothing to focus: show the country.
  const prevMode = useRef(mode);
  useEffect(() => {
    if (ready && prevMode.current === 'personal' && mode === 'explore' && !focus?.key) {
      const map = mapRef.current;
      if (map && fitZoomRef.current != null && map.getZoom() >= fitZoomRef.current - EXPLORE_ZOOM_OUT) fit(CONUS_BOUNDS);
    }
    prevMode.current = mode;
  }, [ready, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const precinctNote = mode === 'personal' && /2020/.test(shapes.vtd?.vintage ?? '');
  const levels = PERSONAL_LEVELS.filter((l) => shapes[l.type]);

  return (
    <div className={`afi-map afi-map-${mode}`}>
      <div ref={containerRef} className="afi-map-canvas" data-testid="afi-map" />

      <div className="afi-map-overlay afi-map-top">
        {mode === 'personal' ? (
          <button type="button" className="afi-map-btn afi-map-explore" onClick={() => onModeChange?.('explore')}>
            Explore the map
          </button>
        ) : (
          personal && (
            <button type="button" className="afi-map-btn" onClick={() => onModeChange?.('personal')}>
              Back to my area
            </button>
          )
        )}
        {mode === 'explore' && (
          <div className="afi-map-layers" role="group" aria-label="Map layer">
            {EXPLORE_LAYERS.map((l) => (
              <button
                key={l.type}
                type="button"
                aria-pressed={layer === l.type}
                className={`afi-layer-btn${layer === l.type ? ' active' : ''}`}
                onClick={() => setLayer(l.type)}
              >
                {l.label}
              </button>
            ))}
            {layer === 'vtd' && zoom < PRECINCT_MIN_ZOOM && <p className="afi-map-note">Zoom in to see precincts</p>}
            {!tiles?.url && <p className="afi-map-note">District map data is not available yet.</p>}
          </div>
        )}
      </div>

      {mode === 'personal' && levels.length > 0 && (
        <div className="afi-map-overlay afi-map-legend" role="group" aria-label="Show district">
          <div className="afi-legend-items">
            {levels.map((l) => (
              <button
                key={l.type}
                type="button"
                aria-pressed={level === l.type}
                aria-label={[l.label, shapes[l.type]?.name].filter(Boolean).join(': ')}
                className={`afi-legend-item${level === l.type ? ' active' : ''}`}
                onClick={() => {
                  setLevel(l.type);
                  if (shapes[l.type]) fit(bboxBounds(shapes[l.type].bbox), { record: true });
                }}
              >
                <span className={`afi-swatch afi-swatch-${l.swatch}`} aria-hidden="true" />
                <span className="afi-legend-text">
                  <span className="afi-legend-long">{l.label}</span>
                  <span className="afi-legend-short">{l.short}</span>
                  {shapes[l.type]?.name && <small>{shapes[l.type].name}</small>}
                </span>
              </button>
            ))}
          </div>
          {/* Phones show short labels; the selected district's name goes here instead. */}
          {shapes[level]?.name && <p className="afi-legend-current">{shapes[level].name}</p>}
          <p className="afi-map-note afi-legend-hint">Tap the highlighted district to see who represents it.</p>
          {precinctNote && <p className="afi-map-note">Precinct boundaries as of 2020; your county may have changed them.</p>}
        </div>
      )}

      {error && <p className="afi-map-overlay afi-map-error" role="status">{error}</p>}
    </div>
  );
}

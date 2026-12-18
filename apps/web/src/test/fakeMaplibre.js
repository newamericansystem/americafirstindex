/**
 * A stand-in for `maplibre-gl` in jsdom (no WebGL): records sources, layers and feature state, and fires `load`
 * and `moveend` the way the real map does, so components can be tested for what they add and when.
 */
export const maps = [];

class Control {
  constructor(options) {
    this.options = options;
  }
}

export class FakeMap {
  constructor(options) {
    this.options = options;
    this.sources = {};
    this.layers = [];
    this.handlers = [];
    this.featureState = new Map();
    this.zoom = 4;
    this.fits = [];
    this.touchZoomRotate = { disableRotation() {} };
    maps.push(this);
    setTimeout(() => {
      this.fire('style.load');
      this.fire('load');
    }, 0);
  }
  on(event, layerOrFn, fn) {
    this.handlers.push({ event, layer: fn ? layerOrFn : null, fn: fn ?? layerOrFn, once: false });
    return this;
  }
  once(event, fn) {
    this.handlers.push({ event, layer: null, fn, once: true });
    return this;
  }
  fire(event, data = {}, layer = null) {
    for (const h of [...this.handlers]) {
      if (h.event !== event || h.layer !== layer) continue;
      if (h.once) this.handlers.splice(this.handlers.indexOf(h), 1);
      h.fn({ type: event, target: this, ...data });
    }
  }
  addControl() {}
  remove() {
    this.removed = true;
  }
  getStyle() {
    return { sources: this.sources, layers: this.layers };
  }
  addSource(id, source) {
    if (this.sources[id]) throw new Error(`Source "${id}" already exists`);
    this.sources[id] = source;
  }
  getSource(id) {
    return this.sources[id];
  }
  removeSource(id) {
    delete this.sources[id];
  }
  addLayer(layer) {
    this.layers.push(layer);
  }
  getLayer(id) {
    return this.layers.find((l) => l.id === id);
  }
  removeLayer(id) {
    this.layers = this.layers.filter((l) => l.id !== id);
  }
  setLayoutProperty(id, name, value) {
    const l = this.getLayer(id);
    if (l) l.layout = { ...l.layout, [name]: value };
  }
  setPaintProperty(id, name, value) {
    const l = this.getLayer(id);
    if (l) l.paint = { ...l.paint, [name]: value };
  }
  /** Features "under" a point: tests set `map.rendered = { [layerId]: [features] }`. */
  queryRenderedFeatures(point, { layers = [] } = {}) {
    return layers.flatMap((id) => (this.getLayer(id)?.layout?.visibility === 'none' ? [] : this.rendered?.[id] ?? []));
  }
  setFeatureState(target, state) {
    const k = `${target.sourceLayer ?? target.source}:${target.id}`;
    this.featureState.set(k, { ...this.featureState.get(k), ...state });
  }
  fitBounds(bounds) {
    this.fits.push(bounds);
    setTimeout(() => {
      this.fire('moveend');
      this.fire('zoomend');
    }, 0);
  }
  getZoom() {
    return this.zoom;
  }
  getCanvas() {
    return { style: {} };
  }
}

export const fakeMaplibreModule = {
  Map: FakeMap,
  NavigationControl: Control,
  AttributionControl: Control,
  addProtocol() {},
  setWorkerUrl() {},
};

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { maps } from '../../test/fakeMaplibre';
import { boundaryTypeOfKey, maskFeature } from './mapStyle';

vi.mock('maplibre-gl', async () => (await import('../../test/fakeMaplibre')).fakeMaplibreModule);
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?url', () => ({ default: '/worker.mjs' }));

const square = (x, y) => ({ type: 'MultiPolygon', coordinates: [[[[x, y], [x + 1, y], [x + 1, y + 1], [x, y + 1], [x, y]]]] });
const requests = [];
vi.mock('../../lib/api', () => ({
  api: vi.fn(async (path) => {
    requests.push(path);
    const m = path.match(/^\/v1\/boundaries\/(\w+)\/([^?]+)/);
    if (!m) throw Object.assign(new Error('not found'), { status: 404 });
    const key = decodeURIComponent(m[2]);
    return { type: m[1], key, name: `${key} name`, state: 'TX', vintage: m[1] === 'vtd' ? '2020 baseline' : '2026', bbox: [-98, 30, -97, 31], geometry: square(-98, 30) };
  }),
}));

const { default: AfiMap } = await import('./AfiMap');

const TILES = { url: 'http://media.test/tiles/boundaries/abc.pmtiles', attribution: 'Census' };
const PERSONAL = { state: 'TX', version: 'v1', keys: { cd: 'TX-37', sldu: 'TX-U-14', sldl: 'TX-L-49', vtd: 'TX-V-48453-101' } };

beforeEach(() => {
  maps.length = 0;
  requests.length = 0;
});
afterEach(cleanup);

const sourceUrls = (map) => Object.values(map.sources).map((s) => s.url).filter(Boolean);

describe('AfiMap', () => {
  it('in personal mode downloads only the visitor’s boundaries, then adds the tiles source on Explore', async () => {
    const onModeChange = vi.fn();
    const { rerender } = render(<AfiMap mode="personal" personal={PERSONAL} tiles={TILES} onModeChange={onModeChange} />);
    await waitFor(() => expect(maps[0].sources['mine-cd']).toBeTruthy());
    const map = maps[0];
    expect(Object.keys(map.sources).sort()).toEqual(['mine-cd', 'mine-mask', 'mine-sldl', 'mine-sldu', 'mine-vtd']);
    expect(sourceUrls(map)).toEqual([]); // no boundary tiles, and no basemap without map.basemap
    expect(requests.sort()).toEqual([
      '/v1/boundaries/cd/TX-37?v=v1',
      '/v1/boundaries/sldl/TX-L-49?v=v1',
      '/v1/boundaries/sldu/TX-U-14?v=v1',
      '/v1/boundaries/state/TX?v=v1',
      '/v1/boundaries/vtd/TX-V-48453-101?v=v1',
    ]);
    // Legend doubles as the level switcher; 2020 precincts carry the note.
    expect(screen.getByRole('button', { name: /Congressional district/ }).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByText(/Precinct boundaries as of 2020/)).toBeTruthy();

    await userEvent.click(screen.getByRole('button', { name: 'Explore the map' }));
    expect(onModeChange).toHaveBeenCalledWith('explore');
    rerender(<AfiMap mode="explore" personal={PERSONAL} tiles={TILES} onModeChange={onModeChange} />);
    await waitFor(() => expect(map.sources.boundaries).toBeTruthy());
    expect(map.sources.boundaries).toEqual({ type: 'vector', url: `pmtiles://${TILES.url}`, promoteId: 'key' });
    expect(map.getLayer('mine-cd-line').layout.visibility).toBe('none');
    expect(map.getLayer('explore-cd-line').layout.visibility).toBe('visible');
    expect(map.getLayer('explore-state-line').layout.visibility).toBe('visible');
    // Congressional districts are plain gold now, not colored by rating.
    expect(JSON.stringify(map.getLayer('explore-cd-fill').paint)).not.toContain('bucket');
    expect(screen.getByRole('button', { name: 'Back to my area' })).toBeTruthy();

    // Back to My Area: only the visitor's own districts, no Explore boundaries.
    rerender(<AfiMap mode="personal" personal={PERSONAL} tiles={TILES} onModeChange={onModeChange} />);
    await waitFor(() => expect(map.getLayer('mine-cd-line').layout.visibility).toBe('visible'));
    const explore = map.layers.filter((l) => l.id.startsWith('explore-'));
    expect(explore.length).toBeGreaterThan(0);
    expect(explore.every((l) => l.layout?.visibility === 'none')).toBe(true);
  });

  it('in personal mode opens the selected level’s district when it is tapped', async () => {
    const onSelect = vi.fn();
    render(<AfiMap mode="personal" personal={PERSONAL} tiles={TILES} onSelect={onSelect} />);
    await waitFor(() => expect(maps[0].getLayer('mine-sldu-hit')).toBeTruthy());
    const map = maps[0];
    map.rendered = {
      'mine-cd-hit': [{ properties: { key: 'TX-37', name: 'TX-37 name' } }],
      'mine-sldu-hit': [{ properties: { key: 'TX-U-14', name: 'TX-U-14 name' } }],
    };
    map.fire('click', { point: { x: 10, y: 10 } });
    expect(onSelect).toHaveBeenLastCalledWith({ type: 'cd', key: 'TX-37', name: 'TX-37 name' });

    await userEvent.click(screen.getByRole('button', { name: /State senate district/ }));
    expect(map.getLayer('mine-sldu-hit').paint['fill-opacity']).not.toBe(0);
    expect(map.getLayer('mine-cd-hit').paint['fill-opacity']).toBe(0);
    map.fire('click', { point: { x: 10, y: 10 } });
    expect(onSelect).toHaveBeenLastCalledWith({ type: 'sldu', key: 'TX-U-14', name: 'TX-U-14 name' });

    map.rendered = {};
    map.fire('click', { point: { x: 500, y: 500 } });
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it('enters Explore when the visitor zooms out well past the personal view', async () => {
    const onModeChange = vi.fn();
    render(<AfiMap mode="personal" personal={PERSONAL} tiles={TILES} onModeChange={onModeChange} />);
    await waitFor(() => expect(maps[0].fits.length).toBeGreaterThan(0));
    const map = maps[0];
    // The fit settles at the fake map's zoom (4) and is remembered as the personal view.
    await waitFor(() => expect(map.handlers.some((h) => h.once && h.event === 'moveend')).toBe(false));
    map.zoom = 3;
    map.fire('zoomend');
    expect(onModeChange).not.toHaveBeenCalled();
    map.zoom = 2;
    map.fire('zoomend');
    expect(onModeChange).toHaveBeenCalledWith('explore');
  });

  it('stays in My Area when switching to a larger district zooms the map out', async () => {
    const onModeChange = vi.fn();
    render(<AfiMap mode="personal" personal={PERSONAL} tiles={TILES} onModeChange={onModeChange} />);
    await waitFor(() => expect(maps[0].sources['mine-sldu']).toBeTruthy());
    const map = maps[0];
    const settled = () => waitFor(() => expect(map.animation).toBeNull());
    await settled();

    map.fitZooms = [11, 11];
    await userEvent.click(screen.getByRole('button', { name: /State senate district/ }));
    await settled();
    // Back to the congressional district: two fits (the button's and the level's), the second interrupting the first.
    map.fitZooms = [7, 7];
    await userEvent.click(screen.getByRole('button', { name: /Congressional district/ }));
    await settled();
    expect(map.zoom).toBe(7);
    expect(onModeChange).not.toHaveBeenCalled();

    // The new view is the one zooming out is measured from.
    map.zoom = 6;
    map.fire('zoomend');
    expect(onModeChange).not.toHaveBeenCalled();
    map.zoom = 5;
    map.fire('zoomend');
    expect(onModeChange).toHaveBeenCalledWith('explore');
  });

  it('shows the plain background and no tiles when nothing is published', async () => {
    render(<AfiMap mode="explore" tiles={null} basemap={null} />);
    await waitFor(() => expect(maps[0]).toBeTruthy());
    expect(maps[0].options.style.layers.map((l) => l.id)).toEqual(['background']);
    expect(await screen.findByText('District map data is not available yet.')).toBeTruthy();
    expect(maps[0].sources).toEqual({});
  });

  it('flies to and selects a focused boundary', async () => {
    render(<AfiMap mode="explore" tiles={TILES} focus={{ type: 'sldu', key: 'TX-U-14', seq: 1 }} />);
    await waitFor(() => expect(maps[0].featureState.get('sldu:TX-U-14')).toEqual({ selected: true }));
    expect(screen.getByRole('button', { name: 'State Senate' }).getAttribute('aria-pressed')).toBe('true');
  });
});

describe('map helpers', () => {
  it('knows a boundary type from its key', () => {
    expect(['TX', 'TX-23', 'TX-U-14', 'TX-L-121', '48453', 'TX-V-48453-101', 'x'].map(boundaryTypeOfKey)).toEqual([
      'state', 'cd', 'sldu', 'sldl', 'county', 'vtd', null,
    ]);
  });

  it('builds a world mask with the state as holes', () => {
    const f = maskFeature(square(-98, 30));
    expect(f.geometry.coordinates).toHaveLength(2);
    expect(f.geometry.coordinates[1]).toHaveLength(5);
  });
});

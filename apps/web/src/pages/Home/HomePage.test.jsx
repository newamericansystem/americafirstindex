import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { maps } from '../../test/fakeMaplibre';
import HomePage from './HomePage';

vi.mock('maplibre-gl', async () => (await import('../../test/fakeMaplibre')).fakeMaplibreModule);
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?url', () => ({ default: '/worker.mjs' }));

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const square = { type: 'MultiPolygon', coordinates: [[[[-98, 30], [-97, 30], [-97, 31], [-98, 31], [-98, 30]]]] };

const ROUTES = [
  [/^\/v1\/config$/, () => json({ featureFlags: {}, settings: { 'map.tiles': { url: 'http://media.test/t.pmtiles' } } })],
  [/^\/v1\/endorsements$/, () => json([])],
  [/^\/v1\/ratings\/house$/, () => json({ periods: [], ratings: [] })],
  [/^\/v1\/members\/by-district\/TX-0?1$/, () => json({ bioguideId: 'G000552', name: 'Gohmert, Louie', state: 'TX', district: 1, party: 'Republican' })],
  [/^\/v1\/members\/G000552\/legislation/, () => json({ bills: [] })],
  [/^\/v1\/boundaries\/(\w+)\/([^?]+)/, (m) => json({ type: m[1], key: decodeURIComponent(m[2]), name: 'Texas State Senate District 14', state: 'TX', bbox: [-98, 30, -97, 31], geometry: square })],
  [/^\/v1\/state-legislators\?district=TX-U-14$/, () => json({ legislators: [{ id: 'ocd-person/1', name: 'Sarah Eckhardt', party: 'Democratic', phone: '512-463-0114' }] })],
];

let fetchMock;
beforeEach(() => {
  maps.length = 0;
  localStorage.clear();
  fetchMock = vi.fn(async (url) => {
    for (const [re, handler] of ROUTES) {
      const m = String(url).match(re);
      if (m) return handler(m);
    }
    return json({ error: { code: 'not_found' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderAt = (path) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/" element={<HomePage />} />
        <Route path="/district/:key" element={<HomePage />} />
      </Routes>
    </MemoryRouter>,
  );

const fetched = () => fetchMock.mock.calls.map(([url]) => String(url));

describe('HomePage deep links', () => {
  it('/district/TX-1 opens that district’s panel on the Explore map', async () => {
    renderAt('/district/TX-1');
    expect(await screen.findByText(/Gohmert/, {}, { timeout: 3000 })).toBeTruthy();
    expect(fetched().some((u) => /^\/v1\/members\/by-district\/TX-0?1$/.test(u))).toBe(true);
    await waitFor(() => expect(maps[0]?.sources.boundaries).toBeTruthy());
  });

  it('/district/TX-U-14 opens a state senate panel with its legislator', async () => {
    renderAt('/district/TX-U-14');
    expect(await screen.findByText('Sarah Eckhardt', {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByText('Texas State Senate District 14')).toBeTruthy();
  });

  it('without a location or the myDistrict flag shows Explore and never asks for /v1/my-district', async () => {
    renderAt('/');
    await waitFor(() => expect(maps.length).toBe(1));
    await waitFor(() => expect(maps[0].sources.boundaries).toBeTruthy());
    expect(fetched().some((u) => u.startsWith('/v1/my-district'))).toBe(false);
    // With the flag off, prod shows the legacy national map: no location prompt.
    expect(document.querySelector('.loc-prompt')).toBeNull();
  });
});

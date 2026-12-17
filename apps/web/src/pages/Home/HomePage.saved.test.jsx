import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { maps } from '../../test/fakeMaplibre';
import HomePage from './HomePage';

// Its own file: the config is loaded once per module, and these tests need the myDistrict flag on.
vi.mock('maplibre-gl', async () => (await import('../../test/fakeMaplibre')).fakeMaplibreModule);
vi.mock('maplibre-gl/dist/maplibre-gl-worker.mjs?url', () => ({ default: '/worker.mjs' }));

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const district = {
  location: {
    zip: '78701',
    state: 'TX',
    stateName: 'Texas',
    precision: 'zip',
    districts: { cd: { key: 'TX-37', code: '37', name: "Texas's 37th Congressional District" }, sldu: null, sldl: null, county: { key: 'TX-C-48453', name: 'Travis County' }, vtd: null },
  },
  federal: { house: { distKey: 'TX-37', member: null, rating: null, endorsement: null }, senate: [], senateEndorsements: [] },
  state: { upper: { legislator: null, legislators: [] }, lower: { legislator: null, legislators: [] }, endorsements: [] },
  local: { officials: [] },
  elections: [],
  notices: [],
};

let fetchMock;
beforeEach(() => {
  maps.length = 0;
  localStorage.clear();
  fetchMock = vi.fn(async (url) => {
    const u = String(url);
    if (u === '/v1/config') return json({ featureFlags: { myDistrict: true }, settings: { 'boundaries.version': 'v1' } });
    if (u === '/v1/endorsements') return json([]);
    if (u.startsWith('/v1/my-district')) return json(district);
    return json({ error: { code: 'not_found' } }, 404);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderHome = () =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<HomePage />} />
      </Routes>
    </MemoryRouter>,
  );

describe('HomePage with a saved location', () => {
  it('keeps the personal layout while the location loads: no hero, no Explore carousel', async () => {
    localStorage.setItem(
      'afi.location.v1',
      JSON.stringify({ zip: '78701', state: 'TX', keys: { cd: 'TX-37', county: 'TX-C-48453' }, names: { county: 'Travis County' }, precision: 'zip', version: 'v1' }),
    );
    renderHome();
    // First render, before the config or /v1/my-district answer.
    expect(screen.queryByText(/Where We/)).toBeNull();
    expect(screen.getByText('Travis County · TX-37')).toBeTruthy();
    expect(await screen.findByText('Your U.S. Representative', {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.queryByText(/Where We/)).toBeNull();
    expect(screen.queryByText('Endorsed Races')).toBeNull();
    expect(fetchMock.mock.calls.some(([u]) => String(u).startsWith('/v1/ratings'))).toBe(false);
  });

  it('without one shows the hero', async () => {
    renderHome();
    expect(await screen.findByText(/Where We/)).toBeTruthy();
  });
});

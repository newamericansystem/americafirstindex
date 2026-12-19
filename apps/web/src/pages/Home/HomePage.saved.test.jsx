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

  it('shows every House and State House district a split zip covers, with a note to add an address', async () => {
    const member = (id, name) => ({ bioguideId: id, name, party: 'Republican', imageUrl: null, phone: null, officialUrl: null });
    const legislator = (id, name) => ({ id, name, party: null, imageUrl: null, phone: null, websiteUrl: null, email: null, districtPhone: null });
    const body = (cd, sldl, rep, lower) => ({
      ...district,
      location: {
        ...district.location,
        districts: {
          ...district.location.districts,
          cd: cd && { key: cd, name: `District ${cd}` },
          sldl: sldl && { key: sldl, name: `State House ${sldl}` },
        },
      },
      federal: { ...district.federal, house: { distKey: cd, member: rep, rating: null, endorsement: null } },
      state: { ...district.state, lower: { legislator: null, legislators: lower ? [lower] : [] } },
    });
    fetchMock.mockImplementation(async (url) => {
      const u = String(url);
      if (u === '/v1/config') return json({ featureFlags: { myDistrict: true }, settings: { 'boundaries.version': 'v1' } });
      if (u === '/v1/endorsements') return json([]);
      if (u.startsWith('/v1/my-district?')) {
        const q = new URLSearchParams(u.split('?')[1]);
        if (q.get('cd') === 'TX-10') return json(body('TX-10', 'TX-L-49', member('M1', 'Rep Ten'), legislator('l49', 'Rep Forty-Nine')));
        if (q.get('cd') === 'TX-37') return json(body('TX-37', null, member('D1', 'Rep Thirty-Seven'), null));
        if (q.get('sldl') === 'TX-L-51') return json(body(null, 'TX-L-51', null, legislator('l51', 'Rep Fifty-One')));
      }
      return json({ error: { code: 'not_found' } }, 404);
    });
    localStorage.setItem(
      'afi.location.v1',
      JSON.stringify({
        zip: '78701',
        state: 'TX',
        keys: { cd: null, sldl: null, county: 'TX-C-48453' },
        names: { county: 'Travis County' },
        alternates: { cd: [{ key: 'TX-10' }, { key: 'TX-37' }], sldu: [], sldl: [{ key: 'TX-L-49' }, { key: 'TX-L-51' }] },
        precision: 'zip',
        version: 'v1',
      }),
    );
    renderHome();
    expect(await screen.findByText('Your U.S. Representatives', {}, { timeout: 3000 })).toBeTruthy();
    expect(screen.getByText('Rep Ten')).toBeTruthy();
    expect(screen.getByText('Rep Thirty-Seven')).toBeTruthy();
    expect(screen.getByText('Rep Forty-Nine')).toBeTruthy();
    expect(screen.getByText('Rep Fifty-One')).toBeTruthy();
    expect(screen.getByText(/all the districts that include ZIP code 78701/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'enter your street address' })).toBeTruthy();
  });
});

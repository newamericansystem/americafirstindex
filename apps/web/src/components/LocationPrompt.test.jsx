import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import LocationPrompt from './LocationPrompt';
import { initKioskMode } from '../lib/location';

const VERSION = 'abc123def456';

const boundary = (type, key, name, extra = {}) => ({ type, key, name, state: 'TX', vintage: '2026', bbox: [0, 0, 1, 1], ...extra });

function lookupResult(overrides = {}) {
  return {
    precision: 'zip',
    zip: '78701',
    state: 'TX',
    districts: {
      state: boundary('state', 'TX', 'Texas'),
      cd: boundary('cd', 'TX-37', "Texas's 37th Congressional District", {
        member: { bioguideId: 'D000399', name: 'Lloyd Doggett', party: 'Democratic', rating: 12 },
      }),
      sldu: null,
      sldl: null,
      county: boundary('county', '48453', 'Travis County'),
      vtd: null,
    },
    candidates: { cd: [], sldu: [], sldl: [] },
    needsAddress: false,
    warnings: [],
    version: VERSION,
    locationToken: 'tok.sig',
    ...overrides,
  };
}

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

let fetchMock;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState({}, '', '/');
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const saved = () => JSON.parse(localStorage.getItem('afi.location.v1') ?? 'null');

async function enterZip(user, zip = '78701') {
  await user.type(screen.getByLabelText(/your zip code/i), zip);
  await user.click(screen.getByRole('button', { name: /show my representatives/i }));
}

describe('LocationPrompt', () => {
  it('resolves from a zip alone and saves only zip-level data', async () => {
    fetchMock.mockResolvedValueOnce(json(lookupResult()));
    const onResolved = vi.fn();
    const user = userEvent.setup();
    render(<LocationPrompt version={VERSION} onResolved={onResolved} />);

    await enterZip(user);

    expect(fetchMock.mock.calls[0][0]).toBe('/v1/lookup/zip/78701');
    await screen.findByText(/Texas's 37th Congressional District/);
    expect(onResolved).toHaveBeenCalledWith(expect.objectContaining({ zip: '78701', precision: 'zip' }));
    expect(onResolved.mock.calls[0][0].keys.cd).toBe('TX-37');
    expect(saved()).toMatchObject({ zip: '78701', state: 'TX', precision: 'zip', version: VERSION, locationToken: 'tok.sig' });
    expect(saved().keys).toEqual({ cd: 'TX-37', sldu: null, sldl: null, county: '48453', vtd: null });
  });

  it('refines with a street address without storing it', async () => {
    fetchMock.mockResolvedValueOnce(json(lookupResult()));
    const user = userEvent.setup();
    render(<LocationPrompt version={VERSION} />);
    await enterZip(user);
    await user.click(await screen.findByRole('button', { name: /add your street address/i }));

    const zipField = screen.getByLabelText(/^zip$/i);
    expect(zipField).toHaveProperty('value', '78701');
    expect(screen.getByLabelText(/street address/i).getAttribute('autocomplete')).toBe('address-line1');

    fetchMock.mockResolvedValueOnce(
      json(
        lookupResult({
          precision: 'address',
          districts: {
            ...lookupResult().districts,
            sldu: boundary('sldu', 'TX-U-14', 'State Senate District 14'),
            sldl: boundary('sldl', 'TX-L-49', 'State House District 49'),
            vtd: boundary('vtd', 'TX-V-48453-101', 'Precinct 101'),
          },
        }),
      ),
    );
    await user.type(screen.getByLabelText(/street address/i), '1100 Congress Ave');
    await user.type(screen.getByLabelText(/^city$/i), 'Austin');
    await user.type(screen.getByLabelText(/^state$/i), 'tx');
    await user.click(screen.getByRole('button', { name: /find my districts/i }));

    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('/v1/lookup');
    expect(JSON.parse(init.body)).toEqual({ address: { line1: '1100 Congress Ave', city: 'Austin', state: 'TX', zip: '78701' } });
    await screen.findByText(/Precinct 101/);
    const stored = localStorage.getItem('afi.location.v1');
    expect(stored).not.toMatch(/Congress Ave|Austin/);
    expect(saved()).toMatchObject({ precision: 'address', keys: { vtd: 'TX-V-48453-101', sldu: 'TX-U-14' } });
  });

  it('can start from the full address so AutoFill fills every field at once', async () => {
    const user = userEvent.setup();
    render(<LocationPrompt version={VERSION} />);
    await user.click(screen.getByRole('button', { name: /enter my full address instead/i }));
    expect(screen.getByLabelText(/street address/i).getAttribute('autocomplete')).toBe('address-line1');
    expect(screen.queryByLabelText(/your zip code/i)).toBeNull();

    fetchMock.mockResolvedValueOnce(json(lookupResult({ precision: 'address' })));
    await user.type(screen.getByLabelText(/street address/i), '1100 Congress Ave');
    await user.type(screen.getByLabelText(/^state$/i), 'Texas');
    await user.type(screen.getByLabelText(/^zip$/i), '78701');
    await user.click(screen.getByRole('button', { name: /find my districts/i }));

    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/v1/lookup');
    expect(JSON.parse(init.body)).toEqual({ address: { line1: '1100 Congress Ave', state: 'TX', zip: '78701' } });
    await waitFor(() => expect(saved()?.precision).toBe('address'));
  });

  it('lets the visitor pick a House district when the zip is split', async () => {
    const split = lookupResult({
      zip: '78704',
      districts: { ...lookupResult().districts, cd: null },
      candidates: {
        cd: [
          { key: 'TX-37', name: "Texas's 37th Congressional District", share: 0.6 },
          { key: 'TX-35', name: "Texas's 35th Congressional District", share: 0.4 },
        ],
        sldu: [],
        sldl: [],
      },
      needsAddress: true,
    });
    fetchMock.mockResolvedValueOnce(json(split));
    const user = userEvent.setup();
    const onResolved = vi.fn();
    render(<LocationPrompt version={VERSION} onResolved={onResolved} />);
    await enterZip(user, '78704');

    await screen.findByText(/split between House districts/);
    fetchMock.mockResolvedValueOnce(json(lookupResult({ zip: '78704', precision: 'user_selected' })));
    await user.click(screen.getByRole('button', { name: 'Most of 78704 is in TX-37' }));

    const [url, init] = fetchMock.mock.calls[1];
    expect(url).toBe('/v1/lookup');
    expect(JSON.parse(init.body)).toEqual({ zip: '78704', selectedCdKey: 'TX-37' });
    await waitFor(() => expect(saved()?.precision).toBe('user_selected'));
    expect(onResolved).toHaveBeenLastCalledWith(expect.objectContaining({ keys: expect.objectContaining({ cd: 'TX-37' }) }));
  });

  it('without the picker keeps every district a split zip covers', async () => {
    const split = lookupResult({
      zip: '78704',
      districts: { ...lookupResult().districts, cd: null },
      candidates: {
        cd: [
          { key: 'TX-37', name: "Texas's 37th Congressional District", share: 0.6 },
          { key: 'TX-35', name: "Texas's 35th Congressional District", share: 0.4 },
        ],
        sldu: [],
        sldl: [{ key: 'TX-L-49', name: 'State House District 49', share: 0.9 }, { key: 'TX-L-51', name: 'State House District 51', share: 0.1 }],
      },
      needsAddress: true,
    });
    fetchMock.mockResolvedValueOnce(json(split));
    const user = userEvent.setup();
    const onResolved = vi.fn();
    render(<LocationPrompt version={VERSION} onResolved={onResolved} splitPicker={false} />);
    await enterZip(user, '78704');

    await waitFor(() => expect(onResolved).toHaveBeenCalled());
    expect(screen.queryByText(/split between House districts/)).toBeNull();
    expect(saved().alternates).toEqual({
      cd: [
        { key: 'TX-37', name: "Texas's 37th Congressional District", share: 0.6 },
        { key: 'TX-35', name: "Texas's 35th Congressional District", share: 0.4 },
      ],
      sldu: [],
      sldl: [
        { key: 'TX-L-49', name: 'State House District 49', share: 0.9 },
        { key: 'TX-L-51', name: 'State House District 51', share: 0.1 },
      ],
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('writes nothing to localStorage in kiosk mode and hides device location', async () => {
    initKioskMode('?kiosk=1');
    fetchMock.mockResolvedValueOnce(json(lookupResult()));
    const user = userEvent.setup();
    render(<LocationPrompt version={VERSION} />);
    expect(screen.queryByRole('button', { name: /use my current location/i })).toBeNull();

    await enterZip(user);
    await screen.findByText(/Texas's 37th Congressional District/);
    expect(localStorage.length).toBe(0);
  });

  it('hides device location when the URL has a src parameter', () => {
    const { unmount } = render(<LocationPrompt version={VERSION} />);
    expect(screen.getByRole('button', { name: /use my current location/i })).toBeTruthy();
    unmount();

    window.history.replaceState({}, '', '/?src=rally-qr');
    render(<LocationPrompt version={VERSION} />);
    expect(screen.queryByRole('button', { name: /use my current location/i })).toBeNull();
  });

  it('restores a saved location for the current version and re-resolves zip locations after a change', async () => {
    localStorage.setItem(
      'afi.location.v1',
      JSON.stringify({ zip: '78701', state: 'TX', keys: { cd: 'TX-37' }, names: { cd: 'Old' }, precision: 'zip', version: 'old', savedAt: '' }),
    );
    fetchMock.mockResolvedValueOnce(json(lookupResult()));
    const onResolved = vi.fn();
    render(<LocationPrompt version={VERSION} onResolved={onResolved} />);
    await waitFor(() => expect(onResolved).toHaveBeenCalled());
    expect(fetchMock.mock.calls[0][0]).toBe('/v1/lookup/zip/78701');
    expect(saved().version).toBe(VERSION);
  });

  it('asks address-level visitors to confirm after a boundaries update', async () => {
    localStorage.setItem(
      'afi.location.v1',
      JSON.stringify({ zip: '78701', state: 'TX', keys: { cd: 'TX-37' }, names: {}, precision: 'address', version: 'old', savedAt: '' }),
    );
    render(<LocationPrompt version={VERSION} />);
    await screen.findByText(/District maps were updated/);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(saved()).toBeNull();
  });

  describe('device location', () => {
    const stubGeo = (impl) => vi.stubGlobal('navigator', { ...navigator, geolocation: { getCurrentPosition: vi.fn(impl) } });
    const position = { coords: { longitude: -97.74, latitude: 30.27 } };

    it('falls back to a coarse position when the precise one times out', async () => {
      stubGeo((ok, fail, opts) => (opts.enableHighAccuracy ? fail({ code: 3 }) : ok(position)));
      fetchMock.mockResolvedValueOnce(json(lookupResult({ precision: 'point' })));
      const user = userEvent.setup();
      render(<LocationPrompt version={VERSION} />);
      await user.click(screen.getByRole('button', { name: /use my current location/i }));
      await screen.findByText(/is this where you live/i);
      expect(navigator.geolocation.getCurrentPosition).toHaveBeenCalledTimes(2);
      expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ point: { lon: -97.74, lat: 30.27 } });
    });

    it('says how to turn location back on when it was refused, without asking again', async () => {
      stubGeo((ok, fail) => fail({ code: 1 }));
      const user = userEvent.setup();
      render(<LocationPrompt version={VERSION} />);
      await user.click(screen.getByRole('button', { name: /use my current location/i }));
      expect(await screen.findByText(/location access is turned off/i)).toBeTruthy();
      expect(navigator.geolocation.getCurrentPosition).toHaveBeenCalledTimes(1);
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});

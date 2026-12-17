import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BrowserRouter, Route, Routes } from 'react-router-dom';
import { initKioskMode } from '../../lib/location';
import { captureAttribution } from '../../lib/attribution';
import { resetSessionForTests } from '../../lib/session';
import SiteHeader from '../../components/SiteHeader/SiteHeader';
import Join from './Join';
import AuthVerify from './AuthVerify';
import Account from './Account';
import Policy, { renderMarkdown } from './Policy';

const VERSION = 'v-2026';
const config = { featureFlags: { signup: true }, settings: { 'boundaries.version': VERSION } };

vi.mock('../../lib/config', () => ({
  useConfig: () => ({ ...config, loading: false, isEnabled: (f) => config.featureFlags[f] === true }),
}));

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const SAVED = {
  zip: '78701',
  state: 'TX',
  keys: { cd: 'TX-37', sldu: null, sldl: null, county: '48453', vtd: null },
  names: { cd: "Texas's 37th Congressional District", sldu: null, sldl: null, county: 'Travis County', vtd: null },
  precision: 'zip',
  version: VERSION,
  locationToken: 'tok.sig',
  savedAt: '2026-12-01T00:00:00.000Z',
};
const lookupResult = {
  precision: 'zip',
  zip: '78701',
  state: 'TX',
  districts: {
    state: { type: 'state', key: 'TX', name: 'Texas' },
    cd: { type: 'cd', key: 'TX-37', name: "Texas's 37th Congressional District" },
    sldu: null,
    sldl: null,
    county: { type: 'county', key: '48453', name: 'Travis County' },
    vtd: null,
  },
  candidates: { cd: [], sldu: [], sldl: [] },
  needsAddress: false,
  warnings: [],
  version: VERSION,
  locationToken: 'kiosk.tok',
};
const ME = {
  id: 'u1',
  email: 'pat@example.com',
  firstName: 'Pat',
  zip: '78701',
  state: 'TX',
  districts: { cd: { key: 'TX-37', name: "Texas's 37th Congressional District" }, sldu: null, sldl: null, county: { key: '48453', name: 'Travis County' }, vtd: null },
  locationPrecision: 'zip',
  needsReconfirm: false,
  prefs: { electionReminders: true, actionAlerts: false, newsletter: false },
};

let fetchMock;
beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  resetSessionForTests();
  config.featureFlags.signup = true;
  window.history.replaceState({}, '', '/');
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderAt(path, element, { strict = false } = {}) {
  window.history.replaceState({}, '', path);
  const tree = (
    <BrowserRouter>
      <Routes>
        <Route path="*" element={element} />
      </Routes>
    </BrowserRouter>
  );
  return render(strict ? <StrictMode>{tree}</StrictMode> : tree);
}

const bodyOf = (call) => JSON.parse(call[1].body);
const signupCall = () => fetchMock.mock.calls.find(([url]) => url === '/v1/auth/signup');

describe('Join', () => {
  it('needs only an email when a location is saved, sending its locationToken and the event source', async () => {
    localStorage.setItem('afi.location.v1', JSON.stringify(SAVED));
    captureAttribution('?src=county-fair&utm_medium=qr', 'https://news.example.com/story');
    fetchMock.mockImplementation(async (url) => (url === '/v1/me' ? json({}, 401) : json({ status: 'check_email' }, 202)));
    const user = userEvent.setup();
    renderAt('/join', <Join />);

    expect(screen.getByText('Travis County · TX-37')).toBeTruthy();
    const email = screen.getByLabelText(/^email$/i);
    expect(email.getAttribute('autocomplete')).toBe('email');
    expect(screen.getByLabelText(/first name/i).getAttribute('autocomplete')).toBe('given-name');
    await user.type(email, 'Pat@Example.com');
    await user.click(screen.getByLabelText(/I agree to the/i));
    await user.click(screen.getByRole('button', { name: 'Join' }));

    await screen.findByText(/sent you a link/i);
    const call = signupCall();
    expect(call[1].headers['x-afi-csrf']).toBe('1');
    expect(bodyOf(call)).toEqual({
      email: 'pat@example.com',
      zip: '78701',
      locationToken: 'tok.sig',
      prefs: { electionReminders: true, actionAlerts: false, newsletter: false },
      acceptTerms: true,
      source: { src: 'county-fair', utm_medium: 'qr', referrer_host: 'news.example.com' },
      website: '',
    });
  });

  it('validates on the client before sending', async () => {
    localStorage.setItem('afi.location.v1', JSON.stringify(SAVED));
    fetchMock.mockResolvedValue(json({}, 401));
    const user = userEvent.setup();
    renderAt('/join', <Join />);
    await user.type(screen.getByLabelText(/^email$/i), 'nope');
    await user.click(screen.getByRole('button', { name: 'Join' }));
    expect(await screen.findByText('Enter a valid email address')).toBeTruthy();
    expect(screen.getByText(/must agree/i)).toBeTruthy();
    expect(screen.getByLabelText(/^email$/i).getAttribute('aria-invalid')).toBe('true');
    expect(signupCall()).toBeUndefined();
  });

  it('sends the street address instead when the visitor adds one', async () => {
    localStorage.setItem('afi.location.v1', JSON.stringify(SAVED));
    fetchMock.mockImplementation(async (url) => (url === '/v1/me' ? json({}, 401) : json({ status: 'check_email' }, 202)));
    const user = userEvent.setup();
    renderAt('/join', <Join />);
    await user.click(screen.getByText(/Add your street address for precinct-level updates/));
    expect(screen.getByLabelText(/street address/i).getAttribute('autocomplete')).toBe('address-line1');
    await user.type(screen.getByLabelText(/street address/i), '1100 Congress Ave');
    await user.type(screen.getByLabelText(/^city$/i), 'Austin');
    await user.type(screen.getByLabelText(/^email$/i), 'pat@example.com');
    await user.click(screen.getByLabelText(/I agree to the/i));
    await user.click(screen.getByRole('button', { name: 'Join' }));
    await screen.findByText(/sent you a link/i);
    const body = bodyOf(signupCall());
    expect(body.address).toEqual({ line1: '1100 Congress Ave', city: 'Austin', zip: '78701' });
    expect(body.locationToken).toBeUndefined();
  });

  it('in kiosk mode, never writes localStorage and resets for the next person', async () => {
    initKioskMode('?kiosk=1');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fetchMock.mockImplementation(async (url) => {
      if (url === '/v1/me') return json({}, 401);
      if (url.startsWith('/v1/lookup/zip/')) return json(lookupResult);
      return json({ status: 'check_email' }, 202);
    });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderAt('/join', <Join />);

    await user.type(screen.getByLabelText(/your zip code/i), '78701');
    await user.click(screen.getByRole('button', { name: /show my representatives/i }));
    await screen.findByText(/Texas's 37th Congressional District/);
    await user.type(screen.getByLabelText(/^email$/i), 'first@example.com');
    await user.click(screen.getByLabelText(/I agree to the/i));
    await user.click(screen.getByRole('button', { name: 'Join' }));
    await screen.findByText(/resets for the next person/i);
    expect(bodyOf(signupCall())).toMatchObject({ locationToken: 'kiosk.tok', source: { kiosk: true } });
    expect(localStorage.length).toBe(0);

    await act(async () => {
      vi.advanceTimersByTime(5000);
    });
    expect(await screen.findByLabelText(/your zip code/i)).toBeTruthy();
    expect(screen.getByLabelText(/^email$/i).value).toBe('');
    expect(localStorage.length).toBe(0);
  });
});

describe('AuthVerify', () => {
  it('removes the token from the URL and confirms only on click', async () => {
    fetchMock.mockImplementation(async (url) => (url === '/v1/auth/verify' ? json({ user: ME }) : json({}, 401)));
    const user = userEvent.setup();
    renderAt('/auth/verify?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG', <AuthVerify />);
    expect(window.location.search).toBe('');
    expect(fetchMock.mock.calls.find(([u]) => u === '/v1/auth/verify')).toBeUndefined();

    await user.click(screen.getByRole('button', { name: /confirm and continue/i }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    const call = fetchMock.mock.calls.find(([u]) => u === '/v1/auth/verify');
    expect(bodyOf(call)).toEqual({ token: 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG' });
  });

  it('keeps the token under StrictMode (development double render)', async () => {
    fetchMock.mockImplementation(async (url) => (url === '/v1/auth/verify' ? json({ user: ME }) : json({}, 401)));
    const user = userEvent.setup();
    renderAt('/auth/verify?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG', <AuthVerify />, { strict: true });
    expect(window.location.search).toBe('');
    await user.click(screen.getByRole('button', { name: /confirm and continue/i }));
    await waitFor(() => expect(window.location.pathname).toBe('/'));
    const call = fetchMock.mock.calls.find(([u]) => u === '/v1/auth/verify');
    expect(bodyOf(call)).toEqual({ token: 'abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG' });
  });

  it('explains an expired link', async () => {
    fetchMock.mockImplementation(async (url) =>
      url === '/v1/auth/verify' ? json({ error: { code: 'invalid_or_expired_token', message: 'expired' } }, 400) : json({}, 401),
    );
    const user = userEvent.setup();
    renderAt('/auth/verify?token=abcdefghijklmnopqrstuvwxyz0123456789ABCDEFG', <AuthVerify />);
    await user.click(screen.getByRole('button', { name: /confirm and continue/i }));
    expect(await screen.findByText(/This link has expired/)).toBeTruthy();
  });
});

describe('Account', () => {
  it('shows the reconfirm banner and saves preference toggles', async () => {
    fetchMock.mockImplementation(async (url, init) => {
      if (url === '/v1/me' && !init?.method?.match(/PATCH/)) return json({ ...ME, needsReconfirm: true });
      return json({ ...ME, prefs: { ...ME.prefs, newsletter: true } });
    });
    const user = userEvent.setup();
    renderAt('/account', <Account />);
    expect(await screen.findByText(/District maps were updated/)).toBeTruthy();
    expect(screen.getByText(/Add your address for precinct-level updates/)).toBeTruthy();
    const newsletter = screen.getByLabelText(/newsletter/i);
    expect(newsletter.checked).toBe(false);
    await user.click(newsletter);
    await waitFor(() => expect(screen.getByLabelText(/newsletter/i).checked).toBe(true));
    const patch = fetchMock.mock.calls.find(([u, i]) => u === '/v1/me' && i?.method === 'PATCH');
    expect(bodyOf(patch)).toEqual({ prefs: { newsletter: true } });
  });

  it('only enables deletion after typing DELETE', async () => {
    fetchMock.mockResolvedValue(json(ME));
    const user = userEvent.setup();
    renderAt('/account', <Account />);
    const button = await screen.findByRole('button', { name: /delete my account/i });
    expect(button.disabled).toBe(true);
    await user.type(screen.getByLabelText(/type DELETE/i), 'DELETE');
    expect(button.disabled).toBe(false);
  });
});

describe('SiteHeader', () => {
  it('shows Join and Sign in when signed out, and nothing while the flag is off', async () => {
    fetchMock.mockResolvedValue(json({}, 401));
    renderAt('/', <SiteHeader />);
    expect(await screen.findByRole('link', { name: 'Join' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Sign in' })).toBeTruthy();
    cleanup();
    resetSessionForTests();
    config.featureFlags.signup = false;
    fetchMock.mockClear();
    renderAt('/', <SiteHeader />);
    expect(screen.queryByRole('link', { name: 'Join' })).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('shows the first name and Account when signed in', async () => {
    fetchMock.mockResolvedValue(json(ME));
    renderAt('/', <SiteHeader />);
    expect(await screen.findByRole('link', { name: 'Pat' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Account' })).toBeTruthy();
  });
});

describe('Policy', () => {
  it('renders sanitized markdown from site settings', async () => {
    expect(renderMarkdown('# Hi\n\n<img src=x onerror="alert(1)">')).not.toContain('onerror');
    config.settings['page.terms'] = '# Terms\n\nBe nice.';
    renderAt('/terms', <Policy name="terms" title="Terms of Service" />);
    expect(screen.getByRole('heading', { name: 'Terms' })).toBeTruthy();
    delete config.settings['page.terms'];
  });
});

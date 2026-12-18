import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import Unsubscribe from './Unsubscribe';

vi.mock('../../lib/config', () => ({
  useConfig: () => ({ featureFlags: { signup: true }, settings: {}, loading: false, isEnabled: () => true }),
}));

let fetchMock;
const json = (body, status = 200) => new Response(status === 204 ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  fetchMock = vi.fn();
  vi.stubGlobal('fetch', fetchMock);
  window.history.replaceState(null, '', '/unsubscribe?t=tok.sig');
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderPage = () => render(<MemoryRouter><Unsubscribe /></MemoryRouter>);

describe('Unsubscribe page', () => {
  it('shows preferences from the signed link and saves a toggle', async () => {
    let prefs = { email: 'p***@example.com', scope: 'election_reminders', electionReminders: true, actionAlerts: true, newsletter: true, unsubscribedAll: false };
    fetchMock.mockImplementation(async (url, opts) => {
      if (opts?.method === 'PUT') {
        prefs = { ...prefs, ...JSON.parse(opts.body) };
        return json(null, 204);
      }
      return json(prefs);
    });
    renderPage();
    expect(await screen.findByText('Choose which emails we send to p***@example.com.')).toBeTruthy();
    expect(screen.getByText(/the email you came from/)).toBeTruthy();
    await userEvent.click(screen.getByLabelText(/Election reminders/));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith('/v1/email/preferences?t=tok.sig', expect.objectContaining({ method: 'PUT', body: '{"electionReminders":false}' })));
    expect(await screen.findByText('Saved.')).toBeTruthy();
  });

  it('unsubscribes from all', async () => {
    let prefs = { email: 'p***@example.com', scope: 'newsletter', electionReminders: true, actionAlerts: true, newsletter: true, unsubscribedAll: false };
    fetchMock.mockImplementation(async (url, opts) => {
      if (opts?.method === 'PUT') {
        prefs = { ...prefs, electionReminders: false, actionAlerts: false, newsletter: false, unsubscribedAll: true };
        return json(null, 204);
      }
      return json(prefs);
    });
    renderPage();
    await userEvent.click(await screen.findByRole('button', { name: 'Unsubscribe from all' }));
    expect(await screen.findByText('You are unsubscribed from all emails.')).toBeTruthy();
    expect(screen.getByText(/unsubscribed from all emails except account notices/)).toBeTruthy();
  });

  it('explains an invalid link', async () => {
    fetchMock.mockResolvedValue(json({ error: { code: 'not_found', message: 'nope' } }, 404));
    renderPage();
    expect(await screen.findByText(/This link isn.t valid/)).toBeTruthy();
  });
});

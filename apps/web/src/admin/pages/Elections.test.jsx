import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { AdminContext } from '../hooks';
import { ToastProvider } from '../components/Toast';
import ElectionsList from './ElectionsList';
import ElectionEdit from './ElectionEdit';
import ElectionsImport from './ElectionsImport';
import EmailLog from './EmailLog';

const adminApi = vi.fn();
vi.mock('../adminApi', () => ({ adminApi: (...args) => adminApi(...args) }));

afterEach(() => {
  cleanup();
  adminApi.mockReset();
});

const renderAt = (path, routes, admin = { id: 'a', email: 'a@example.org', roles: ['Editor'] }) =>
  render(
    <AdminContext.Provider value={admin}>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            {routes}
            <Route path="*" element={<p>elsewhere</p>} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </AdminContext.Provider>,
  );

const election = {
  id: '22222222-2222-4222-8222-222222222222',
  state: 'TX',
  name: 'TEST Primary',
  kind: 'primary',
  electionDate: '2099-03-03',
  cycle: 2099,
  scope: 'statewide',
  boundaryKeys: null,
  description: null,
  infoUrl: null,
  sourceUrl: null,
  status: 'draft',
  updatedAt: '2026-12-01T00:00:00.000Z',
  updatedBy: null,
  deadlines: [{ id: 'd1', kind: 'registration', label: 'Voter registration deadline', date: '2099-02-02', timeNote: null, notes: null }],
};

describe('Elections admin', () => {
  it('lists elections, shows coverage gaps and switches to the calendar view', async () => {
    adminApi.mockImplementation(async (path) => {
      if (path.startsWith('/elections?')) return { items: [election], nextCursor: null };
      if (path === '/elections/coverage') return { from: '2026-12-18', to: '2027-06-16', covered: [], missing: ['TX', 'WY'] };
      throw new Error(`unexpected ${path}`);
    });
    renderAt('/admin/elections', [<Route key="l" path="/admin/elections" element={<ElectionsList />} />]);
    expect(await screen.findByText('TEST Primary')).toBeTruthy();
    expect(await screen.findByText('TX, WY')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Calendar' }));
    expect(await screen.findByText('February 2099')).toBeTruthy();
    expect(screen.getByText(/Voter registration deadline/)).toBeTruthy();
  });

  it('edits deadlines and only allows publishing with a source URL', async () => {
    let current = election;
    adminApi.mockImplementation(async (path, opts) => {
      if (path === `/elections/${election.id}` && !opts) return current;
      if (path === `/elections/${election.id}` && opts?.method === 'PATCH') {
        current = { ...current, ...opts.body, updatedAt: '2026-12-02T00:00:00.000Z', deadlines: opts.body.deadlines.map((d, i) => ({ ...d, id: `d${i}` })) };
        return current;
      }
      if (path === `/elections/${election.id}/publish`) return (current = { ...current, status: 'published' });
      throw new Error(`unexpected ${path}`);
    });
    renderAt(`/admin/elections/${election.id}`, [<Route key="e" path="/admin/elections/:id" element={<ElectionEdit />} />]);
    const publish = await screen.findByRole('button', { name: 'Publish' });
    expect(publish.disabled).toBe(true);

    await userEvent.click(screen.getByRole('button', { name: 'Add deadline' }));
    const dates = screen.getAllByLabelText('Deadline date');
    await userEvent.type(dates[1], '2099-02-17');
    await userEvent.type(screen.getByLabelText('Source URL (staff only)'), 'https://www.sos.state.tx.us/');
    expect(publish.disabled).toBe(false);
    await userEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(adminApi).toHaveBeenCalledWith(`/elections/${election.id}`, expect.objectContaining({ method: 'PATCH' })));
    const body = adminApi.mock.calls.find(([, o]) => o?.method === 'PATCH')[1].body;
    expect(body).toMatchObject({ updatedAt: election.updatedAt, sourceUrl: 'https://www.sos.state.tx.us/', boundaryKeys: null });
    expect(body.deadlines.map((d) => d.kind)).toEqual(['registration', 'registration_online']);

    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(screen.getAllByRole('button', { name: 'Publish' })).toHaveLength(2));
    await userEvent.click(screen.getAllByRole('button', { name: 'Publish' }).at(-1));
    await waitFor(() => expect(adminApi).toHaveBeenCalledWith(`/elections/${election.id}/publish`, { method: 'POST' }));
  });

  it('previews a CSV import and blocks creating drafts while there are errors', async () => {
    adminApi.mockResolvedValue({ elections: [{ state: 'TX', name: 'TEST Runoff', electionDate: '2099-05-26', deadlines: [] }], errors: [{ line: 3, message: 'kind: Invalid option' }] });
    renderAt('/admin/elections/import', [<Route key="i" path="/admin/elections/import" element={<ElectionsImport />} />]);
    await userEvent.type(screen.getByLabelText('Or paste it'), 'state,election_name');
    await userEvent.click(screen.getByRole('button', { name: 'Preview' }));
    expect(await screen.findByText('Line 3: kind: Invalid option')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Create 1 drafts/ }).disabled).toBe(true);
  });
});

describe('Email log', () => {
  it('shows stats and messages, and lets only Admins remove a suppression', async () => {
    adminApi.mockImplementation(async (path) => {
      if (path === '/email/stats') return { from: '2026-11-18', to: '2026-12-18', total: 2, byStatus: { sent: 1, bounced: 1 }, byCategory: {} };
      if (path.startsWith('/email/messages')) {
        return { items: [{ id: 'm1', toEmail: null, category: 'reminder', template: 'electionReminder', status: 'bounced', attempts: 1, error: 'Mailbox not found', createdAt: '2026-12-01T00:00:00Z' }], nextCursor: null };
      }
      if (path.startsWith('/email/suppressions?')) return { emailHash: 'a'.repeat(64), suppression: { reason: 'hard_bounce', createdAt: '2026-12-01T00:00:00Z' } };
      throw new Error(`unexpected ${path}`);
    });
    renderAt('/admin/email', [<Route key="m" path="/admin/email" element={<EmailLog />} />], { id: 'm', email: 'm@example.org', roles: ['Mailer'] });
    expect(await screen.findByText('Mailbox not found')).toBeTruthy();
    expect(screen.getByText('(removed)')).toBeTruthy();
    await userEvent.type(screen.getByLabelText('Email address'), 'pat@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Look up' }));
    expect(await screen.findByText('hard_bounce')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });
});

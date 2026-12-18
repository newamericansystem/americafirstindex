import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '../components/Toast';
import TrackedBillsList from './TrackedBillsList';
import TrackedBillEdit from './TrackedBillEdit';
import LdaMatches from './LdaMatches';

const adminApi = vi.fn();
vi.mock('../adminApi', () => ({ adminApi: (...args) => adminApi(...args) }));

afterEach(() => {
  cleanup();
  adminApi.mockReset();
});

const renderAt = (path, routes) =>
  render(
    <ToastProvider>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          {routes}
          <Route path="*" element={<p>elsewhere</p>} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );

const bill = { id: 'us-119-hr-2', jurisdiction: 'us', session: '119', identifier: 'H.R. 2', title: 'Secure the Border Act', latestAction: null, url: null };
const tracked = { id: '11111111-1111-4111-8111-111111111111', billId: bill.id, summary: '', position: null, issueTags: [], sortOrder: 0, status: 'draft', updatedAt: '2026-12-01T00:00:00.000Z', bill };

describe('Tracked bills admin', () => {
  it('searches for a bill and tracks it as a draft', async () => {
    adminApi.mockImplementation(async (path, opts) => {
      if (path.startsWith('/tracked-bills?')) return { items: [], nextCursor: null };
      if (path.startsWith('/bills/search')) return { items: [{ ...bill, trackedId: null }], fetched: true };
      if (path === '/tracked-bills' && opts?.method === 'POST') return tracked;
      throw new Error(`unexpected ${path}`);
    });
    renderAt('/admin/tracked-bills', [
      <Route key="l" path="/admin/tracked-bills" element={<TrackedBillsList />} />,
      <Route key="e" path="/admin/tracked-bills/:id" element={<p>editing</p>} />,
    ]);
    await userEvent.type(await screen.findByLabelText('Identifier or title'), 'HR 2');
    await userEvent.click(screen.getByRole('button', { name: 'Search' }));
    expect(adminApi).toHaveBeenCalledWith('/bills/search?q=HR+2&jurisdiction=us');
    await userEvent.click(await screen.findByRole('button', { name: 'Track' }));
    expect(adminApi).toHaveBeenCalledWith('/tracked-bills', { method: 'POST', body: { billId: 'us-119-hr-2' } });
    expect(await screen.findByText('editing')).toBeTruthy();
  });

  it('needs a summary before publishing, then saves and publishes', async () => {
    let current = tracked;
    adminApi.mockImplementation(async (path, opts) => {
      if (path === `/tracked-bills/${tracked.id}` && !opts) return current;
      if (path === `/tracked-bills/${tracked.id}` && opts.method === 'PATCH') {
        current = { ...current, ...opts.body, updatedAt: '2026-12-02T00:00:00.000Z' };
        return current;
      }
      if (path === `/tracked-bills/${tracked.id}/publish`) return (current = { ...current, status: 'published' });
      throw new Error(`unexpected ${path}`);
    });
    renderAt(`/admin/tracked-bills/${tracked.id}`, [<Route key="e" path="/admin/tracked-bills/:id" element={<TrackedBillEdit />} />]);
    const publish = await screen.findByRole('button', { name: 'Publish' });
    expect(publish.disabled).toBe(true);

    await userEvent.type(screen.getByLabelText('Plain-language summary (Markdown)'), 'Ends catch and release.');
    await userEvent.selectOptions(screen.getByLabelText('Position'), 'support');
    await userEvent.click(screen.getByLabelText('Immigration'));
    await userEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(adminApi).toHaveBeenCalledWith(`/tracked-bills/${tracked.id}/publish`, { method: 'POST' }));
    expect(adminApi).toHaveBeenCalledWith(`/tracked-bills/${tracked.id}`, {
      method: 'PATCH',
      body: { updatedAt: tracked.updatedAt, summary: 'Ends catch and release.', position: 'support', issueTags: ['immigration'] },
    });
  });
});

describe('Lobbying matches admin', () => {
  it('approves a suggestion and removes it from the queue', async () => {
    const item = {
      id: '22222222-2222-4222-8222-222222222222',
      date: '2026-03-01',
      amount: '1000.00',
      contributionType: 'feca',
      contributorName: 'SELF',
      registrantName: 'ACME STRATEGIES',
      payeeName: 'Roe for Wyoming',
      honoreeName: 'Robert Roe',
      matchStatus: 'suggested',
      matchMethod: 'honoree_exact',
      filingUrl: 'https://lda.gov/x',
      member: { bioguideId: 'R000001', name: 'Robert Roe', state: 'WY', chamber: 'senate' },
    };
    adminApi.mockImplementation(async (path) => (path.startsWith('/lda/matches?') ? { total: 1, items: [item], nextCursor: null } : { ...item, matchStatus: 'approved' }));
    renderAt('/admin/lobbying', [<Route key="m" path="/admin/lobbying" element={<LdaMatches />} />]);
    expect(await screen.findByText(/Robert Roe \(WY, Senate\)/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Approve' }));
    expect(adminApi).toHaveBeenCalledWith(`/lda/matches/${item.id}`, { method: 'POST', body: { action: 'approve', expectedStatus: 'suggested' } });
    expect(await screen.findByText('Nothing to review here.')).toBeTruthy();
  });
});

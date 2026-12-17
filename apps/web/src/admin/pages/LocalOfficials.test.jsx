import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { ToastProvider } from '../components/Toast';
import LocalOfficialsImport from './LocalOfficialsImport';
import LocalOfficialEdit from './LocalOfficialEdit';

const adminApi = vi.fn();
vi.mock('../adminApi', () => ({ adminApi: (...args) => adminApi(...args) }));
vi.mock('../../lib/api', () => ({
  api: vi.fn(async () => ({ boundaries: [{ type: 'county', key: '48453', code: '453', name: 'Travis County', state: 'TX' }] })),
}));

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

const CSV = 'state,county_fips,office_title,name\nTX,453,County Judge,Andy Brown\n';

describe('Local officials import', () => {
  it('previews the file, then creates drafts', async () => {
    const user = userEvent.setup();
    adminApi.mockImplementation(async (path, { form }) => {
      expect(path).toBe('/local-officials/import');
      return form.get('commit') === '1'
        ? { committed: true, rowCount: 1, ids: ['x'], warnings: [] }
        : { committed: false, rowCount: 1, warnings: [], rows: [{ line: 2, state: 'TX', countyKey: '48453', officeTitle: 'County Judge', officeCategory: null, name: 'Andy Brown' }] };
    });
    renderAt('/admin/local-officials/import', <Route path="/admin/local-officials/import" element={<LocalOfficialsImport />} />);

    await user.upload(screen.getByLabelText('CSV file'), new File([CSV], 'officials.csv', { type: 'text/csv' }));
    await user.click(screen.getByRole('button', { name: 'Check file' }));
    expect(await screen.findByText('Andy Brown')).toBeTruthy();
    expect(adminApi.mock.calls[0][1].form.get('commit')).toBe('0');

    await user.click(screen.getByRole('button', { name: 'Create 1 draft' }));
    expect(await screen.findByText('elsewhere')).toBeTruthy();
    expect(adminApi.mock.calls[1][1].form.get('commit')).toBe('1');
  });

  it('lists the problems when the file has errors', async () => {
    const user = userEvent.setup();
    adminApi.mockRejectedValue(
      Object.assign(new Error('The CSV has 1 error; nothing was imported'), {
        status: 422,
        code: 'invalid_csv',
        details: { errors: [{ line: 2, message: 'County 48999 is not a loaded county boundary' }], warnings: [] },
      }),
    );
    renderAt('/admin/local-officials/import', <Route path="/admin/local-officials/import" element={<LocalOfficialsImport />} />);
    await user.upload(screen.getByLabelText('CSV file'), new File([CSV], 'officials.csv', { type: 'text/csv' }));
    await user.click(screen.getByRole('button', { name: 'Check file' }));
    expect(await screen.findByText(/not a loaded county boundary/)).toBeTruthy();
    expect(screen.queryByRole('button', { name: /Create/ })).toBeNull();
  });
});

describe('Local official editor', () => {
  it('creates a draft with the county chosen from the state’s loaded counties', async () => {
    const user = userEvent.setup();
    adminApi.mockImplementation(async (path, { body }) => ({ id: '00000000-0000-4000-8000-000000000001', status: 'draft', updatedAt: '2026-12-17T00:00:00.000Z', ...body }));
    renderAt('/admin/local-officials/new?state=TX', [
      <Route key="new" path="/admin/local-officials/new" element={<LocalOfficialEdit />} />,
      <Route key="edit" path="/admin/local-officials/:id" element={<p>edit page</p>} />,
    ]);

    await waitFor(() => expect(screen.getByRole('option', { name: 'Travis County' })).toBeTruthy());
    await user.selectOptions(screen.getByLabelText('County'), '48453');
    await user.type(screen.getByLabelText('Office title'), 'County Judge');
    await user.type(screen.getByLabelText('Name'), 'Andy Brown');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));

    expect(await screen.findByText('edit page')).toBeTruthy();
    const [path, { method, body }] = adminApi.mock.calls[0];
    expect([path, method]).toEqual(['/local-officials', 'POST']);
    expect(body).toMatchObject({ state: 'TX', countyKey: '48453', officeTitle: 'County Judge', name: 'Andy Brown', party: null, sortOrder: 0 });
  });

  it('shows field errors without calling the API', async () => {
    const user = userEvent.setup();
    renderAt('/admin/local-officials/new', <Route path="/admin/local-officials/new" element={<LocalOfficialEdit />} />);
    await user.type(screen.getByLabelText('Name'), 'Someone');
    await user.click(screen.getByRole('button', { name: 'Save draft' }));
    expect(await screen.findByText('Office title is required')).toBeTruthy();
    expect(adminApi).not.toHaveBeenCalled();
  });
});

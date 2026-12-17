import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { adminApi } from '../adminApi';
import { formatDateTime, useAsync } from '../hooks';
import ConfirmDialog from '../components/ConfirmDialog';
import Table from '../components/Table';
import { useToast } from '../components/Toast';

const FILTERS = ['email', 'state', 'cdKey', 'status'];
const pct = (n, d) => (d ? `${Math.round((n / d) * 100)}%` : '—');

function Stat({ label, value }) {
  return (
    <div className="adm-stat">
      <span className="adm-stat-value">{value}</span>
      <span className="adm-stat-label">{label}</span>
    </div>
  );
}

function Breakdown({ title, rows, label }) {
  return (
    <section className="adm-card">
      <h2>{title}</h2>
      {rows.length === 0 ? (
        <p className="adm-muted">None yet.</p>
      ) : (
        <Table
          columns={[
            { key: 'label', label, render: (r) => label === 'Source' ? <code>{r.label}</code> : r.label },
            { key: 'n', label: 'Subscribers' },
          ]}
          rows={rows}
          rowKey={(r) => r.label}
          initialSort={{ key: 'n', dir: -1 }}
        />
      )}
    </section>
  );
}

export default function Subscribers() {
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [draft, setDraft] = useState(() => Object.fromEntries(FILTERS.map((f) => [f, params.get(f) ?? ''])));
  const [more, setMore] = useState({ items: [], nextCursor: undefined, loading: false });
  const [deleting, setDeleting] = useState(null);
  const [reresolve, setReresolve] = useState(false);
  const [busy, setBusy] = useState(false);

  const query = new URLSearchParams(Object.fromEntries(FILTERS.filter((f) => params.get(f)).map((f) => [f, params.get(f)])));
  const { data, error, loading, reload } = useAsync(() => {
    setMore({ items: [], nextCursor: undefined, loading: false });
    return adminApi(`/users?${query}`);
  }, [query.toString()]);

  const items = [...(data?.items ?? []), ...more.items];
  const nextCursor = more.nextCursor !== undefined ? more.nextCursor : data?.nextCursor;
  const c = data?.counts;

  async function loadMore() {
    setMore((m) => ({ ...m, loading: true }));
    const page = await adminApi(`/users?${query}${query.size ? '&' : ''}cursor=${nextCursor}`);
    setMore((m) => ({ items: [...m.items, ...page.items], nextCursor: page.nextCursor, loading: false }));
  }

  async function act(fn, message) {
    setBusy(true);
    try {
      await fn();
      toast(message);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
      setDeleting(null);
      setReresolve(false);
    }
  }

  const columns = [
    { key: 'email', label: 'Email' },
    { key: 'status', label: 'Status' },
    { key: 'location', label: 'Location', render: (u) => [u.zip, u.cdKey, u.vtdKey ? 'precinct' : null].filter(Boolean).join(' · '), sortValue: (u) => u.cdKey },
    { key: 'src', label: 'Source', render: (u) => u.signupSource?.src ?? '—', sortValue: (u) => u.signupSource?.src },
    { key: 'createdAt', label: 'Joined', render: (u) => formatDateTime(u.createdAt) },
    {
      key: 'actions',
      label: '',
      sortable: false,
      render: (u) => (
        <button type="button" className="adm-btn adm-btn-danger" onClick={(e) => { e.stopPropagation(); setDeleting(u); }}>
          Delete
        </button>
      ),
    },
  ];

  return (
    <>
      <header className="adm-page-head">
        <h1>Subscribers</h1>
        <button type="button" className="adm-btn" onClick={() => setReresolve(true)}>Re-resolve districts</button>
      </header>

      {c && (
        <>
          <section className="adm-stats">
            <Stat label="Subscribers" value={c.total} />
            <Stat label="Verified" value={c.active} />
            <Stat label="Pending confirmation" value={c.pending} />
            <Stat label="Precinct resolved" value={pct(c.withPrecinct, c.total)} />
          </section>
          <div className="adm-grid-3">
            <Breakdown title="By state" label="State" rows={c.byState.map((r) => ({ label: r.state, n: r.n }))} />
            <Breakdown title="By congressional district" label="District" rows={c.byCd.map((r) => ({ label: r.cdKey, n: r.n }))} />
            <Breakdown title="By sign-up source" label="Source" rows={c.bySrc.map((r) => ({ label: r.src, n: r.n }))} />
          </div>
        </>
      )}

      <form
        className="adm-filters"
        onSubmit={(e) => {
          e.preventDefault();
          setParams(Object.fromEntries(FILTERS.filter((f) => draft[f].trim()).map((f) => [f, draft[f].trim()])));
        }}
      >
        <label>
          Email
          <input value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} placeholder="contains…" />
        </label>
        <label>
          State
          <input value={draft.state} maxLength={2} size={3} onChange={(e) => setDraft({ ...draft, state: e.target.value.toUpperCase() })} />
        </label>
        <label>
          District
          <input value={draft.cdKey} placeholder="TX-21" size={6} onChange={(e) => setDraft({ ...draft, cdKey: e.target.value.toUpperCase() })} />
        </label>
        <label>
          Status
          <select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value })}>
            <option value="">Any</option>
            <option value="active">Verified</option>
            <option value="pending">Pending</option>
          </select>
        </label>
        <button type="submit" className="adm-btn">Search</button>
      </form>

      {error && <p className="adm-error">{error.message}</p>}
      {loading ? (
        <p className="adm-muted">Loading…</p>
      ) : (
        <>
          <Table columns={columns} rows={items} rowKey={(u) => u.id} empty="No subscribers match these filters." />
          {nextCursor && (
            <button type="button" className="adm-btn adm-more" onClick={loadMore} disabled={more.loading}>
              {more.loading ? 'Loading…' : 'Load more'}
            </button>
          )}
        </>
      )}

      {deleting && (
        <ConfirmDialog
          title="Delete this subscriber?"
          confirmLabel="Delete permanently"
          danger
          busy={busy}
          onCancel={() => setDeleting(null)}
          onConfirm={() => act(async () => { await adminApi(`/users/${deleting.id}`, { method: 'DELETE' }); reload(); }, 'Subscriber deleted')}
        >
          <p>
            <strong>{deleting.email}</strong> and everything stored with it will be deleted, and the address will not be emailed
            again unless it signs up anew. They get a confirmation email. This can&rsquo;t be undone.
          </p>
        </ConfirmDialog>
      )}
      {reresolve && (
        <ConfirmDialog
          title="Re-resolve every subscriber's districts?"
          confirmLabel="Start"
          busy={busy}
          onCancel={() => setReresolve(false)}
          onConfirm={() => act(() => adminApi('/maintenance/reresolve-users', { method: 'POST' }), 'Queued; the jobs app runs it in the background')}
        >
          <p>
            Run this after a boundary update. Zip-level subscribers are recomputed; anyone whose precise districts no longer
            exist is re-resolved by zip and asked to confirm their location.
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}

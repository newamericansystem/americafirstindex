import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { STATE_NAMES } from '@afi/shared';
import { adminApi } from '../adminApi';
import { formatDateTime, useAsync } from '../hooks';
import StatusBadge from '../components/StatusBadge';
import Table from '../components/Table';
import { useToast } from '../components/Toast';

export const POSITION_LABELS = { support: 'Support', oppose: 'Oppose', watching: 'Watching' };

const jurisdictionLabel = (j) => (j === 'us' ? 'Congress' : (STATE_NAMES[j.toUpperCase()] ?? j.toUpperCase()));

const columns = [
  { key: 'identifier', label: 'Bill', render: (t) => t.bill.identifier, sortValue: (t) => t.bill.identifier },
  { key: 'title', label: 'Title', render: (t) => t.bill.title, sortValue: (t) => t.bill.title },
  { key: 'jurisdiction', label: 'Where', render: (t) => `${jurisdictionLabel(t.bill.jurisdiction)} · ${t.bill.session}` },
  { key: 'position', label: 'Our position', render: (t) => POSITION_LABELS[t.position] ?? '—' },
  { key: 'sortOrder', label: 'Order' },
  { key: 'status', label: 'Status', render: (t) => <StatusBadge status={t.status} /> },
  { key: 'updatedAt', label: 'Updated', render: (t) => formatDateTime(t.updatedAt) },
];

/** Finds a bill (stored, or fetched from Congress.gov / Open States) and starts tracking it as a draft. */
function AddBill({ onAdded }) {
  const toast = useToast();
  const [jurisdiction, setJurisdiction] = useState('us');
  const [q, setQ] = useState('');
  const [session, setSession] = useState('');
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);

  async function search(e) {
    e.preventDefault();
    if (!q.trim()) return;
    setBusy(true);
    try {
      const params = new URLSearchParams({ q: q.trim(), jurisdiction, ...(session.trim() && { session: session.trim() }) });
      setResult(await adminApi(`/bills/search?${params}`));
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function track(bill) {
    setBusy(true);
    try {
      const created = await adminApi('/tracked-bills', { method: 'POST', body: { billId: bill.id } });
      toast('Draft created. Write the summary, then publish.');
      onAdded(created);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="adm-card">
      <h2>Track a bill</h2>
      <form className="adm-filters" onSubmit={search}>
        <label>
          Where
          <select value={jurisdiction} onChange={(e) => setJurisdiction(e.target.value)}>
            <option value="us">Congress</option>
            {Object.entries(STATE_NAMES).map(([abbr, name]) => (
              <option key={abbr} value={abbr.toLowerCase()}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          Identifier or title
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={jurisdiction === 'us' ? 'H.R. 1234' : 'HB 5'} />
        </label>
        <label>
          {jurisdiction === 'us' ? 'Congress' : 'Session'}
          <input value={session} onChange={(e) => setSession(e.target.value)} placeholder={jurisdiction === 'us' ? '119' : '89R'} size={6} />
        </label>
        <button type="submit" className="adm-btn" disabled={busy || !q.trim()}>Search</button>
      </form>
      <p className="adm-muted">
        Bills we don&rsquo;t have yet are fetched by identifier: for Congress, the current Congress unless you enter one; for a
        state, enter the Open States session (for example 89R).
      </p>
      {result && (
        result.items.length === 0 ? (
          <p className="adm-muted">No bill found.</p>
        ) : (
          <ul className="adm-results">
            {result.items.map((b) => (
              <li key={b.id}>
                <strong>{b.identifier}</strong> ({b.session}) {b.title}
                {b.trackedId ? (
                  <span className="adm-muted"> · already tracked</span>
                ) : (
                  <button type="button" className="adm-btn adm-btn-small" onClick={() => track(b)} disabled={busy}>Track</button>
                )}
              </li>
            ))}
          </ul>
        )
      )}
    </section>
  );
}

export default function TrackedBillsList() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const jurisdiction = params.get('jurisdiction') ?? '';
  const query = new URLSearchParams({ ...(status && { status }), ...(jurisdiction && { jurisdiction }), limit: '200' });
  const { data, error, loading } = useAsync(() => adminApi(`/tracked-bills?${query}`), [status, jurisdiction]);

  function setFilter(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }

  return (
    <>
      <header className="adm-page-head">
        <div>
          <h1>Tracked bills</h1>
          <p className="adm-muted">
            Bills shown under &ldquo;Tracked by us&rdquo; on the landing page once published, with a plain-language summary and our position.
          </p>
        </div>
      </header>

      <AddBill onAdded={(t) => navigate(`/admin/tracked-bills/${t.id}`)} />

      <div className="adm-filters">
        <label>
          Where
          <select value={jurisdiction} onChange={(e) => setFilter('jurisdiction', e.target.value)}>
            <option value="">All</option>
            <option value="us">Congress</option>
            {Object.entries(STATE_NAMES).map(([abbr, name]) => (
              <option key={abbr} value={abbr.toLowerCase()}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="">All</option>
            <option value="draft">Draft</option>
            <option value="published">Published</option>
            <option value="archived">Archived</option>
          </select>
        </label>
      </div>

      {error && <p className="adm-error">{error.message}</p>}
      {loading ? (
        <p className="adm-muted">Loading…</p>
      ) : (
        <Table
          columns={columns}
          rows={data?.items ?? []}
          rowKey={(t) => t.id}
          onRowClick={(t) => navigate(`/admin/tracked-bills/${t.id}`)}
          empty="No tracked bills match these filters."
        />
      )}
    </>
  );
}

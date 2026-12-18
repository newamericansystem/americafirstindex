import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { EMAIL_CATEGORIES, EMAIL_STATUSES } from '@afi/shared/schemas';
import { adminApi } from '../adminApi';
import { formatDateTime, hasRole, useAdmin, useAsync } from '../hooks';
import ConfirmDialog from '../components/ConfirmDialog';
import Table from '../components/Table';
import { useToast } from '../components/Toast';

const columns = [
  { key: 'createdAt', label: 'Created', render: (m) => formatDateTime(m.createdAt) },
  { key: 'toEmail', label: 'To', render: (m) => m.toEmail ?? <span className="adm-muted">(removed)</span> },
  { key: 'category', label: 'Category' },
  { key: 'template', label: 'Template' },
  { key: 'status', label: 'Status', render: (m) => <span className={`adm-badge adm-badge-${m.status}`}>{m.status}</span> },
  { key: 'attempts', label: 'Tries' },
  { key: 'error', label: 'Note', render: (m) => m.error ?? '' },
];

function Stats() {
  const { data } = useAsync(() => adminApi('/email/stats'), []);
  if (!data) return null;
  return (
    <section className="adm-card">
      <h2>Last 30 days</h2>
      <p className="adm-muted">{data.from} to {data.to} · {data.total} messages</p>
      <div className="adm-stats">
        {EMAIL_STATUSES.filter((s) => data.byStatus[s]).map((s) => (
          <div key={s} className="adm-stat">
            <span className="adm-stat-value">{data.byStatus[s]}</span>
            <span className="adm-stat-label">{s}</span>
          </div>
        ))}
      </div>
    </section>
  );
}

/** Look up an address's suppression (stored by hash only); Admins can lift one that isn't a spam complaint. */
function Suppressions() {
  const admin = useAdmin();
  const toast = useToast();
  const [email, setEmail] = useState('');
  const [result, setResult] = useState(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  async function lookup(e) {
    e.preventDefault();
    setBusy(true);
    try {
      setResult(await adminApi(`/email/suppressions?${new URLSearchParams({ email: email.trim() })}`));
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    try {
      await adminApi(`/email/suppressions/${result.emailHash}`, { method: 'DELETE' });
      setResult({ ...result, suppression: null });
      toast('Suppression removed.');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }

  return (
    <section className="adm-card">
      <h2>Suppressions</h2>
      <form className="adm-filters" onSubmit={lookup}>
        <label>Email address<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></label>
        <button type="submit" className="adm-btn" disabled={busy || !email.trim()}>Look up</button>
      </form>
      {result && (
        result.suppression ? (
          <p>
            Suppressed: <strong>{result.suppression.reason}</strong> since {formatDateTime(result.suppression.createdAt)}.{' '}
            {hasRole(admin, 'Admin') && result.suppression.reason !== 'complaint' && (
              <button type="button" className="adm-btn adm-btn-small adm-btn-danger" onClick={() => setConfirm(true)} disabled={busy}>Remove</button>
            )}
          </p>
        ) : (
          <p className="adm-muted">Not suppressed.</p>
        )
      )}
      {confirm && (
        <ConfirmDialog title="Remove this suppression?" confirmLabel="Remove" danger busy={busy} onConfirm={remove} onCancel={() => setConfirm(false)}>
          <p>We may email this address again. Only do this when the person asked, or the bounce was temporary.</p>
        </ConfirmDialog>
      )}
    </section>
  );
}

export default function EmailLog() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const category = params.get('category') ?? '';
  const email = params.get('email') ?? '';
  const [cursor, setCursor] = useState(null);
  const query = new URLSearchParams({ ...(status && { status }), ...(category && { category }), ...(email && { email }), ...(cursor && { cursor }), limit: '100' });
  const { data, error, loading } = useAsync(() => adminApi(`/email/messages?${query}`), [status, category, email, cursor]);

  function setFilter(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setCursor(null);
    setParams(next, { replace: true });
  }

  return (
    <>
      <header className="adm-page-head">
        <div>
          <h1>Email log</h1>
          <p className="adm-muted">Every email sent or skipped, newest first. Addresses are removed when an account is deleted.</p>
        </div>
      </header>
      <Stats />
      <div className="adm-filters">
        <label>
          Status
          <select value={status} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="">All</option>
            {EMAIL_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label>
          Category
          <select value={category} onChange={(e) => setFilter('category', e.target.value)}>
            <option value="">All</option>
            {EMAIL_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
        <label>
          Address
          <input type="email" defaultValue={email} onBlur={(e) => setFilter('email', e.target.value.trim())} onKeyDown={(e) => e.key === 'Enter' && setFilter('email', e.currentTarget.value.trim())} />
        </label>
      </div>
      {error && <p className="adm-error">{error.message}</p>}
      {loading && !data ? <p className="adm-muted">Loading…</p> : data && (
        <>
          <Table columns={columns} rows={data.items} rowKey={(m) => m.id} empty="No emails yet." />
          {data.nextCursor && <button type="button" className="adm-btn" onClick={() => setCursor(data.nextCursor)}>Older</button>}
        </>
      )}
      <Suppressions />
    </>
  );
}

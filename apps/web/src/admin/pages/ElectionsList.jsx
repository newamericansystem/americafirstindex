import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { DEADLINE_LABELS, ELECTION_KIND_LABELS, ELECTION_KINDS, STATE_NAMES } from '@afi/shared';
import { adminApi } from '../adminApi';
import { formatDateTime, useAsync } from '../hooks';
import StatusBadge from '../components/StatusBadge';
import Table from '../components/Table';
import { useToast } from '../components/Toast';

const columns = [
  { key: 'electionDate', label: 'Date' },
  { key: 'state', label: 'State', render: (e) => STATE_NAMES[e.state] ?? e.state },
  { key: 'name', label: 'Election' },
  { key: 'kind', label: 'Kind', render: (e) => ELECTION_KIND_LABELS[e.kind] ?? e.kind },
  { key: 'deadlines', label: 'Deadlines', render: (e) => e.deadlines.length, sortValue: (e) => e.deadlines.length },
  { key: 'status', label: 'Status', render: (e) => <StatusBadge status={e.status} /> },
  { key: 'updatedAt', label: 'Updated', render: (e) => formatDateTime(e.updatedAt) },
];

/** Every election day and deadline of the listed elections, grouped by month. */
function CalendarView({ elections, onOpen }) {
  const entries = elections
    .flatMap((e) => [
      ...e.deadlines.map((d) => ({ date: d.date, label: DEADLINE_LABELS[d.kind] ?? d.kind, election: e })),
      ...(e.deadlines.some((d) => d.kind === 'election_day') ? [] : [{ date: e.electionDate, label: 'Election Day', election: e }]),
    ])
    .sort((a, b) => a.date.localeCompare(b.date) || a.election.state.localeCompare(b.election.state));
  if (!entries.length) return <p className="adm-muted">Nothing here yet.</p>;
  const months = new Map();
  for (const entry of entries) {
    const month = new Date(`${entry.date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    months.set(month, [...(months.get(month) ?? []), entry]);
  }
  return (
    <div className="adm-calendar">
      {[...months].map(([month, list]) => (
        <section key={month} className="adm-card">
          <h2>{month}</h2>
          <ul className="adm-results">
            {list.map((entry, i) => (
              <li key={`${entry.election.id}-${entry.label}-${i}`}>
                <strong>{entry.date}</strong> {entry.election.state} · {entry.label}{' '}
                <button type="button" className="adm-link" onClick={() => onOpen(entry.election.id)}>{entry.election.name}</button>
                {entry.election.status !== 'published' && <> <StatusBadge status={entry.election.status} /></>}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

/** One draft per state, for an election every state holds on the same day (the federal general election). */
function BulkCreate({ onDone }) {
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ name: '', kind: 'general', electionDate: '', sourceUrl: '', states: 'all' });
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const states = form.states.trim().toLowerCase() === 'all' ? 'all' : form.states.split(/[\s,]+/).filter(Boolean).map((s) => s.toUpperCase());
      const res = await adminApi('/elections/bulk-create', {
        method: 'POST',
        body: { name: form.name, kind: form.kind, electionDate: form.electionDate, states, sourceUrl: form.sourceUrl || null },
      });
      toast(`Created ${res.created} drafts. Add each state's deadlines, then publish.`);
      setOpen(false);
      onDone();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  if (!open) return <button type="button" className="adm-btn" onClick={() => setOpen(true)}>Bulk create…</button>;
  return (
    <form className="adm-card adm-filters" onSubmit={submit}>
      <label>Name<input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="General Election" required /></label>
      <label>
        Kind
        <select value={form.kind} onChange={(e) => set('kind', e.target.value)}>
          {ELECTION_KINDS.map((k) => <option key={k} value={k}>{ELECTION_KIND_LABELS[k]}</option>)}
        </select>
      </label>
      <label>Election date<input type="date" value={form.electionDate} onChange={(e) => set('electionDate', e.target.value)} required /></label>
      <label>States (&ldquo;all&rdquo; or TX, WY, …)<input value={form.states} onChange={(e) => set('states', e.target.value)} required /></label>
      <label>Source URL<input type="url" value={form.sourceUrl} onChange={(e) => set('sourceUrl', e.target.value)} placeholder="Where you verified the date" /></label>
      <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>Create drafts</button>
      <button type="button" className="adm-btn" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
    </form>
  );
}

function Coverage() {
  const { data } = useAsync(() => adminApi('/elections/coverage'), []);
  if (!data) return null;
  return (
    <section className="adm-card">
      <h2>Coverage</h2>
      {data.missing.length === 0 ? (
        <p className="adm-muted">Every state has a published election between {data.from} and {data.to}.</p>
      ) : (
        <p>
          <strong>{data.missing.length}</strong> states have no published election between {data.from} and {data.to}:{' '}
          <span className="adm-muted">{data.missing.join(', ')}</span>
        </p>
      )}
    </section>
  );
}

export default function ElectionsList() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const state = params.get('state') ?? '';
  const cycle = params.get('cycle') ?? '';
  const status = params.get('status') ?? '';
  const view = params.get('view') ?? 'list';
  const query = new URLSearchParams({ ...(state && { state }), ...(cycle && { cycle }), ...(status && { status }), limit: '500' });
  const { data, error, loading, reload } = useAsync(() => adminApi(`/elections?${query}`), [state, cycle, status]);

  function setFilter(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }
  const open = (id) => navigate(`/admin/elections/${id}`);

  return (
    <>
      <header className="adm-page-head">
        <div>
          <h1>Elections</h1>
          <p className="adm-muted">
            Election dates and deadlines per state. Published elections appear on the landing page and drive reminder emails.
            Enter only dates you verified on an official source.
          </p>
        </div>
        <div className="adm-actions">
          <BulkCreate onDone={reload} />
          <Link to="/admin/elections/import" className="adm-btn">Import CSV</Link>
          <Link to="/admin/elections/new" className="adm-btn adm-btn-primary">New election</Link>
        </div>
      </header>

      <Coverage />

      <div className="adm-filters">
        <label>
          State
          <select value={state} onChange={(e) => setFilter('state', e.target.value)}>
            <option value="">All</option>
            {Object.entries(STATE_NAMES).map(([abbr, name]) => <option key={abbr} value={abbr}>{name}</option>)}
          </select>
        </label>
        <label>
          Cycle
          <input value={cycle} onChange={(e) => setFilter('cycle', e.target.value.replace(/\D/g, '').slice(0, 4))} placeholder="2026" size={6} />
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
        <div className="adm-toggle" role="group" aria-label="View">
          <button type="button" className={`adm-btn adm-btn-small${view === 'list' ? ' adm-btn-primary' : ''}`} onClick={() => setFilter('view', '')}>List</button>
          <button type="button" className={`adm-btn adm-btn-small${view === 'calendar' ? ' adm-btn-primary' : ''}`} onClick={() => setFilter('view', 'calendar')}>Calendar</button>
        </div>
      </div>

      {error && <p className="adm-error">{error.message}</p>}
      {loading && !data ? (
        <p className="adm-muted">Loading…</p>
      ) : data && view === 'calendar' ? (
        <CalendarView elections={data.items} onOpen={open} />
      ) : data ? (
        <Table columns={columns} rows={data.items} rowKey={(e) => e.id} onRowClick={(e) => open(e.id)} empty="No elections yet." />
      ) : null}
    </>
  );
}

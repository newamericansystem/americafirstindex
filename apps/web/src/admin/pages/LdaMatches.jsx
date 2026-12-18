import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { adminApi } from '../adminApi';
import { useAsync } from '../hooks';
import { useToast } from '../components/Toast';

const STATUS_LABELS = { suggested: 'Suggested', unmatched: 'Unmatched', approved: 'Approved', rejected: 'Rejected' };
const TYPE_LABELS = { feca: 'FECA', he: 'Honorary', me: 'Meeting', ple: 'Presidential library', pic: 'Inaugural committee' };
const METHOD_LABELS = { committee_exact: 'payee is their committee', honoree_exact: 'honoree name', staff: 'staff' };

const money = (v) => Number(v).toLocaleString('en-US', { style: 'currency', currency: 'USD' });

function Row({ item, onDone }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [assignTo, setAssignTo] = useState('');

  async function act(action, extra = {}) {
    setBusy(true);
    try {
      await adminApi(`/lda/matches/${item.id}`, { method: 'POST', body: { action, expectedStatus: item.matchStatus, ...extra } });
      toast(action === 'reset' ? 'Back in the unmatched queue.' : `${action[0].toUpperCase()}${action.slice(1)}d.`);
      onDone(item.id);
    } catch (err) {
      toast(err.message, 'error');
      setBusy(false);
    }
  }

  return (
    <tr>
      <td>{item.date ?? '—'}</td>
      <td>
        <a href={item.filingUrl} target="_blank" rel="noopener noreferrer">{money(item.amount)}</a>
        <div className="adm-muted">{TYPE_LABELS[item.contributionType] ?? item.contributionType ?? ''}</div>
      </td>
      <td>
        {item.registrantName ?? '—'}
        <div className="adm-muted">from {item.contributorName}</div>
      </td>
      <td>{item.payeeName ?? '—'}</td>
      <td>{item.honoreeName ?? '—'}</td>
      <td>
        {item.member ? (
          <>
            {item.member.name} ({item.member.state}, {item.member.chamber === 'senate' ? 'Senate' : 'House'})
            <div className="adm-muted">{item.member.bioguideId} · {METHOD_LABELS[item.matchMethod] ?? item.matchMethod ?? ''}</div>
          </>
        ) : (
          '—'
        )}
      </td>
      <td>
        <div className="adm-actions adm-actions-tight">
          {item.matchStatus === 'suggested' && (
            <button type="button" className="adm-btn adm-btn-small adm-btn-primary" disabled={busy} onClick={() => act('approve')}>Approve</button>
          )}
          {item.matchStatus !== 'rejected' && (
            <button type="button" className="adm-btn adm-btn-small" disabled={busy} onClick={() => act('reject')}>Reject</button>
          )}
          {item.matchStatus !== 'unmatched' && (
            <button type="button" className="adm-btn adm-btn-small" disabled={busy} onClick={() => act('reset')}>Reset</button>
          )}
        </div>
        <form
          className="adm-inline-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (assignTo.trim()) act('assign', { bioguideId: assignTo.trim() });
          }}
        >
          <label className="adm-sr-only" htmlFor={`assign-${item.id}`}>Assign to member (bioguide ID)</label>
          <input id={`assign-${item.id}`} value={assignTo} onChange={(e) => setAssignTo(e.target.value)} placeholder="Bioguide ID" size={9} />
          <button type="submit" className="adm-btn adm-btn-small" disabled={busy || !assignTo.trim()}>Assign</button>
        </form>
      </td>
    </tr>
  );
}

/**
 * Review queue for LD-203 contributions: approve or reject honoree-name suggestions, assign unmatched items by hand.
 * Only approved matches appear on the landing page.
 */
export default function LdaMatches() {
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? 'suggested';
  const q = params.get('q') ?? '';
  const [search, setSearch] = useState(q);
  const [done, setDone] = useState(new Set());
  const query = new URLSearchParams({ status, ...(q && { q }), limit: '100' });
  const { data, error, loading } = useAsync(() => {
    setDone(new Set());
    return adminApi(`/lda/matches?${query}`);
  }, [status, q]);

  function setFilter(changes) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  }

  const items = (data?.items ?? []).filter((i) => !done.has(i.id));
  return (
    <>
      <header className="adm-page-head">
        <div>
          <h1>Lobbying matches</h1>
          <p className="adm-muted">
            LD-203 contributions from lobbyists and lobbying organizations. Payees that are exactly a member&rsquo;s FEC
            committee are approved automatically; honoree-name matches need review. Only approved matches are shown publicly.
          </p>
        </div>
      </header>

      <form className="adm-filters" onSubmit={(e) => { e.preventDefault(); setFilter({ q: search.trim() }); }}>
        <label>
          Status
          <select value={status} onChange={(e) => setFilter({ status: e.target.value })}>
            {Object.entries(STATUS_LABELS).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <label>
          Search names
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Payee, honoree, registrant" />
        </label>
        <button type="submit" className="adm-btn">Search</button>
      </form>

      {error && <p className="adm-error">{error.message}</p>}
      {loading ? (
        <p className="adm-muted">Loading…</p>
      ) : items.length === 0 ? (
        <p className="adm-muted">Nothing to review here.</p>
      ) : (
        <>
          <p className="adm-muted">{data.total} {STATUS_LABELS[status].toLowerCase()}{data.total > items.length ? `; showing the newest ${items.length}` : ''}.</p>
          <div className="adm-table-wrap">
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Amount</th>
                  <th>Registrant</th>
                  <th>Payee</th>
                  <th>Honoree</th>
                  <th>Member</th>
                  <th>Review</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <Row key={item.id} item={item} onDone={(id) => setDone((d) => new Set(d).add(id))} />
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </>
  );
}

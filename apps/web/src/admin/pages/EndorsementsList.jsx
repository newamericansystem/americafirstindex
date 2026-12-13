import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { adminApi } from '../adminApi';
import { formatDateTime, useAsync } from '../hooks';
import StatusBadge from '../components/StatusBadge';
import Table from '../components/Table';

const OFFICE_LABELS = {
  us_house: 'U.S. House',
  us_senate: 'U.S. Senate',
  governor: 'Governor',
  state_senate: 'State Senate',
  state_house: 'State House',
  statewide: 'Statewide',
  local: 'Local',
};

export function seatLabel(e) {
  if (e.officeLevel === 'us_house') return e.distKey ?? e.state;
  return `${e.state} ${OFFICE_LABELS[e.officeLevel]}${e.district ? ` ${e.district}` : ''}`;
}

const columns = [
  {
    key: 'photo',
    label: '',
    sortable: false,
    className: 'adm-col-thumb',
    render: (e) => (e.imageUrl ? <img className="adm-thumb" src={e.imageUrl} alt="" /> : <span className="adm-thumb adm-thumb-empty" />),
  },
  { key: 'candidateName', label: 'Name' },
  { key: 'seat', label: 'Seat', render: seatLabel, sortValue: seatLabel },
  { key: 'electionCycle', label: 'Cycle' },
  { key: 'raceStatus', label: 'Race', render: (e) => e.raceStatus.replace('_', ' ') },
  { key: 'status', label: 'Status', render: (e) => <StatusBadge status={e.status} /> },
  { key: 'updatedAt', label: 'Updated', render: (e) => formatDateTime(e.updatedAt) },
];

export default function EndorsementsList() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const status = params.get('status') ?? '';
  const cycle = params.get('cycle') ?? '';
  const [more, setMore] = useState({ items: [], nextCursor: undefined, loading: false });

  const query = new URLSearchParams({ ...(status && { status }), ...(cycle && { cycle }), limit: '100' });
  const { data, error, loading } = useAsync(() => {
    setMore({ items: [], nextCursor: undefined, loading: false });
    return adminApi(`/endorsements?${query}`);
  }, [status, cycle]);

  const items = [...(data?.items ?? []), ...more.items];
  const nextCursor = more.nextCursor !== undefined ? more.nextCursor : data?.nextCursor;

  async function loadMore() {
    setMore((m) => ({ ...m, loading: true }));
    const page = await adminApi(`/endorsements?${query}&cursor=${nextCursor}`);
    setMore((m) => ({ items: [...m.items, ...page.items], nextCursor: page.nextCursor, loading: false }));
  }

  function setFilter(key, value) {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  }

  return (
    <>
      <header className="adm-page-head">
        <h1>Endorsements</h1>
        <Link className="adm-btn adm-btn-primary" to="/admin/endorsements/new">New endorsement</Link>
      </header>

      <div className="adm-filters">
        <label>
          Status
          <select value={status} onChange={(e) => setFilter('status', e.target.value)}>
            <option value="">All</option>
            <option value="draft">Draft</option>
            <option value="published">Published</option>
            <option value="archived">Archived</option>
          </select>
        </label>
        <label>
          Cycle
          <input
            type="number"
            min="2000"
            max="2100"
            placeholder="Any"
            defaultValue={cycle}
            onBlur={(e) => setFilter('cycle', e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && setFilter('cycle', e.currentTarget.value)}
          />
        </label>
      </div>

      {error && <p className="adm-error">{error.message}</p>}
      {loading ? (
        <p className="adm-muted">Loading…</p>
      ) : (
        <>
          <Table
            columns={columns}
            rows={items}
            rowKey={(e) => e.id}
            onRowClick={(e) => navigate(`/admin/endorsements/${e.id}`)}
            empty="No endorsements match these filters."
          />
          {nextCursor && (
            <button type="button" className="adm-btn adm-more" onClick={loadMore} disabled={more.loading}>
              {more.loading ? 'Loading…' : 'Load more'}
            </button>
          )}
        </>
      )}
    </>
  );
}

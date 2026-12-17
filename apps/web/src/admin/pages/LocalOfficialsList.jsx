import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { STATE_NAMES } from '@afi/shared';
import { api } from '../../lib/api';
import { adminApi } from '../adminApi';
import { formatDateTime, useAsync } from '../hooks';
import StatusBadge from '../components/StatusBadge';
import Table from '../components/Table';

export const CATEGORY_LABELS = {
  county: 'County',
  city: 'City',
  school_board: 'School board',
  judicial: 'Judicial',
  statewide: 'Statewide',
};

/** The loaded counties of a state, `[{ key, name }]`, or null while loading (empty without a state). */
export function useCounties(state) {
  const [counties, setCounties] = useState(state ? null : []);
  useEffect(() => {
    if (!state) {
      setCounties([]);
      return;
    }
    let active = true;
    setCounties(null);
    api(`/v1/boundaries?type=county&state=${encodeURIComponent(state)}`).then(
      (r) => active && setCounties(r.boundaries.map((b) => ({ key: b.key, name: b.name }))),
      () => active && setCounties([]),
    );
    return () => {
      active = false;
    };
  }, [state]);
  return counties;
}

const columns = (countyName) => [
  { key: 'name', label: 'Name' },
  { key: 'officeTitle', label: 'Office' },
  {
    key: 'where',
    label: 'Where',
    render: (o) => `${o.state}${o.countyKey ? ` · ${countyName(o.countyKey)}` : ' · statewide'}`,
    sortValue: (o) => `${o.state} ${o.countyKey ?? ''}`,
  },
  { key: 'officeCategory', label: 'Category', render: (o) => CATEGORY_LABELS[o.officeCategory] ?? '—' },
  { key: 'sortOrder', label: 'Order' },
  { key: 'status', label: 'Status', render: (o) => <StatusBadge status={o.status} /> },
  { key: 'updatedAt', label: 'Updated', render: (o) => formatDateTime(o.updatedAt) },
];

export default function LocalOfficialsList() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const state = params.get('state') ?? '';
  const countyKey = params.get('county') ?? '';
  const status = params.get('status') ?? '';
  const counties = useCounties(state);
  const [more, setMore] = useState({ items: [], nextCursor: undefined, loading: false });

  const query = new URLSearchParams({
    ...(state && { state }),
    ...(countyKey === 'statewide' ? { statewide: '1' } : countyKey ? { countyKey } : {}),
    ...(status && { status }),
    limit: '100',
  });
  const { data, error, loading } = useAsync(() => {
    setMore({ items: [], nextCursor: undefined, loading: false });
    return adminApi(`/local-officials?${query}`);
  }, [state, countyKey, status]);

  const items = [...(data?.items ?? []), ...more.items];
  const nextCursor = more.nextCursor !== undefined ? more.nextCursor : data?.nextCursor;
  const countyName = (key) => counties?.find((c) => c.key === key)?.name ?? key;

  async function loadMore() {
    setMore((m) => ({ ...m, loading: true }));
    const page = await adminApi(`/local-officials?${query}&cursor=${nextCursor}`);
    setMore((m) => ({ items: [...m.items, ...page.items], nextCursor: page.nextCursor, loading: false }));
  }

  function setFilter(changes) {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  }

  return (
    <>
      <header className="adm-page-head">
        <div>
          <h1>Local officials</h1>
          <p className="adm-muted">County, city and statewide officials shown on the landing page once published.</p>
        </div>
        <div className="adm-actions">
          <Link className="adm-btn" to="/admin/local-officials/import">Import CSV</Link>
          <Link
            className="adm-btn adm-btn-primary"
            to={`/admin/local-officials/new${state ? `?state=${state}${countyKey && countyKey !== 'statewide' ? `&county=${countyKey}` : ''}` : ''}`}
          >
            New official
          </Link>
        </div>
      </header>

      <div className="adm-filters">
        <label>
          State
          <select value={state} onChange={(e) => setFilter({ state: e.target.value, county: '' })}>
            <option value="">All</option>
            {Object.entries(STATE_NAMES).map(([abbr, name]) => (
              <option key={abbr} value={abbr}>{name}</option>
            ))}
          </select>
        </label>
        <label>
          County
          <select value={countyKey} onChange={(e) => setFilter({ county: e.target.value })} disabled={!state || !counties}>
            <option value="">{state ? (counties ? 'All' : 'Loading…') : 'Choose a state'}</option>
            <option value="statewide">Statewide only</option>
            {(counties ?? []).map((c) => (
              <option key={c.key} value={c.key}>{c.name}</option>
            ))}
          </select>
        </label>
        <label>
          Status
          <select value={status} onChange={(e) => setFilter({ status: e.target.value })}>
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
        <>
          <Table
            columns={columns(countyName)}
            rows={items}
            rowKey={(o) => o.id}
            onRowClick={(o) => navigate(`/admin/local-officials/${o.id}`)}
            empty="No local officials match these filters."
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

import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { adminApi } from '../adminApi';
import { formatDateTime, useAsync } from '../hooks';
import StatusBadge from '../components/StatusBadge';
import Table from '../components/Table';

const columns = [
  { key: 'label', label: 'Period' },
  { key: 'status', label: 'Status', render: (p) => <StatusBadge status={p.status} /> },
  { key: 'rowCount', label: 'Rows' },
  { key: 'createdAt', label: 'Imported', render: (p) => formatDateTime(p.createdAt) },
  { key: 'createdBy', label: 'By' },
  { key: 'publishedAt', label: 'Published', render: (p) => formatDateTime(p.publishedAt) },
];

export default function RatingsList() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const chamber = params.get('chamber') === 'senate' ? 'senate' : 'house';
  const { data, error, loading } = useAsync(() => adminApi(`/ratings/periods?chamber=${chamber}`), [chamber]);
  const current = data?.items.filter((p) => p.status === 'published').sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))[0];

  return (
    <>
      <header className="adm-page-head">
        <div>
          <h1>{chamber === 'senate' ? 'Senate ratings' : 'House ratings'}</h1>
          <p className="adm-muted">
            {chamber === 'senate' ? 'The landing page' : 'The map'} uses the most recently published period
            {current ? <>: <strong>{current.label}</strong></> : ''}. Earlier periods stay as history.
          </p>
        </div>
        <Link className="adm-btn adm-btn-primary" to={`/admin/ratings/import?chamber=${chamber}`}>Import CSV</Link>
      </header>
      <div className="adm-filters">
        <label>
          Chamber
          <select value={chamber} onChange={(e) => setParams(e.target.value === 'senate' ? { chamber: 'senate' } : {}, { replace: true })}>
            <option value="house">U.S. House</option>
            <option value="senate">U.S. Senate</option>
          </select>
        </label>
      </div>
      {error && <p className="adm-error">{error.message}</p>}
      {loading ? (
        <p className="adm-muted">Loading…</p>
      ) : (
        data && (
          <Table
            columns={columns}
            rows={data.items}
            rowKey={(p) => p.id}
            onRowClick={(p) => navigate(`/admin/ratings/${p.id}`)}
            empty="No rating periods yet. Import a CSV to create one."
          />
        )
      )}
    </>
  );
}

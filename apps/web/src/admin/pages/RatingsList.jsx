import { Link, useNavigate } from 'react-router-dom';
import { adminApi } from '../adminApi';
import { formatDateTime, useAsync } from '../hooks';
import StatusBadge from '../components/StatusBadge';
import Table from '../components/Table';

const columns = [
  { key: 'label', label: 'Period' },
  { key: 'status', label: 'Status', render: (p) => <StatusBadge status={p.status} /> },
  { key: 'rowCount', label: 'Districts' },
  { key: 'createdAt', label: 'Imported', render: (p) => formatDateTime(p.createdAt) },
  { key: 'createdBy', label: 'By' },
  { key: 'publishedAt', label: 'Published', render: (p) => formatDateTime(p.publishedAt) },
];

export default function RatingsList() {
  const navigate = useNavigate();
  const { data, error, loading } = useAsync(() => adminApi('/ratings/periods'), []);
  const current = data?.items.filter((p) => p.status === 'published').sort((a, b) => b.publishedAt.localeCompare(a.publishedAt))[0];

  return (
    <>
      <header className="adm-page-head">
        <div>
          <h1>House ratings</h1>
          <p className="adm-muted">
            The map uses the most recently published period{current ? <>: <strong>{current.label}</strong></> : ''}. Earlier
            periods stay as history.
          </p>
        </div>
        <Link className="adm-btn adm-btn-primary" to="/admin/ratings/import">Import CSV</Link>
      </header>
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

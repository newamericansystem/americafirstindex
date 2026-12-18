import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { adminApi, download } from '../adminApi';
import { formatDateTime, useAsync } from '../hooks';
import ConfirmDialog from '../components/ConfirmDialog';
import DiffTable from '../components/DiffTable';
import StatusBadge from '../components/StatusBadge';
import Table from '../components/Table';
import { useToast } from '../components/Toast';

const score = (v) => (v == null ? '—' : v);
const decimal = (v) => (v == null ? '—' : v.toFixed(4));
const distOrder = (r) => {
  const [state, n = ''] = r.distKey.split('-');
  return `${state}-${n.padStart(2, '0')}`;
};

const seatColumn = (chamber) =>
  chamber === 'senate'
    ? { key: 'distKey', label: 'Senator', render: (r) => `${r.distKey.slice(0, 2)} · ${r.memberName ?? r.distKey}`, sortValue: (r) => r.distKey }
    : { key: 'distKey', label: 'District', sortValue: distOrder };

const scoreColumns = [
  { key: 'role', label: 'Role' },
  { key: 'immigration', label: 'Immigration', render: (r) => score(r.immigration) },
  { key: 'economy', label: 'Economy', render: (r) => score(r.economy) },
  { key: 'social', label: 'Social', render: (r) => score(r.social) },
  { key: 'foreign', label: 'Foreign', render: (r) => score(r.foreign) },
  { key: 'aggregate', label: 'Aggregate', render: (r) => decimal(r.aggregate) },
  { key: 'adjustment', label: 'Adj.', render: (r) => decimal(r.adjustment) },
  { key: 'final', label: 'Final', render: (r) => decimal(r.final) },
  { key: 'bioguideId', label: 'Member', render: (r) => r.bioguideId ?? <span className="adm-muted">none</span> },
];
const columnsFor = (chamber) => [seatColumn(chamber), ...scoreColumns];

export default function RatingsPeriod() {
  const { id } = useParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { data, error, loading, reload } = useAsync(() => adminApi(`/ratings/periods/${id}`), [id]);
  const [confirm, setConfirm] = useState(null); // 'publish' | 'delete'
  const [busy, setBusy] = useState(false);

  async function act() {
    setBusy(true);
    try {
      if (confirm === 'publish') {
        await adminApi(`/ratings/periods/${id}/publish`, { method: 'POST' });
        toast('Published. Grades on the site update within 5 minutes.');
        reload();
      } else {
        await adminApi(`/ratings/periods/${id}`, { method: 'DELETE' });
        toast('Draft deleted.');
        navigate('/admin/ratings');
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  async function exportCsv() {
    try {
      await download(`/ratings/periods/${id}/export.csv`, `${data?.period?.chamber ?? 'house'}-ratings.csv`);
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  if (loading && !data) return <p className="adm-muted">Loading…</p>;
  if (error) {
    return (
      <>
        <p className="adm-error">{error.status === 404 ? 'This rating period does not exist.' : error.message}</p>
        <Link to="/admin/ratings">&larr; All periods</Link>
      </>
    );
  }

  const { period, preview, rows } = data;
  const draft = period.status === 'draft';
  return (
    <>
      <header className="adm-page-head">
        <div>
          <Link to={`/admin/ratings${period.chamber === 'senate' ? '?chamber=senate' : ''}`} className="adm-back">&larr; All periods</Link>
          <h1>{period.label}</h1>
          <p className="adm-muted">
            <StatusBadge status={period.status} /> {period.rowCount} {period.chamber === 'senate' ? 'senators' : 'districts'} · imported {formatDateTime(period.createdAt)}
            {period.createdBy ? ` by ${period.createdBy}` : ''}
            {period.sourceFilename ? ` from ${period.sourceFilename}` : ''}
            {period.publishedAt ? ` · published ${formatDateTime(period.publishedAt)}` : ''}
          </p>
        </div>
        <div className="adm-actions">
          <button type="button" className="adm-btn" onClick={exportCsv}>Export CSV</button>
          {draft && <button type="button" className="adm-btn adm-btn-danger" onClick={() => setConfirm('delete')}>Delete draft</button>}
          {draft && <button type="button" className="adm-btn adm-btn-primary" onClick={() => setConfirm('publish')}>Publish</button>}
        </div>
      </header>

      {period.methodologyNote && <p className="adm-note">{period.methodologyNote}</p>}
      {draft && <DiffTable preview={preview} />}

      <h2>All ratings</h2>
      <Table columns={columnsFor(period.chamber)} rows={rows} rowKey={(r) => r.distKey} initialSort={{ key: 'distKey', dir: 1 }} />

      {confirm && (
        <ConfirmDialog
          title={confirm === 'publish' ? 'Publish these ratings?' : 'Delete this draft?'}
          confirmLabel={confirm === 'publish' ? 'Publish' : 'Delete'}
          danger={confirm === 'delete'}
          busy={busy}
          onConfirm={act}
          onCancel={() => setConfirm(null)}
        >
          <p>
            {confirm === 'publish'
              ? `"${period.label}" becomes the current period and the map recolors within 5 minutes.`
              : 'The draft and its rows are removed. Published periods are never deleted.'}
          </p>
        </ConfirmDialog>
      )}
    </>
  );
}

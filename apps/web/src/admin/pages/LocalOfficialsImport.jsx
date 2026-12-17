import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { MAX_LOCAL_OFFICIALS_CSV_BYTES } from '@afi/shared/schemas';
import { adminApi } from '../adminApi';
import { useUnsavedChanges } from '../hooks';
import { UnsavedChangesDialog } from '../components/ConfirmDialog';
import FormField from '../components/FormField';
import Table from '../components/Table';
import { useToast } from '../components/Toast';
import { CATEGORY_LABELS } from './LocalOfficialsList';

const issueColumns = [
  { key: 'line', label: 'Line' },
  { key: 'message', label: 'Problem', sortable: false },
];

const previewColumns = [
  { key: 'line', label: 'Line' },
  { key: 'state', label: 'State' },
  { key: 'countyKey', label: 'County', render: (r) => r.countyKey ?? 'statewide' },
  { key: 'officeTitle', label: 'Office' },
  { key: 'officeCategory', label: 'Category', render: (r) => CATEGORY_LABELS[r.officeCategory] ?? '—' },
  { key: 'name', label: 'Name' },
  { key: 'party', label: 'Party' },
  { key: 'termEnds', label: 'Term ends' },
  { key: 'nextElectionDate', label: 'Next election' },
];

export default function LocalOfficialsImport() {
  const navigate = useNavigate();
  const toast = useToast();
  const [file, setFile] = useState(null);
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState(null); // { message, errors, warnings }
  const [preview, setPreview] = useState(null); // { rowCount, rows, warnings }
  const [done, setDone] = useState(null); // where to go once the drafts exist

  useEffect(() => {
    if (done) navigate(done);
  }, [done, navigate]);

  const blocker = useUnsavedChanges(!done && Boolean(file));

  async function send(commit) {
    if (!file) return null;
    if (file.size > MAX_LOCAL_OFFICIALS_CSV_BYTES) {
      setProblems({ message: 'CSV files must be 1 MB or smaller.', errors: [], warnings: [] });
      return null;
    }
    const form = new FormData();
    form.append('commit', commit ? '1' : '0');
    form.append('file', file);
    setBusy(true);
    setProblems(null);
    try {
      return await adminApi('/local-officials/import', { method: 'POST', form });
    } catch (err) {
      setPreview(null);
      setProblems({ message: err.message, errors: err.details?.errors ?? [], warnings: err.details?.warnings ?? [] });
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function check(e) {
    e.preventDefault();
    setPreview(await send(false));
  }

  async function commit() {
    const result = await send(true);
    if (!result) return;
    toast(`Created ${result.rowCount} draft${result.rowCount === 1 ? '' : 's'}. Publish each one to show it on the site.`);
    setDone('/admin/local-officials?status=draft');
  }

  return (
    <>
      <header className="adm-page-head">
        <div>
          <Link to="/admin/local-officials" className="adm-back">&larr; All local officials</Link>
          <h1>Import local officials</h1>
          <p className="adm-muted">
            CSV columns: <code>state,county_fips,office_title,office_category,name,party,term_ends,next_election_date,website_url</code>.
            Only <code>state</code>, <code>office_title</code> and <code>name</code> are required. <code>county_fips</code> is the
            five-digit county GEOID (or its three-digit county code); leave it blank for a statewide office. Categories:{' '}
            {Object.keys(CATEGORY_LABELS).join(', ')}. Dates look like 2026-11-03. Every row is created as a draft.
          </p>
        </div>
      </header>

      <form className="adm-form adm-form-narrow" onSubmit={check}>
        <FormField id="file" label="CSV file">
          <input
            id="file"
            type="file"
            accept=".csv,text/csv"
            onChange={(e) => {
              setFile(e.target.files?.[0] ?? null);
              setPreview(null);
              setProblems(null);
            }}
          />
        </FormField>
        <div className="adm-actions">
          <button type="submit" className="adm-btn" disabled={busy || !file}>{busy && !preview ? 'Checking…' : 'Check file'}</button>
          {preview && (
            <button type="button" className="adm-btn adm-btn-primary" onClick={commit} disabled={busy}>
              {busy ? 'Importing…' : `Create ${preview.rowCount} draft${preview.rowCount === 1 ? '' : 's'}`}
            </button>
          )}
        </div>
      </form>

      {preview && (
        <section className="adm-card">
          {preview.warnings.length > 0 && (
            <div className="adm-banner">
              {preview.warnings.map((w) => <p key={`${w.line}-${w.message}`}>Line {w.line}: {w.message}</p>)}
            </div>
          )}
          <Table columns={previewColumns} rows={preview.rows} rowKey={(r) => r.line} />
        </section>
      )}

      {problems && (
        <section className="adm-card">
          <p className="adm-error">{problems.message}</p>
          {problems.errors.length > 0 && <Table columns={issueColumns} rows={problems.errors} rowKey={(i) => `${i.line}-${i.message}`} />}
          {problems.warnings.length > 0 && (
            <>
              <h3>Warnings</h3>
              <Table columns={issueColumns} rows={problems.warnings} rowKey={(i) => `w-${i.line}-${i.message}`} />
            </>
          )}
        </section>
      )}
      <UnsavedChangesDialog blocker={blocker} />
    </>
  );
}

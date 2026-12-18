import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { MAX_RATINGS_CSV_BYTES } from '@afi/shared/schemas';
import { adminApi } from '../adminApi';
import { useUnsavedChanges } from '../hooks';
import ConfirmDialog, { UnsavedChangesDialog } from '../components/ConfirmDialog';
import DiffTable from '../components/DiffTable';
import FormField from '../components/FormField';
import Table from '../components/Table';
import { useToast } from '../components/Toast';

const issueColumns = [
  { key: 'line', label: 'Line' },
  { key: 'message', label: 'Problem', sortable: false },
];

export default function RatingsImport() {
  const navigate = useNavigate();
  const toast = useToast();
  const [params] = useSearchParams();
  const [chamber, setChamber] = useState(params.get('chamber') === 'senate' ? 'senate' : 'house');
  const [file, setFile] = useState(null);
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState(null); // { message, errors, warnings }
  const [imported, setImported] = useState(null); // { period, preview, warnings }
  const [confirm, setConfirm] = useState(false);

  const blocker = useUnsavedChanges(!imported && Boolean(file || label || note));

  async function submit(e) {
    e.preventDefault();
    if (!file || !label.trim()) return;
    if (file.size > MAX_RATINGS_CSV_BYTES) {
      setProblems({ message: 'CSV files must be 2 MB or smaller.', errors: [], warnings: [] });
      return;
    }
    const form = new FormData();
    form.append('label', label);
    form.append('chamber', chamber);
    if (note.trim()) form.append('methodologyNote', note);
    form.append('file', file);
    setBusy(true);
    setProblems(null);
    try {
      setImported(await adminApi('/ratings/periods/import', { method: 'POST', form }));
    } catch (err) {
      setProblems({ message: err.message, errors: err.details?.errors ?? [], warnings: err.details?.warnings ?? [] });
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    setBusy(true);
    try {
      await adminApi(`/ratings/periods/${imported.period.id}/publish`, { method: 'POST' });
      toast(chamber === 'senate' ? 'Published. The landing page updates within 10 minutes.' : 'Published. Grades on the site update within 5 minutes.');
      navigate(`/admin/ratings/${imported.period.id}`);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  }

  if (imported) {
    const { period, preview, warnings } = imported;
    return (
      <>
        <header className="adm-page-head">
          <div>
            <Link to="/admin/ratings" className="adm-back">&larr; All periods</Link>
            <h1>Review &ldquo;{period.label}&rdquo;</h1>
            <p className="adm-muted">Imported as a draft. Nothing is public until you publish it.</p>
          </div>
          <div className="adm-actions">
            <Link className="adm-btn" to={`/admin/ratings/${period.id}`}>View all rows</Link>
            <button type="button" className="adm-btn adm-btn-primary" onClick={() => setConfirm(true)} disabled={busy}>Publish</button>
          </div>
        </header>
        {warnings.length > 0 && (
          <div className="adm-banner">
            {warnings.map((w) => <p key={`${w.line}-${w.message}`}>Line {w.line}: {w.message}</p>)}
          </div>
        )}
        <DiffTable preview={preview} />
        {confirm && (
          <ConfirmDialog title="Publish these ratings?" confirmLabel="Publish" busy={busy} onConfirm={publish} onCancel={() => setConfirm(false)}>
            <p>&ldquo;{period.label}&rdquo; becomes the current period and the map recolors within 5 minutes.</p>
          </ConfirmDialog>
        )}
      </>
    );
  }

  return (
    <>
      <header className="adm-page-head">
        <div>
          <Link to={`/admin/ratings${chamber === 'senate' ? '?chamber=senate' : ''}`} className="adm-back">&larr; All periods</Link>
          <h1>Import {chamber === 'senate' ? 'Senate' : 'House'} ratings</h1>
          {chamber === 'senate' ? (
            <p className="adm-muted">
              CSV columns: <code>State,Member,Role,Immigration,Economy,Social,Foreign,Aggregate,Adjustment,Final</code>.{' '}
              <code>State</code> is the two-letter code and <code>Member</code> the senator&rsquo;s name as Congress.gov lists it
              (e.g. <code>Ted Cruz</code>). Export an existing period to start from its file.
            </p>
          ) : (
            <p className="adm-muted">
              CSV columns: <code>District,Role,Immigration,Economy,Social,Foreign,Aggregate,Adjustment,Final</code>. Districts look
              like <code>AZ-05</code> or <code>WY-AL</code>. Export an existing period to start from its file.
            </p>
          )}
        </div>
      </header>

      <form className="adm-form adm-form-narrow" onSubmit={submit}>
        <FormField id="chamber" label="Chamber">
          <select id="chamber" value={chamber} onChange={(e) => setChamber(e.target.value)}>
            <option value="house">U.S. House</option>
            <option value="senate">U.S. Senate</option>
          </select>
        </FormField>
        <FormField id="file" label="CSV file">
          <input id="file" type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} />
        </FormField>
        <FormField id="label" label="Period label" hint='e.g. "2026 Year-End"'>
          <input id="label" value={label} onChange={(e) => setLabel(e.target.value)} maxLength={200} />
        </FormField>
        <FormField id="note" label="Methodology note" hint="Optional" wide>
          <textarea id="note" rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={5000} />
        </FormField>
        <div className="adm-actions">
          <button type="submit" className="adm-btn adm-btn-primary" disabled={busy || !file || !label.trim()}>
            {busy ? 'Importing…' : 'Import and preview'}
          </button>
        </div>
      </form>

      {problems && (
        <section className="adm-card">
          <p className="adm-error">{problems.message}</p>
          {problems.errors.length > 0 && (
            <Table columns={issueColumns} rows={problems.errors} rowKey={(i) => `${i.line}-${i.message}`} />
          )}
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

import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { DEADLINE_LABELS, STATE_NAMES } from '@afi/shared';
import { adminApi } from '../adminApi';
import { useToast } from '../components/Toast';

const HEADER = 'state,election_name,kind,election_date,cycle,deadline_kind,deadline_date,time_note,info_url,source_url';

/** CSV import: one row per deadline, grouped by state + election name + date. Preview first, then create drafts. */
export default function ElectionsImport() {
  const toast = useToast();
  const navigate = useNavigate();
  const [csv, setCsv] = useState('');
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);

  async function run(commit) {
    setBusy(true);
    try {
      const res = await adminApi('/elections/import', { method: 'POST', body: { csv, commit } });
      if (commit) {
        toast(`Created ${res.created} draft elections. Review and publish each one.`);
        navigate('/admin/elections?status=draft');
      } else {
        setPreview(res);
      }
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
    }
  }

  async function readFile(file) {
    if (!file) return;
    setCsv(await file.text());
    setPreview(null);
  }

  return (
    <>
      <header className="adm-page-head">
        <div>
          <Link to="/admin/elections" className="adm-back">&larr; All elections</Link>
          <h1>Import elections</h1>
          <p className="adm-muted">
            One row per deadline. Rows with the same state, election name and date become one draft election. Leave the deadline
            columns blank for an election with no deadlines yet.
          </p>
          <pre className="adm-code">{HEADER}</pre>
        </div>
      </header>
      <section className="adm-card">
        <label className="adm-field adm-field-wide">
          <span>CSV file</span>
          <input type="file" accept=".csv,text/csv" onChange={(e) => readFile(e.target.files?.[0])} />
        </label>
        <label className="adm-field adm-field-wide">
          <span>Or paste it</span>
          <textarea rows={8} value={csv} onChange={(e) => { setCsv(e.target.value); setPreview(null); }} placeholder={HEADER} />
        </label>
        <div className="adm-actions">
          <button type="button" className="adm-btn" onClick={() => run(false)} disabled={busy || !csv.trim()}>Preview</button>
          <button
            type="button"
            className="adm-btn adm-btn-primary"
            onClick={() => run(true)}
            disabled={busy || !preview || preview.errors.length > 0 || preview.elections.length === 0}
          >
            Create {preview?.elections.length ?? ''} drafts
          </button>
        </div>
      </section>
      {preview && (
        <section className="adm-card">
          <h2>Preview</h2>
          {preview.errors.length > 0 && (
            <ul className="adm-error" role="alert">
              {preview.errors.map((e) => <li key={`${e.line}-${e.message}`}>Line {e.line}: {e.message}</li>)}
            </ul>
          )}
          <ul className="adm-results">
            {preview.elections.map((e, i) => (
              <li key={i}>
                <strong>{STATE_NAMES[e.state] ?? e.state}</strong> · {e.name} · {e.electionDate}
                <span className="adm-muted">
                  {' '}· {e.deadlines.length ? e.deadlines.map((d) => `${DEADLINE_LABELS[d.kind]} ${d.date}`).join('; ') : 'no deadlines'}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

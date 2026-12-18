import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { DEADLINE_KINDS, DEADLINE_LABELS, ELECTION_KIND_LABELS, ELECTION_KINDS, STATE_NAMES } from '@afi/shared';
import { adminApi } from '../adminApi';
import { formatDateTime, useAsync, useUnsavedChanges } from '../hooks';
import ConfirmDialog, { UnsavedChangesDialog } from '../components/ConfirmDialog';
import FormField from '../components/FormField';
import StatusBadge from '../components/StatusBadge';
import { useToast } from '../components/Toast';

const EMPTY = {
  state: '',
  name: '',
  kind: 'primary',
  electionDate: '',
  cycle: '',
  scope: 'statewide',
  boundaryKeys: '',
  description: '',
  infoUrl: '',
  sourceUrl: '',
  deadlines: [],
};

const fromRecord = (r) => ({
  state: r.state,
  name: r.name,
  kind: r.kind,
  electionDate: r.electionDate,
  cycle: String(r.cycle),
  scope: r.scope,
  boundaryKeys: (r.boundaryKeys ?? []).join(', '),
  description: r.description ?? '',
  infoUrl: r.infoUrl ?? '',
  sourceUrl: r.sourceUrl ?? '',
  deadlines: r.deadlines.map((d) => ({ kind: d.kind, date: d.date, timeNote: d.timeNote ?? '', notes: d.notes ?? '' })),
});

const toBody = (f) => ({
  state: f.state,
  name: f.name,
  kind: f.kind,
  electionDate: f.electionDate,
  ...(f.cycle && { cycle: Number(f.cycle) }),
  scope: f.scope,
  boundaryKeys: f.scope === 'districts' ? f.boundaryKeys.split(/[\s,]+/).filter(Boolean) : null,
  description: f.description,
  infoUrl: f.infoUrl,
  sourceUrl: f.sourceUrl,
  deadlines: f.deadlines.map((d) => ({ kind: d.kind, date: d.date, timeNote: d.timeNote, notes: d.notes })),
});

const ACTION_TEXT = {
  publish: { title: 'Publish this election?', body: 'It appears on the landing page for this state within 10 minutes, and reminder emails go out before its deadlines.', done: 'Published.' },
  unpublish: { title: 'Unpublish this election?', body: 'It is removed from the landing page and no more reminders are sent for it.', done: 'Unpublished; it is a draft again.' },
  archive: { title: 'Archive this election?', body: 'Archived elections are hidden everywhere.', done: 'Archived.' },
};

function DeadlinesTable({ deadlines, onChange }) {
  const used = new Set(deadlines.map((d) => d.kind));
  const update = (i, patch) => onChange(deadlines.map((d, j) => (j === i ? { ...d, ...patch } : d)));
  const next = DEADLINE_KINDS.find((k) => !used.has(k));
  return (
    <div className="adm-field adm-field-wide">
      <span>Deadlines</span>
      <table className="adm-table adm-deadlines">
        <thead>
          <tr><th>Kind</th><th>Date</th><th>Time note</th><th>Notes</th><th aria-label="Remove" /></tr>
        </thead>
        <tbody>
          {deadlines.map((d, i) => (
            <tr key={i}>
              <td>
                <select aria-label="Deadline kind" value={d.kind} onChange={(e) => update(i, { kind: e.target.value })}>
                  {DEADLINE_KINDS.filter((k) => k === d.kind || !used.has(k)).map((k) => <option key={k} value={k}>{DEADLINE_LABELS[k]}</option>)}
                </select>
              </td>
              <td><input aria-label="Deadline date" type="date" value={d.date} onChange={(e) => update(i, { date: e.target.value })} /></td>
              <td><input aria-label="Time note" value={d.timeNote} onChange={(e) => update(i, { timeNote: e.target.value })} placeholder="Postmarked by" /></td>
              <td><input aria-label="Notes" value={d.notes} onChange={(e) => update(i, { notes: e.target.value })} /></td>
              <td><button type="button" className="adm-link" onClick={() => onChange(deadlines.filter((_, j) => j !== i))}>Remove</button></td>
            </tr>
          ))}
        </tbody>
      </table>
      {next && (
        <button type="button" className="adm-btn adm-btn-small" onClick={() => onChange([...deadlines, { kind: next, date: '', timeNote: '', notes: '' }])}>
          Add deadline
        </button>
      )}
      <p className="adm-field-hint">Election Day is added from the election date when you publish, if it isn&rsquo;t listed.</p>
    </div>
  );
}

export default function ElectionEdit() {
  const { id } = useParams();
  const isNew = !id;
  const navigate = useNavigate();
  const toast = useToast();
  const { data, error: loadError, loading, reload } = useAsync(() => (isNew ? Promise.resolve(null) : adminApi(`/elections/${id}`)), [id]);
  const [record, setRecord] = useState(null);
  const [saved, setSaved] = useState(isNew ? EMPTY : null);
  const [form, setForm] = useState(isNew ? EMPTY : null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [conflict, setConflict] = useState(null);
  const [errors, setErrors] = useState({});

  useEffect(() => {
    if (data) accept(data);
  }, [data]);

  const dirty = form && saved && JSON.stringify(form) !== JSON.stringify(saved);
  const blocker = useUnsavedChanges(!!dirty && !busy);

  function accept(r) {
    setRecord(r);
    setSaved(fromRecord(r));
    setForm(fromRecord(r));
    setConflict(null);
    setErrors({});
  }

  const set = (field, value) => setForm((f) => ({ ...f, [field]: value }));

  function fieldErrors(err) {
    const map = {};
    for (const issue of err.details ?? []) if (issue?.path?.length) map[issue.path[0]] = issue.message;
    setErrors(map);
  }

  async function save() {
    if (!dirty) return record;
    setBusy(true);
    try {
      if (isNew) {
        const created = await adminApi('/elections', { method: 'POST', body: toBody(form) });
        setSaved(form);
        toast('Draft created.');
        navigate(`/admin/elections/${created.id}`, { replace: true });
        return created;
      }
      const updated = await adminApi(`/elections/${id}`, { method: 'PATCH', body: { ...toBody(form), updatedAt: record.updatedAt } });
      accept(updated);
      toast(record.status === 'published' ? 'Saved. The public site updates within 10 minutes.' : 'Draft saved.');
      return updated;
    } catch (err) {
      if (err.status === 409 && err.code === 'conflict') setConflict(err.message);
      else {
        fieldErrors(err);
        toast(err.message, 'error');
      }
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function runAction(action) {
    try {
      if (action === 'publish' && dirty && !(await save())) return;
      setBusy(true);
      accept(await adminApi(`/elections/${id}/${action}`, { method: 'POST' }));
      toast(ACTION_TEXT[action].done);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  if (loading && !isNew && !record) return <p className="adm-muted">Loading…</p>;
  if (loadError) {
    return (
      <>
        <p className="adm-error">{loadError.status === 404 ? 'This election does not exist.' : loadError.message}</p>
        <Link to="/admin/elections">&larr; All elections</Link>
      </>
    );
  }
  if (!form) return null;

  const status = record?.status ?? 'draft';
  const canPublish = !!form.sourceUrl.trim();
  return (
    <>
      <header className="adm-page-head">
        <div>
          <Link to="/admin/elections" className="adm-back">&larr; All elections</Link>
          <h1>{isNew ? 'New election' : record.name}</h1>
          {!isNew && (
            <p className="adm-muted">
              <StatusBadge status={status} /> {STATE_NAMES[record.state] ?? record.state} · Updated {formatDateTime(record.updatedAt)}
              {record.updatedBy ? ` by ${record.updatedBy}` : ''}
            </p>
          )}
        </div>
        <div className="adm-actions">
          <button type="button" className="adm-btn" onClick={save} disabled={busy || !dirty}>
            {isNew ? 'Create draft' : status === 'published' ? 'Save changes' : 'Save draft'}
          </button>
          {!isNew && status !== 'published' && (
            <button type="button" className="adm-btn adm-btn-primary" onClick={() => setConfirm('publish')} disabled={busy || !canPublish} title={canPublish ? undefined : 'Add the source URL first'}>
              Publish
            </button>
          )}
          {!isNew && status === 'published' && (
            <button type="button" className="adm-btn" onClick={() => setConfirm('unpublish')} disabled={busy}>Unpublish</button>
          )}
          {!isNew && status !== 'archived' && (
            <button type="button" className="adm-btn adm-btn-danger" onClick={() => setConfirm('archive')} disabled={busy}>Archive</button>
          )}
        </div>
      </header>

      {conflict && (
        <div className="adm-banner adm-banner-error" role="alert">
          <p>{conflict}</p>
          <button type="button" className="adm-btn" onClick={reload}>Discard my changes and reload</button>
        </div>
      )}

      <form className="adm-form" onSubmit={(e) => { e.preventDefault(); save(); }} noValidate>
        <fieldset>
          <legend>Election</legend>
          <FormField id="state" label="State" error={errors.state}>
            <select id="state" value={form.state} onChange={(e) => set('state', e.target.value)}>
              <option value="">Choose…</option>
              {Object.entries(STATE_NAMES).map(([abbr, name]) => <option key={abbr} value={abbr}>{name}</option>)}
            </select>
          </FormField>
          <FormField id="name" label="Name" hint="As voters know it, e.g. “Texas Primary Election”." error={errors.name}>
            <input id="name" value={form.name} onChange={(e) => set('name', e.target.value)} />
          </FormField>
          <FormField id="kind" label="Kind" error={errors.kind}>
            <select id="kind" value={form.kind} onChange={(e) => set('kind', e.target.value)}>
              {ELECTION_KINDS.map((k) => <option key={k} value={k}>{ELECTION_KIND_LABELS[k]}</option>)}
            </select>
          </FormField>
          <FormField id="electionDate" label="Election date" error={errors.electionDate}>
            <input id="electionDate" type="date" value={form.electionDate} onChange={(e) => set('electionDate', e.target.value)} />
          </FormField>
          <FormField id="cycle" label="Cycle" hint="Defaults to the election year." error={errors.cycle}>
            <input id="cycle" inputMode="numeric" value={form.cycle} onChange={(e) => set('cycle', e.target.value.replace(/\D/g, '').slice(0, 4))} />
          </FormField>
          <FormField id="scope" label="Who votes" error={errors.scope}>
            <select id="scope" value={form.scope} onChange={(e) => set('scope', e.target.value)}>
              <option value="statewide">The whole state</option>
              <option value="districts">Only certain districts (special or local election)</option>
            </select>
          </FormField>
          {form.scope === 'districts' && (
            <FormField id="boundaryKeys" label="Districts" hint="Boundary keys, comma-separated: TX-18 (congressional), TX-U-4 / TX-L-121 (state senate / house), 48453 (county)." error={errors.boundaryKeys} wide>
              <input id="boundaryKeys" value={form.boundaryKeys} onChange={(e) => set('boundaryKeys', e.target.value)} />
            </FormField>
          )}
          <FormField id="description" label="Description" hint="Optional, shown on the landing page." error={errors.description} wide>
            <textarea id="description" rows={3} value={form.description} onChange={(e) => set('description', e.target.value)} />
          </FormField>
        </fieldset>
        <fieldset>
          <legend>Sources</legend>
          <FormField id="infoUrl" label="Official voter information URL" hint="The state's page for voters. Defaults to the state's link in settings, then vote.gov." error={errors.infoUrl} wide>
            <input id="infoUrl" type="url" value={form.infoUrl} onChange={(e) => set('infoUrl', e.target.value)} />
          </FormField>
          <FormField id="sourceUrl" label="Source URL (staff only)" hint="Where you verified these dates. Required to publish." error={errors.sourceUrl} wide>
            <input id="sourceUrl" type="url" value={form.sourceUrl} onChange={(e) => set('sourceUrl', e.target.value)} />
          </FormField>
        </fieldset>
        <fieldset>
          <legend>Deadlines</legend>
          <DeadlinesTable deadlines={form.deadlines} onChange={(list) => set('deadlines', list)} />
          {errors.deadlines && <p className="adm-error">{errors.deadlines}</p>}
        </fieldset>
      </form>

      {confirm && (
        <ConfirmDialog
          title={ACTION_TEXT[confirm].title}
          confirmLabel={confirm[0].toUpperCase() + confirm.slice(1)}
          danger={confirm === 'archive'}
          busy={busy}
          onConfirm={() => runAction(confirm)}
          onCancel={() => setConfirm(null)}
        >
          <p>{ACTION_TEXT[confirm].body}</p>
        </ConfirmDialog>
      )}
      <UnsavedChangesDialog blocker={blocker} />
    </>
  );
}

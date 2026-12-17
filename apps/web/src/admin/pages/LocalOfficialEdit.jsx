import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { STATE_NAMES } from '@afi/shared';
import { LOCAL_OFFICE_CATEGORIES, LocalOfficialCreate } from '@afi/shared/schemas';
import { adminApi } from '../adminApi';
import { formatDateTime, useAsync, useUnsavedChanges } from '../hooks';
import ConfirmDialog, { UnsavedChangesDialog } from '../components/ConfirmDialog';
import FormField from '../components/FormField';
import ImageUpload from '../components/ImageUpload';
import StatusBadge from '../components/StatusBadge';
import { useToast } from '../components/Toast';
import { CATEGORY_LABELS, useCounties } from './LocalOfficialsList';

const FIELDS = ['state', 'countyKey', 'officeTitle', 'officeCategory', 'name', 'party', 'termEnds', 'nextElectionDate', 'websiteUrl', 'notes', 'sortOrder'];

const fromRecord = (r) => Object.fromEntries(FIELDS.map((k) => [k, r?.[k] == null ? '' : String(r[k])]));

const REQUIRED = ['state', 'officeTitle', 'name'];

function toPayload(f) {
  const out = {};
  for (const k of FIELDS) {
    const v = f[k].trim();
    out[k] = k === 'sortOrder' ? Number(v || 0) : v === '' && !REQUIRED.includes(k) ? null : v;
  }
  return out;
}

function validate(form) {
  const result = LocalOfficialCreate.safeParse(toPayload(form));
  if (result.success) return {};
  const errors = {};
  for (const issue of result.error.issues) errors[String(issue.path[0] ?? 'form')] ??= issue.message;
  return errors;
}

const ACTION_TEXT = {
  publish: { title: 'Publish this official?', body: 'They appear on the landing page for visitors in this area within 5 minutes.', done: 'Published.' },
  unpublish: { title: 'Unpublish this official?', body: 'They are removed from the landing page and become a draft again.', done: 'Unpublished; it is a draft again.' },
  archive: { title: 'Archive this official?', body: 'Archived officials are hidden everywhere. Use this when someone leaves office.', done: 'Archived.' },
};

export default function LocalOfficialEdit() {
  const { id } = useParams();
  const isNew = !id;
  const [search] = useSearchParams();
  const navigate = useNavigate();
  const toast = useToast();
  const { data, error: loadError, loading, reload } = useAsync(() => (isNew ? Promise.resolve(null) : adminApi(`/local-officials/${id}`)), [id]);

  const initial = useMemo(
    () => (isNew ? { ...fromRecord(null), state: search.get('state') ?? '', countyKey: search.get('county') ?? '', sortOrder: '0' } : null),
    [isNew], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [record, setRecord] = useState(null);
  const [saved, setSaved] = useState(initial);
  const [form, setForm] = useState(initial);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [conflict, setConflict] = useState(null);
  const [goTo, setGoTo] = useState(null);

  useEffect(() => {
    if (data) accept(data);
  }, [data]);
  useEffect(() => {
    if (goTo) navigate(goTo, { replace: true });
  }, [goTo, navigate]);

  const counties = useCounties(form?.state);
  const changed = form && saved ? FIELDS.filter((k) => form[k] !== saved[k]) : [];
  const dirty = isNew ? FIELDS.some((k) => k !== 'sortOrder' && form?.[k]) : changed.length > 0;
  const blocker = useUnsavedChanges(dirty && !goTo);

  function accept(r) {
    setRecord(r);
    setSaved(fromRecord(r));
    setForm(fromRecord(r));
    setConflict(null);
  }

  function set(field, value) {
    setForm((f) => ({ ...f, [field]: value, ...(field === 'state' ? { countyKey: '' } : {}) }));
    setErrors((e) => ({ ...e, [field]: undefined }));
  }

  async function save() {
    const found = validate(form);
    setErrors(found);
    if (Object.keys(found).length) {
      toast('Fix the highlighted fields first.', 'error');
      return null;
    }
    const payload = toPayload(form);
    setBusy(true);
    try {
      if (isNew) {
        const created = await adminApi('/local-officials', { method: 'POST', body: payload });
        accept(created);
        toast('Draft created.');
        setGoTo(`/admin/local-officials/${created.id}`);
        return created;
      }
      if (!dirty) return record;
      const body = Object.fromEntries(changed.map((k) => [k, payload[k]]));
      if (changed.includes('state') || changed.includes('countyKey')) Object.assign(body, { state: payload.state, countyKey: payload.countyKey });
      const updated = await adminApi(`/local-officials/${id}`, { method: 'PATCH', body: { ...body, updatedAt: record.updatedAt } });
      accept(updated);
      toast(record.status === 'published' ? 'Saved. The public site updates within 5 minutes.' : 'Draft saved.');
      return updated;
    } catch (err) {
      if (err.status === 409 && err.code === 'conflict') setConflict(err.message);
      else if (err.code === 'validation_error') setErrors({ form: 'The server rejected some fields. Check them and try again.' });
      else toast(err.message, 'error');
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function runAction(action) {
    setBusy(true);
    try {
      if (action === 'publish' && dirty && !(await save())) return;
      setBusy(true);
      accept(await adminApi(`/local-officials/${id}/${action}`, { method: 'POST' }));
      toast(ACTION_TEXT[action].done);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  async function uploadPhoto(file) {
    const formData = new FormData();
    formData.append('file', file);
    const updated = await adminApi(`/local-officials/${id}/photo`, { method: 'POST', form: formData });
    setRecord((r) => ({ ...r, imageUrl: updated.imageUrl, updatedAt: updated.updatedAt }));
    toast('Photo uploaded.');
  }

  if (loading && !isNew) return <p className="adm-muted">Loading…</p>;
  if (loadError) {
    return (
      <>
        <p className="adm-error">{loadError.status === 404 ? 'This official does not exist.' : loadError.message}</p>
        <Link to="/admin/local-officials">&larr; All local officials</Link>
      </>
    );
  }
  if (!form) return null;

  const status = record?.status ?? 'draft';
  return (
    <>
      <header className="adm-page-head">
        <div>
          <Link to="/admin/local-officials" className="adm-back">&larr; All local officials</Link>
          <h1>{isNew ? 'New local official' : record?.name}</h1>
          {!isNew && record && (
            <p className="adm-muted">
              <StatusBadge status={status} /> {record.officeTitle} · Updated {formatDateTime(record.updatedAt)}
              {record.updatedBy ? ` by ${record.updatedBy}` : ''}
            </p>
          )}
        </div>
        <div className="adm-actions">
          <button type="button" className="adm-btn" onClick={save} disabled={busy || (!isNew && !dirty)}>
            {status === 'published' ? 'Save changes' : 'Save draft'}
          </button>
          {!isNew && status !== 'published' && (
            <button type="button" className="adm-btn adm-btn-primary" onClick={() => setConfirm('publish')} disabled={busy}>Publish</button>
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
      {errors.form && <p className="adm-error">{errors.form}</p>}

      <form className="adm-form" onSubmit={(e) => { e.preventDefault(); save(); }} noValidate>
        <fieldset>
          <legend>Office</legend>
          <FormField id="state" label="State" error={errors.state}>
            <select id="state" value={form.state} onChange={(e) => set('state', e.target.value)}>
              <option value="">Choose a state</option>
              {Object.entries(STATE_NAMES).map(([abbr, name]) => (
                <option key={abbr} value={abbr}>{name}</option>
              ))}
            </select>
          </FormField>
          <FormField
            id="countyKey"
            label="County"
            error={errors.countyKey}
            hint={form.state && counties?.length === 0 ? 'No counties are loaded for this state yet.' : 'Leave blank for a statewide office.'}
          >
            <select id="countyKey" value={form.countyKey} onChange={(e) => set('countyKey', e.target.value)} disabled={!form.state || !counties}>
              <option value="">{form.state && !counties ? 'Loading…' : 'Statewide (no county)'}</option>
              {(counties ?? []).map((c) => (
                <option key={c.key} value={c.key}>{c.name}</option>
              ))}
            </select>
          </FormField>
          <FormField id="officeTitle" label="Office title" hint='e.g. "County Judge" or "Mayor of Austin"' error={errors.officeTitle}>
            <input id="officeTitle" value={form.officeTitle} onChange={(e) => set('officeTitle', e.target.value)} maxLength={200} />
          </FormField>
          <FormField id="officeCategory" label="Category" error={errors.officeCategory}>
            <select id="officeCategory" value={form.officeCategory} onChange={(e) => set('officeCategory', e.target.value)}>
              <option value="">None</option>
              {LOCAL_OFFICE_CATEGORIES.map((c) => (
                <option key={c} value={c}>{CATEGORY_LABELS[c] ?? c}</option>
              ))}
            </select>
          </FormField>
          <FormField id="sortOrder" label="Sort order" hint="Lower numbers are listed first." error={errors.sortOrder}>
            <input id="sortOrder" type="number" value={form.sortOrder} onChange={(e) => set('sortOrder', e.target.value)} />
          </FormField>
        </fieldset>

        <fieldset>
          <legend>Official</legend>
          <FormField id="name" label="Name" error={errors.name}>
            <input id="name" value={form.name} onChange={(e) => set('name', e.target.value)} maxLength={200} />
          </FormField>
          <FormField id="party" label="Party" hint="Optional" error={errors.party}>
            <input id="party" value={form.party} onChange={(e) => set('party', e.target.value)} maxLength={100} />
          </FormField>
          <FormField id="termEnds" label="Term ends" hint="Optional" error={errors.termEnds}>
            <input id="termEnds" type="date" value={form.termEnds} onChange={(e) => set('termEnds', e.target.value)} />
          </FormField>
          <FormField id="nextElectionDate" label="Next election" hint="Optional" error={errors.nextElectionDate}>
            <input id="nextElectionDate" type="date" value={form.nextElectionDate} onChange={(e) => set('nextElectionDate', e.target.value)} />
          </FormField>
          <FormField id="websiteUrl" label="Website" hint="Optional, https://…" error={errors.websiteUrl}>
            <input id="websiteUrl" type="url" value={form.websiteUrl} onChange={(e) => set('websiteUrl', e.target.value)} />
          </FormField>
          <FormField id="notes" label="Internal notes" hint="Not shown on the site." error={errors.notes} wide>
            <textarea id="notes" rows={3} value={form.notes} onChange={(e) => set('notes', e.target.value)} maxLength={2000} />
          </FormField>
        </fieldset>

        <fieldset>
          <legend>Photo</legend>
          <ImageUpload
            currentUrl={record?.imageUrl ?? null}
            alt={form.name}
            onUpload={uploadPhoto}
            disabled={isNew}
            disabledHint="Save the draft first, then upload a photo."
          />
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

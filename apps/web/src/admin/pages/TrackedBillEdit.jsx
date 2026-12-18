import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ISSUE_TAGS, TRACKED_BILL_POSITIONS } from '@afi/shared/schemas';
import { renderMarkdown } from '../../lib/markdown';
import { adminApi } from '../adminApi';
import { formatDateTime, useAsync, useUnsavedChanges } from '../hooks';
import ConfirmDialog, { UnsavedChangesDialog } from '../components/ConfirmDialog';
import FormField from '../components/FormField';
import StatusBadge from '../components/StatusBadge';
import { useToast } from '../components/Toast';
import { POSITION_LABELS } from './TrackedBillsList';

const TAG_LABELS = { immigration: 'Immigration', economy: 'Economy', social: 'Social', foreign: 'Foreign policy' };

const fromRecord = (r) => ({
  summary: r.summary ?? '',
  position: r.position ?? '',
  issueTags: [...(r.issueTags ?? [])].sort(),
  sortOrder: String(r.sortOrder ?? 0),
});

const ACTION_TEXT = {
  publish: { title: 'Publish this bill?', body: 'It appears under “Tracked by us” on the landing page within 10 minutes.', done: 'Published.' },
  unpublish: { title: 'Unpublish this bill?', body: 'It is removed from the landing page and becomes a draft again.', done: 'Unpublished; it is a draft again.' },
  archive: { title: 'Archive this bill?', body: 'Archived bills are hidden everywhere and no longer refreshed.', done: 'Archived.' },
};

export default function TrackedBillEdit() {
  const { id } = useParams();
  const toast = useToast();
  const { data, error: loadError, loading, reload } = useAsync(() => adminApi(`/tracked-bills/${id}`), [id]);
  const [record, setRecord] = useState(null);
  const [saved, setSaved] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState(null);
  const [conflict, setConflict] = useState(null);
  const [preview, setPreview] = useState(false);

  useEffect(() => {
    if (data) accept(data);
  }, [data]);

  const changed = form && saved ? Object.keys(form).filter((k) => JSON.stringify(form[k]) !== JSON.stringify(saved[k])) : [];
  const dirty = changed.length > 0;
  const blocker = useUnsavedChanges(dirty);

  function accept(r) {
    setRecord(r);
    setSaved(fromRecord(r));
    setForm(fromRecord(r));
    setConflict(null);
  }

  const set = (field, value) => setForm((f) => ({ ...f, [field]: value }));
  const toggleTag = (tag) =>
    set('issueTags', form.issueTags.includes(tag) ? form.issueTags.filter((t) => t !== tag) : [...form.issueTags, tag].sort());

  async function save() {
    if (!dirty) return record;
    const body = { updatedAt: record.updatedAt };
    for (const k of changed) body[k] = k === 'sortOrder' ? Number(form.sortOrder || 0) : k === 'position' ? form.position || null : form[k];
    setBusy(true);
    try {
      const updated = await adminApi(`/tracked-bills/${id}`, { method: 'PATCH', body });
      accept(updated);
      toast(record.status === 'published' ? 'Saved. The public site updates within 10 minutes.' : 'Draft saved.');
      return updated;
    } catch (err) {
      if (err.status === 409 && err.code === 'conflict') setConflict(err.message);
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
      accept(await adminApi(`/tracked-bills/${id}/${action}`, { method: 'POST' }));
      toast(ACTION_TEXT[action].done);
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      setBusy(false);
      setConfirm(null);
    }
  }

  if (loading && !record) return <p className="adm-muted">Loading…</p>;
  if (loadError) {
    return (
      <>
        <p className="adm-error">{loadError.status === 404 ? 'This tracked bill does not exist.' : loadError.message}</p>
        <Link to="/admin/tracked-bills">&larr; All tracked bills</Link>
      </>
    );
  }
  if (!form || !record) return null;

  const { bill, status } = record;
  const canPublish = form.summary.trim().length > 0;
  return (
    <>
      <header className="adm-page-head">
        <div>
          <Link to="/admin/tracked-bills" className="adm-back">&larr; All tracked bills</Link>
          <h1>{bill.identifier}: {bill.title}</h1>
          <p className="adm-muted">
            <StatusBadge status={status} /> {bill.jurisdiction === 'us' ? `Congress ${bill.session}` : `${bill.jurisdiction.toUpperCase()} ${bill.session}`}
            {bill.latestAction && <> · Latest action {bill.latestAction.date ?? ''}: {bill.latestAction.text}</>}
            {' · '}Updated {formatDateTime(record.updatedAt)}
            {record.updatedBy ? ` by ${record.updatedBy}` : ''}
          </p>
          {bill.url && <p><a href={bill.url} target="_blank" rel="noopener noreferrer">Official page</a></p>}
        </div>
        <div className="adm-actions">
          <button type="button" className="adm-btn" onClick={save} disabled={busy || !dirty}>
            {status === 'published' ? 'Save changes' : 'Save draft'}
          </button>
          {status !== 'published' && (
            <button
              type="button"
              className="adm-btn adm-btn-primary"
              onClick={() => setConfirm('publish')}
              disabled={busy || !canPublish}
              title={canPublish ? undefined : 'Write a summary first'}
            >
              Publish
            </button>
          )}
          {status === 'published' && (
            <button type="button" className="adm-btn" onClick={() => setConfirm('unpublish')} disabled={busy}>Unpublish</button>
          )}
          {status !== 'archived' && (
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
          <legend>Summary</legend>
          <FormField
            id="summary"
            label="Plain-language summary (Markdown)"
            hint="What the bill does, in a few sentences. Required to publish."
            wide
          >
            {preview ? (
              <div id="summary" className="adm-md-preview" dangerouslySetInnerHTML={{ __html: renderMarkdown(form.summary || '_Nothing yet._') }} />
            ) : (
              <textarea id="summary" rows={10} value={form.summary} onChange={(e) => set('summary', e.target.value)} />
            )}
          </FormField>
          <button type="button" className="adm-link" onClick={() => setPreview((p) => !p)}>{preview ? 'Edit' : 'Preview'}</button>
        </fieldset>
        <fieldset>
          <legend>Our position</legend>
          <FormField id="position" label="Position" hint="The organization's own position, shown as a badge.">
            <select id="position" value={form.position} onChange={(e) => set('position', e.target.value)}>
              <option value="">None</option>
              {TRACKED_BILL_POSITIONS.map((p) => (
                <option key={p} value={p}>{POSITION_LABELS[p]}</option>
              ))}
            </select>
          </FormField>
          <div className="adm-field">
            <span>Issues</span>
            <div className="adm-checks">
              {ISSUE_TAGS.map((tag) => (
                <label key={tag}>
                  <input type="checkbox" checked={form.issueTags.includes(tag)} onChange={() => toggleTag(tag)} /> {TAG_LABELS[tag]}
                </label>
              ))}
            </div>
          </div>
          <FormField id="sortOrder" label="Order" hint="Lower numbers come first.">
            <input id="sortOrder" type="number" value={form.sortOrder} onChange={(e) => set('sortOrder', e.target.value)} />
          </FormField>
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

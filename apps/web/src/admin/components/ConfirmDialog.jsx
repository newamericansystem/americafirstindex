import { useEffect, useRef } from 'react';

export default function ConfirmDialog({ title, children, confirmLabel = 'Confirm', danger = false, busy = false, onConfirm, onCancel }) {
  const confirmRef = useRef(null);

  useEffect(() => {
    confirmRef.current?.focus();
    const onKey = (e) => e.key === 'Escape' && onCancel();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div className="adm-dialog-backdrop" onClick={onCancel}>
      <div className="adm-dialog" role="dialog" aria-modal="true" aria-labelledby="adm-dialog-title" onClick={(e) => e.stopPropagation()}>
        <h2 id="adm-dialog-title">{title}</h2>
        <div className="adm-dialog-body">{children}</div>
        <div className="adm-actions">
          <button type="button" className="adm-btn" onClick={onCancel} disabled={busy}>Cancel</button>
          <button
            ref={confirmRef}
            type="button"
            className={`adm-btn ${danger ? 'adm-btn-danger' : 'adm-btn-primary'}`}
            onClick={onConfirm}
            disabled={busy}
          >
            {busy ? 'Working…' : confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}

/** Asks before leaving a page with unsaved changes; pass the blocker from `useUnsavedChanges`. */
export function UnsavedChangesDialog({ blocker }) {
  if (blocker.state !== 'blocked') return null;
  return (
    <ConfirmDialog
      title="Discard unsaved changes?"
      confirmLabel="Discard changes"
      danger
      onConfirm={() => blocker.proceed()}
      onCancel={() => blocker.reset()}
    >
      <p>You have changes that haven&rsquo;t been saved. They will be lost if you leave this page.</p>
    </ConfirmDialog>
  );
}

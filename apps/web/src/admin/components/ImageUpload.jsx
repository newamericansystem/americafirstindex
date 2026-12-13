import { useEffect, useRef, useState } from 'react';

const ACCEPT = 'image/jpeg,image/png,image/webp';
const MAX_BYTES = 8 * 1024 * 1024;

/**
 * Picks an image, previews it immediately, and calls `onUpload(file)` (which should resolve once stored).
 * `currentUrl` is the stored image shown when nothing is pending.
 */
export default function ImageUpload({ currentUrl, alt, onUpload, disabled = false, disabledHint }) {
  const inputRef = useRef(null);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => () => preview && URL.revokeObjectURL(preview), [preview]);

  async function pick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    if (!ACCEPT.split(',').includes(file.type)) return setError('Choose a JPEG, PNG, or WebP image.');
    if (file.size > MAX_BYTES) return setError('Images must be 8 MB or smaller.');
    setPreview(URL.createObjectURL(file));
    setBusy(true);
    try {
      await onUpload(file);
      setPreview(null);
    } catch (err) {
      setError(err.message);
      setPreview(null);
    } finally {
      setBusy(false);
    }
  }

  const shown = preview ?? currentUrl;
  return (
    <div className="adm-image-upload">
      <div className="adm-image-frame">
        {shown ? <img src={shown} alt={alt || 'Candidate photo'} /> : <span>No photo</span>}
        {busy && <div className="adm-image-busy">Uploading…</div>}
      </div>
      <div>
        <button type="button" className="adm-btn" disabled={disabled || busy} onClick={() => inputRef.current?.click()}>
          {currentUrl ? 'Replace photo' : 'Upload photo'}
        </button>
        <input ref={inputRef} type="file" accept={ACCEPT} hidden onChange={pick} />
        <p className="adm-field-hint">
          {disabled && disabledHint ? disabledHint : 'JPEG, PNG, or WebP up to 8 MB. Resized to fit 800×800.'}
        </p>
        {error && <p className="adm-field-msg">{error}</p>}
      </div>
    </div>
  );
}

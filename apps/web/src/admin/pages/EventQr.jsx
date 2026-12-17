import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

const SLUG = /^[a-z0-9][a-z0-9-]{0,62}$/;

/** `https://<site>/join?src=<slug>` (and the kiosk variant), for event signs and shared tablets. */
export function eventLinks(origin, slug) {
  const join = `${origin}/join?src=${encodeURIComponent(slug)}`;
  return { join, kiosk: `${join}&kiosk=1` };
}

function QrCard({ title, url, filename, note }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let active = true;
    QRCode.toDataURL(url, { width: 512, margin: 2, errorCorrectionLevel: 'M' }).then((d) => active && setSrc(d));
    return () => {
      active = false;
    };
  }, [url]);
  return (
    <section className="adm-card adm-qr">
      <h2>{title}</h2>
      <p className="adm-muted">{note}</p>
      <p><code className="adm-id">{url}</code></p>
      {src && (
        <>
          <img src={src} width={256} height={256} alt={`QR code for ${url}`} />
          <p>
            <a className="adm-btn" href={src} download={filename}>Download PNG</a>{' '}
            <button type="button" className="adm-btn" onClick={() => navigator.clipboard?.writeText(url)}>Copy link</button>
          </p>
        </>
      )}
    </section>
  );
}

export default function EventQr() {
  const [slug, setSlug] = useState('');
  const valid = SLUG.test(slug);
  const links = valid ? eventLinks(window.location.origin, slug) : null;

  return (
    <>
      <header className="adm-page-head">
        <h1>Event QR code</h1>
      </header>
      <form className="adm-filters" onSubmit={(e) => e.preventDefault()}>
        <label>
          Event slug
          <input
            value={slug}
            placeholder="travis-county-fair-2027"
            onChange={(e) => setSlug(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '-'))}
          />
        </label>
      </form>
      <p className="adm-muted">Sign-ups through these links are counted under this slug on the Subscribers page.</p>
      {slug && !valid && <p className="adm-error">Use lowercase letters, numbers, and dashes (up to 63 characters).</p>}
      {links && (
        <div className="adm-grid-2">
          <QrCard title="Sign-up link" url={links.join} filename={`join-${slug}.png`} note="For posters, flyers, and table signs." />
          <QrCard
            title="Kiosk link"
            url={links.kiosk}
            filename={`join-${slug}-kiosk.png`}
            note="For a shared tablet: nothing is remembered between people, and the form resets after each sign-up."
          />
        </div>
      )}
    </>
  );
}

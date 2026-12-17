import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { STATE_NAMES } from '@afi/shared';
import { Address, Email } from '@afi/shared/schemas';
import LocationPrompt from '../../components/LocationPrompt';
import { api } from '../../lib/api';
import { useConfig } from '../../lib/config';
import { clearLocation } from '../../lib/location';
import { useSession } from '../../lib/session';
import Shell from './Shell';

const BASE = import.meta.env.VITE_API_BASE_URL ?? '';

const PRECISION_TEXT = {
  zip: 'from your zip code',
  user_selected: 'from your zip code and the district you picked',
  address: 'from your street address (not saved)',
  device: 'from your device location (not saved)',
};

const PREFS = [
  ['electionReminders', 'Election reminders for my districts'],
  ['actionAlerts', 'Action alerts: calls, events, and volunteer opportunities near me'],
  ['newsletter', 'The America First Index newsletter'],
];

function useStatus() {
  const [status, setStatus] = useState({ busy: false, error: null, message: null });
  async function run(fn, message) {
    setStatus({ busy: true, error: null, message: null });
    try {
      await fn();
      setStatus({ busy: false, error: null, message });
    } catch (err) {
      setStatus({ busy: false, error: err.message || 'Something went wrong.', message: null });
    }
  }
  return [status, run];
}

function Status({ status }) {
  if (status.error) return <p className="acct-error" role="alert">{status.error}</p>;
  if (status.message) return <p className="acct-note" role="status">{status.message}</p>;
  return null;
}

function Profile({ user, setUser }) {
  const [status, run] = useStatus();
  return (
    <section className="acct-section" aria-labelledby="acct-profile">
      <h2 id="acct-profile">Profile</h2>
      <form
        className="acct-form"
        onSubmit={(e) => {
          e.preventDefault();
          const firstName = String(new FormData(e.currentTarget).get('given-name') ?? '').trim();
          run(async () => setUser(await api('/v1/me', { method: 'PATCH', body: { firstName: firstName || null } })), 'Saved.');
        }}
      >
        <div className="acct-row">
          <label>
            First name
            <input type="text" name="given-name" autoComplete="given-name" maxLength={80} defaultValue={user.firstName ?? ''} />
          </label>
          <button type="submit" className="acct-btn" disabled={status.busy}>Save</button>
        </div>
        <Status status={status} />
      </form>
    </section>
  );
}

function AddressForm({ zip, busy, onSubmit }) {
  const [error, setError] = useState(null);
  return (
    <form
      className="acct-form"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        const parsed = Address.safeParse({
          line1: String(f.get('address-line1') ?? ''),
          city: String(f.get('address-level2') ?? '').trim() || undefined,
          state: String(f.get('address-level1') ?? '').trim() || undefined,
          zip: String(f.get('postal-code') ?? ''),
        });
        if (!parsed.success) return setError(parsed.error.issues[0]?.message ?? 'Check the address.');
        setError(null);
        onSubmit(parsed.data);
      }}
    >
      <label>
        Street address
        <input name="address-line1" autoComplete="address-line1" required maxLength={100} />
      </label>
      <div className="acct-row">
        <label>
          City
          <input name="address-level2" autoComplete="address-level2" maxLength={100} />
        </label>
        <label>
          State
          <input name="address-level1" autoComplete="address-level1" maxLength={2} size={3} />
        </label>
        <label>
          Zip
          <input name="postal-code" autoComplete="postal-code" inputMode="numeric" pattern="\d{5}" maxLength={5} defaultValue={zip} required />
        </label>
      </div>
      {error && <p className="acct-error" role="alert">{error}</p>}
      <button type="submit" className="acct-btn" disabled={busy}>Find my precinct</button>
      <p className="acct-note">We use your address once to find your districts and don&rsquo;t save it.</p>
    </form>
  );
}

function Location({ user, setUser, version }) {
  const [mode, setMode] = useState(null); // null | 'change' | 'address'
  const [status, run] = useStatus();
  const d = user.districts;
  // The prompt can resolve twice (a split zip, then the district the visitor picks), so it stays open until "Done".
  const save = (body, close) =>
    run(async () => {
      setUser(await api('/v1/me', { method: 'PATCH', body }));
      if (close) setMode(null);
    }, 'Location updated.');

  return (
    <section className="acct-section" id="location" aria-labelledby="acct-location">
      <h2 id="acct-location">Your districts</h2>
      <dl className="acct-dl">
        <dt>Zip</dt>
        <dd>{user.zip} · {STATE_NAMES[user.state] ?? user.state}</dd>
        {d.cd && (<><dt>U.S. House</dt><dd>{d.cd.name}</dd></>)}
        {d.sldu && (<><dt>State senate</dt><dd>{d.sldu.name}</dd></>)}
        {d.sldl && (<><dt>State house</dt><dd>{d.sldl.name}</dd></>)}
        {d.county && (<><dt>County</dt><dd>{d.county.name}</dd></>)}
        {d.vtd && (<><dt>Precinct</dt><dd>{d.vtd.name}</dd></>)}
      </dl>
      <p className="acct-note">Found {PRECISION_TEXT[user.locationPrecision] ?? ''}.</p>

      {mode === 'change' && (
        <LocationPrompt
          version={version}
          onResolved={(loc) => {
            const zip = loc.zip ? { zip: loc.zip } : {};
            save(loc.locationToken ? { locationToken: loc.locationToken, ...zip } : zip, false);
          }}
        />
      )}
      {mode === 'address' && <AddressForm zip={user.zip} busy={status.busy} onSubmit={(address) => save({ address }, true)} />}
      {mode === null && (
        <div className="acct-row">
          {!d.vtd && (
            <button type="button" className="acct-link" onClick={() => setMode('address')}>
              Add your address for precinct-level updates
            </button>
          )}
          <button
            type="button"
            className="acct-link"
            onClick={() => {
              // Start the prompt empty rather than from the location remembered on this device.
              clearLocation();
              setMode('change');
            }}
          >
            Change location
          </button>
        </div>
      )}
      {mode !== null && (
        <button type="button" className="acct-link" onClick={() => setMode(null)}>{mode === 'change' ? 'Done' : 'Cancel'}</button>
      )}
      <Status status={status} />
    </section>
  );
}

function EmailChange({ user }) {
  const [status, run] = useStatus();
  const [error, setError] = useState(null);
  return (
    <section className="acct-section" aria-labelledby="acct-email">
      <h2 id="acct-email">Email</h2>
      <p>{user.email}</p>
      <form
        className="acct-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          const parsed = Email.safeParse(String(new FormData(e.currentTarget).get('email') ?? ''));
          if (!parsed.success) return setError(parsed.error.issues[0]?.message);
          setError(null);
          run(() => api('/v1/me/email', { method: 'POST', body: { newEmail: parsed.data } }), 'Check your new inbox for a confirmation link. Your address changes once you confirm.');
        }}
      >
        <div className="acct-row">
          <label>
            New email
            <input type="email" name="email" autoComplete="email" maxLength={254} aria-invalid={!!error} />
          </label>
          <button type="submit" className="acct-btn" disabled={status.busy}>Change</button>
        </div>
        {error && <p className="acct-error" role="alert">{error}</p>}
        <Status status={status} />
      </form>
    </section>
  );
}

function Preferences({ user, setUser }) {
  const [status, run] = useStatus();
  return (
    <section className="acct-section" aria-labelledby="acct-prefs">
      <h2 id="acct-prefs">Email preferences</h2>
      <div className="acct-form">
        {PREFS.map(([name, label]) => (
          <label key={name} className="acct-check">
            <input
              type="checkbox"
              checked={user.prefs[name]}
              disabled={status.busy}
              onChange={(e) =>
                run(async () => setUser(await api('/v1/me', { method: 'PATCH', body: { prefs: { [name]: e.target.checked } } })), 'Saved.')
              }
            />
            {label}
          </label>
        ))}
      </div>
      <Status status={status} />
    </section>
  );
}

async function downloadData() {
  const res = await fetch(`${BASE}/v1/me/export`, { credentials: 'include' });
  if (!res.ok) throw new Error('Could not prepare your data. Please try again.');
  const name = /filename="([^"]+)"/.exec(res.headers.get('content-disposition') ?? '')?.[1] ?? 'my-data.json';
  const url = URL.createObjectURL(await res.blob());
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function DataAndDeletion({ onDeleted }) {
  const [status, run] = useStatus();
  const [confirm, setConfirm] = useState('');
  return (
    <section className="acct-section" aria-labelledby="acct-data">
      <h2 id="acct-data">Your data</h2>
      <p>
        <button type="button" className="acct-link" onClick={() => run(downloadData)}>Download my data</button>
      </p>
      <form
        className="acct-form"
        onSubmit={(e) => {
          e.preventDefault();
          run(async () => {
            await api('/v1/me', { method: 'DELETE', body: { confirm } });
            onDeleted();
          });
        }}
      >
        <label>
          Delete my account: type DELETE to confirm
          <input type="text" name="confirm-delete" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </label>
        <p className="acct-note">This permanently deletes your account, preferences, and history. It can&rsquo;t be undone.</p>
        <button type="submit" className="acct-btn acct-btn-danger" disabled={confirm !== 'DELETE' || status.busy}>
          Delete my account
        </button>
      </form>
      <Status status={status} />
    </section>
  );
}

export default function Account() {
  const navigate = useNavigate();
  const { isEnabled, settings, loading: configLoading } = useConfig();
  const { user, loading, error, setUser, signOut } = useSession({ enabled: !configLoading && isEnabled('signup') });

  useEffect(() => {
    if (window.location.hash === '#location' && user) document.getElementById('location')?.scrollIntoView();
  }, [!!user]);

  if (loading) return <Shell title="Your account" />;
  if (error) {
    return (
      <Shell title="Your account">
        <p className="acct-error" role="alert">We couldn&rsquo;t load your account. Please try again.</p>
      </Shell>
    );
  }
  if (!user) {
    return (
      <Shell title="Your account">
        <p className="acct-lede">You&rsquo;re signed out. <Link to="/sign-in">Sign in</Link> or <Link to="/join">join</Link>.</p>
      </Shell>
    );
  }

  return (
    <Shell title="Your account">
      {user.needsReconfirm && (
        <div className="acct-banner" role="status">
          District maps were updated and we couldn&rsquo;t place you exactly. Please confirm your location below.
        </div>
      )}
      <Profile user={user} setUser={setUser} />
      <Location user={user} setUser={setUser} version={settings['boundaries.version']} />
      <EmailChange user={user} />
      <Preferences user={user} setUser={setUser} />
      <DataAndDeletion onDeleted={() => { setUser(null); navigate('/', { replace: true }); }} />
      <p>
        <button type="button" className="acct-btn" onClick={async () => { await signOut(); navigate('/'); }}>Sign out</button>
      </p>
    </Shell>
  );
}

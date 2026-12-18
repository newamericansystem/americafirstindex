import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { EMAIL_PREFS } from '../../lib/emailPrefs';
import Shell from './Shell';

const SCOPE_PREF = { election_reminders: 'electionReminders', action_alerts: 'actionAlerts', newsletter: 'newsletter' };

/**
 * `/unsubscribe?t=...` from the footer of every non-transactional email: toggles per email type and "Unsubscribe
 * from all", authorized by the signed token in the link, so it works without signing in.
 */
export default function Unsubscribe() {
  const [token] = useState(() => new URLSearchParams(window.location.search).get('t'));
  const [prefs, setPrefs] = useState(null);
  const [error, setError] = useState(null);
  const [status, setStatus] = useState({ busy: false, message: null });
  const path = `/v1/email/preferences?t=${encodeURIComponent(token ?? '')}`;

  useEffect(() => {
    if (!token) return;
    const ctrl = new AbortController();
    api(path, { signal: ctrl.signal }).then(setPrefs, (err) => err.name !== 'AbortError' && setError(err));
    return () => ctrl.abort();
  }, [path, token]);

  async function save(body, message) {
    setStatus({ busy: true, message: null });
    try {
      await api(path, { method: 'PUT', body });
      setPrefs(await api(path));
      setStatus({ busy: false, message });
    } catch (err) {
      setStatus({ busy: false, message: err.message, error: true });
    }
  }

  if (!token || error) {
    return (
      <Shell title="Email preferences">
        <p className="acct-lede">This link isn&apos;t valid. <Link to="/sign-in">Sign in</Link> to manage your email preferences from your account.</p>
      </Shell>
    );
  }
  if (!prefs) {
    return (
      <Shell title="Email preferences">
        <p className="acct-lede" aria-busy="true">Loading…</p>
      </Shell>
    );
  }

  const fromEmail = SCOPE_PREF[prefs.scope];
  return (
    <Shell title="Email preferences">
      <p className="acct-lede">Choose which emails we send to {prefs.email}.</p>
      {prefs.unsubscribedAll && (
        <p className="acct-lede" role="status">You&apos;re unsubscribed from all emails except account notices, like sign-in links.</p>
      )}
      <div className="acct-form">
        {EMAIL_PREFS.map(([name, label]) => (
          <label key={name} className="acct-check">
            <input
              type="checkbox"
              checked={!prefs.unsubscribedAll && prefs[name]}
              disabled={status.busy}
              onChange={(e) => save({ [name]: e.target.checked }, 'Saved.')}
            />
            {label}
            {name === fromEmail && <span className="acct-hint"> (the email you came from)</span>}
          </label>
        ))}
        {!prefs.unsubscribedAll && (
          <button type="button" className="acct-btn acct-btn-secondary" disabled={status.busy} onClick={() => save({ unsubscribeAll: true }, 'You are unsubscribed from all emails.')}>
            Unsubscribe from all
          </button>
        )}
      </div>
      {status.message && (
        <p className={status.error ? 'acct-error' : 'acct-lede'} role={status.error ? 'alert' : 'status'}>
          {status.message}
        </p>
      )}
    </Shell>
  );
}

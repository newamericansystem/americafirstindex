import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../../lib/api';
import { setSessionUser } from '../../lib/session';
import Shell from './Shell';

/**
 * Landing page for links in emails. Confirming takes a click: corporate email scanners open links ahead of
 * people, and would otherwise use up the single-use token.
 */
export default function AuthVerify() {
  const navigate = useNavigate();
  // Read once, then take the token out of the address bar (and history, screenshots, and referrers). The initializer
  // stays pure: StrictMode renders twice in development, and stripping the URL there left the second render without a token.
  const [token] = useState(() => new URLSearchParams(window.location.search).get('token'));
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('token')) {
      window.history.replaceState(window.history.state, '', window.location.pathname);
    }
  }, []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  async function confirm() {
    setBusy(true);
    setError(null);
    try {
      const { user } = await api('/v1/auth/verify', { method: 'POST', body: { token } });
      setSessionUser(user);
      navigate('/', { replace: true });
    } catch (err) {
      setError(err);
      setBusy(false);
    }
  }

  if (!token || error?.code === 'invalid_or_expired_token') {
    return (
      <Shell title="This link has expired">
        <p className="acct-lede">Links work once and expire after a while. Request a new one and use it right away.</p>
        <p className="acct-lede"><Link to="/sign-in">Send me a new link</Link></p>
      </Shell>
    );
  }

  return (
    <Shell title="Confirm and continue">
      <p className="acct-lede">Press the button to confirm your email address and sign in on this device.</p>
      <div className="acct-success">
        <button type="button" className="acct-btn" style={{ alignSelf: 'center' }} onClick={confirm} disabled={busy}>
          {busy ? 'Confirming…' : 'Confirm and continue'}
        </button>
        {error && <p className="acct-error" role="alert" style={{ marginTop: '1rem' }}>{error.message}</p>}
      </div>
    </Shell>
  );
}

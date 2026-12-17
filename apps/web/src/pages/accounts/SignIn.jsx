import { useState } from 'react';
import { Link } from 'react-router-dom';
import { SignInBody } from '@afi/shared/schemas';
import { api } from '../../lib/api';
import Shell, { fieldErrors } from './Shell';

export default function SignIn() {
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);

  async function submit(e) {
    e.preventDefault();
    const parsed = SignInBody.safeParse({ email: String(new FormData(e.currentTarget).get('email') ?? '') });
    if (!parsed.success) return setErrors(fieldErrors(parsed.error));
    setErrors({});
    setBusy(true);
    try {
      await api('/v1/auth/sign-in', { method: 'POST', body: parsed.data });
      setDone(true);
    } catch (err) {
      setErrors({ _: err.status === 429 ? 'Too many attempts. Please wait a minute and try again.' : err.message });
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Shell title="Check your email">
        <div className="acct-success" role="status">
          <p>If that address has an account, we sent it a sign-in link. It works once and expires in 15 minutes.</p>
        </div>
      </Shell>
    );
  }

  return (
    <Shell title="Sign in">
      <p className="acct-lede">We&rsquo;ll email you a link to sign in. No password needed.</p>
      <form className="acct-form" onSubmit={submit} noValidate>
        <label>
          Email
          <input
            type="email"
            name="email"
            autoComplete="email"
            inputMode="email"
            required
            maxLength={254}
            aria-invalid={!!errors.email}
            aria-describedby={errors.email ? 'email-error' : undefined}
          />
        </label>
        {errors.email && <span className="acct-field-error" id="email-error">{errors.email}</span>}
        {errors._ && <p className="acct-error" role="alert">{errors._}</p>}
        <button type="submit" className="acct-btn" disabled={busy}>{busy ? 'Sending…' : 'Email me a link'}</button>
        <p className="acct-note">New here? <Link to="/join">Join</Link></p>
      </form>
    </Shell>
  );
}

import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { STATE_NAMES } from '@afi/shared';
import { SignupBody } from '@afi/shared/schemas';
import LocationPrompt from '../../components/LocationPrompt';
import { api } from '../../lib/api';
import { signupSource } from '../../lib/attribution';
import { useConfig } from '../../lib/config';
import { clearLocation, getSavedLocation, isKiosk } from '../../lib/location';
import Shell, { fieldErrors } from './Shell';

/** Confirmed with the project owner: election reminders on, the rest opt-in. */
export const DEFAULT_PREFS = { electionReminders: true, actionAlerts: false, newsletter: false };
const PREF_LABELS = [
  ['electionReminders', 'Election reminders for my districts'],
  ['actionAlerts', 'Action alerts: calls, events, and volunteer opportunities near me'],
  ['newsletter', 'The America First Index newsletter'],
];
const KIOSK_RESET_MS = 5000;

/** "Travis County · TX-37", from the saved location shape in lib/location.js. */
export function locationLabel(loc) {
  if (!loc) return '';
  const parts = [loc.names?.vtd, loc.names?.county, loc.keys?.cd].filter(Boolean);
  return parts.length ? parts.join(' · ') : `${loc.zip} · ${STATE_NAMES[loc.state] ?? loc.state}`;
}

function locationBody(location, address) {
  if (address) return { address };
  if (!location) return {};
  const body = { zip: location.zip };
  if (location.locationToken) body.locationToken = location.locationToken;
  else if (location.precision === 'user_selected' && location.keys?.cd) body.selectedCdKey = location.keys.cd;
  return body;
}

function readAddress(form, zip) {
  const f = new FormData(form);
  const line1 = String(f.get('address-line1') ?? '').trim();
  if (!line1) return null;
  return {
    line1,
    city: String(f.get('address-level2') ?? '').trim() || undefined,
    state: String(f.get('address-level1') ?? '').trim().toUpperCase() || undefined,
    zip: String(f.get('postal-code') ?? '').trim() || zip,
  };
}

export default function Join() {
  const { settings } = useConfig();
  const version = settings['boundaries.version'];
  const kiosk = isKiosk();
  const [location, setLocation] = useState(() => (kiosk ? null : getSavedLocation(version)));
  const [editingLocation, setEditingLocation] = useState(() => !location);
  const [promptKey, setPromptKey] = useState(0);
  const [errors, setErrors] = useState({});
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const formRef = useRef(null);

  // The config may arrive after the first render; drop a saved location from an older boundaries version.
  useEffect(() => {
    if (!editingLocation && location && version && location.version !== version) {
      setLocation(null);
      setEditingLocation(true);
    }
  }, [version]);

  useEffect(() => {
    if (!done || !kiosk) return undefined;
    // Shared tablet: clear everything for the next person.
    const t = setTimeout(() => {
      formRef.current?.reset();
      setLocation(null);
      setEditingLocation(true);
      setPromptKey((k) => k + 1);
      setErrors({});
      setDone(false);
    }, KIOSK_RESET_MS);
    return () => clearTimeout(t);
  }, [done, kiosk]);

  async function submit(e) {
    e.preventDefault();
    const form = e.currentTarget;
    const f = new FormData(form);
    const address = readAddress(form, location?.zip);
    const body = {
      email: String(f.get('email') ?? ''),
      firstName: String(f.get('given-name') ?? ''),
      prefs: Object.fromEntries(PREF_LABELS.map(([k]) => [k, f.get(k) === 'on'])),
      acceptTerms: f.get('acceptTerms') === 'on',
      source: signupSource(),
      website: String(f.get('website') ?? ''),
      ...locationBody(location, address),
    };
    const parsed = SignupBody.safeParse(body);
    const next = parsed.success ? {} : fieldErrors(parsed.error);
    if (!location && !address) next.location = 'Enter your zip code first.';
    setErrors(next);
    if (Object.keys(next).length) return;

    setBusy(true);
    try {
      await api('/v1/auth/signup', { method: 'POST', body: { ...parsed.data, website: body.website } });
      setDone(true);
    } catch (err) {
      if (err.code === 'location_expired' || err.code === 'location_required') {
        clearLocation();
        setLocation(null);
        setEditingLocation(true);
        setPromptKey((k) => k + 1);
        setErrors({ location: err.message });
      } else if (err.status === 429) {
        setErrors({ _: 'Too many sign-ups from here. Please wait a minute and try again.' });
      } else {
        setErrors({ _: err.message || 'Something went wrong. Please try again.' });
      }
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <Shell title="Check your email">
        <div className="acct-success" role="status">
          <p>We sent you a link to confirm your email address. Open it on this device or any other to finish joining.</p>
          {kiosk ? <p className="acct-note">Thanks! This form resets for the next person in a few seconds.</p> : <p className="acct-note">No email? Check your spam folder, or <Link to="/sign-in">send it again</Link>.</p>}
        </div>
      </Shell>
    );
  }

  const zipOnly = location && (location.precision === 'zip' || location.precision === 'user_selected');
  const err = (name) => (errors[name] ? <span className="acct-field-error" id={`${name}-error`}>{errors[name]}</span> : null);

  return (
    <Shell title="Join us">
      <p className="acct-lede">Get election reminders and updates for your districts. It takes a minute.</p>

      <section className="acct-section" aria-labelledby="join-location">
        <h2 id="join-location">Where you vote</h2>
        {editingLocation ? (
          <LocationPrompt key={promptKey} version={version} onResolved={setLocation} />
        ) : (
          <p className="acct-location">
            Your location: <strong>{locationLabel(location)}</strong>
            <button
              type="button"
              className="acct-link"
              onClick={() => {
                clearLocation();
                setLocation(null);
                setEditingLocation(true);
              }}
            >
              (change)
            </button>
          </p>
        )}
        {errors.location && <p className="acct-error" role="alert">{errors.location}</p>}
      </section>

      <form ref={formRef} className="acct-form" onSubmit={submit} noValidate>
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
        {err('email')}
        <label>
          First name (optional)
          <input type="text" name="given-name" autoComplete="given-name" maxLength={80} />
        </label>

        {zipOnly && (
          <details className="acct-collapse">
            <summary>Add your street address for precinct-level updates</summary>
            <div className="acct-form">
              <label>
                Street address
                <input name="address-line1" autoComplete="address-line1" maxLength={100} />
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
                  <input name="postal-code" autoComplete="postal-code" inputMode="numeric" pattern="\d{5}" maxLength={5} defaultValue={location.zip} />
                </label>
              </div>
              <p className="acct-note">We use your address once to find your precinct and don&rsquo;t save it.</p>
              {err('address')}
            </div>
          </details>
        )}

        <fieldset className="acct-fieldset">
          <legend>Email me about</legend>
          {PREF_LABELS.map(([name, label]) => (
            <label key={name} className="acct-check">
              <input type="checkbox" name={name} defaultChecked={DEFAULT_PREFS[name]} />
              {label}
            </label>
          ))}
        </fieldset>

        <label className="acct-check">
          <input type="checkbox" name="acceptTerms" required aria-invalid={!!errors.acceptTerms} aria-describedby={errors.acceptTerms ? 'acceptTerms-error' : undefined} />
          <span>
            I agree to the <Link to="/terms" target="_blank">Terms</Link> and <Link to="/privacy" target="_blank">Privacy Policy</Link>
          </span>
        </label>
        {err('acceptTerms')}

        <div className="acct-hp" aria-hidden="true">
          <label>
            Website
            <input type="text" name="website" tabIndex={-1} autoComplete="off" />
          </label>
        </div>

        {errors._ && <p className="acct-error" role="alert">{errors._}</p>}
        <button type="submit" className="acct-btn" disabled={busy}>
          {busy ? 'Joining…' : 'Join'}
        </button>
        <p className="acct-note">
          Already joined? <Link to="/sign-in">Sign in</Link>
        </p>
      </form>
    </Shell>
  );
}

import { useEffect, useState } from 'react';
import { STATE_NAMES } from '@afi/shared';
import { api } from '../lib/api';
import { clearLocation, hasSourceParam, isKiosk, refreshSavedLocation, saveLocation } from '../lib/location';
import './LocationPrompt.css';

const GEO_TIMEOUT_MS = 10_000;

function pct(share) {
  return `${Math.round(share * 100)}%`;
}

function errorMessage(err) {
  if (err?.code === 'outside_us') return 'That location is outside the United States.';
  if (err?.status === 429) return 'Too many lookups. Please wait a minute and try again.';
  return err?.message || 'Something went wrong. Please try again.';
}

function currentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('Location is not available in this browser.'));
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve({ lon: pos.coords.longitude, lat: pos.coords.latitude }),
      () => reject(new Error("We couldn't get your location. Enter your zip code instead.")),
      { enableHighAccuracy: true, timeout: GEO_TIMEOUT_MS, maximumAge: 0 },
    );
  });
}

function AddressForm({ zip, busy, onSubmit }) {
  return (
    <form
      className="loc-address"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        onSubmit({
          line1: String(f.get('address-line1') ?? '').trim(),
          city: String(f.get('address-level2') ?? '').trim() || undefined,
          state: String(f.get('address-level1') ?? '').trim().toUpperCase() || undefined,
          zip: String(f.get('postal-code') ?? '').trim(),
        });
      }}
    >
      <label>
        Street address
        <input name="address-line1" autoComplete="address-line1" required maxLength={100} />
      </label>
      <div className="loc-address-row">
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
          <input
            name="postal-code"
            autoComplete="postal-code"
            inputMode="numeric"
            pattern="\d{5}"
            maxLength={5}
            defaultValue={zip}
            required
          />
        </label>
      </div>
      <button type="submit" disabled={busy}>
        {busy ? 'Looking up…' : 'Find my districts'}
      </button>
      <p className="loc-note">We use your address once to find your districts and don&rsquo;t save it.</p>
    </form>
  );
}

/**
 * Asks for a zip (and optionally an address or device location) and resolves the visitor's districts.
 * `onResolved(location)` receives the saved shape from `lib/location.js`, also for a location restored on load.
 */
export default function LocationPrompt({ version, onResolved }) {
  const [location, setLocation] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [showAddress, setShowAddress] = useState(false);
  const [pendingDevice, setPendingDevice] = useState(null);
  const deviceAllowed = !hasSourceParam() && !isKiosk();

  useEffect(() => {
    let active = true;
    refreshSavedLocation(version).then(({ location: saved, needsConfirm }) => {
      if (!active) return;
      if (saved) {
        setLocation(saved);
        onResolved?.(saved);
        // A split zip's district choices aren't stored; fetch them again (the response is cached).
        if (saved.precision === 'zip' && !saved.keys.cd) {
          api(`/v1/lookup/zip/${saved.zip}`).then((r) => active && setResult(r), () => {});
        }
      } else if (needsConfirm) {
        setNotice('District maps were updated. Please confirm your location.');
      }
    });
    return () => {
      active = false;
    };
  }, [version]); // once per boundaries version; onResolved changes identity every render

  function accept(next) {
    setResult(next);
    setError(null);
    setNotice(null);
    const saved = saveLocation(next);
    setLocation(saved);
    onResolved?.(saved);
  }

  async function run(fn) {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const submitZip = (zip) => run(async () => accept(await api(`/v1/lookup/zip/${zip}`)));
  const pickDistrict = (zip, selectedCdKey) => run(async () => accept(await api('/v1/lookup', { method: 'POST', body: { zip, selectedCdKey } })));
  const submitAddress = (address) =>
    run(async () => {
      accept(await api('/v1/lookup', { method: 'POST', body: { address } }));
      setShowAddress(false);
    });
  const useDevice = () =>
    run(async () => {
      const point = await currentPosition();
      setPendingDevice(await api('/v1/lookup', { method: 'POST', body: { point } }));
    });

  function reset() {
    clearLocation();
    setLocation(null);
    setResult(null);
    setShowAddress(false);
    setPendingDevice(null);
  }

  if (pendingDevice) {
    const d = pendingDevice.districts;
    const where = [d.vtd?.name, d.county?.name].filter(Boolean).join(', ') || d.cd?.name || d.state?.name;
    return (
      <section className="loc-prompt" role="dialog" aria-label="Confirm your location">
        <p className="loc-confirm">
          Is this where you live? <strong>{where}</strong> — use your home location, not where you are right now.
        </p>
        <div className="loc-actions">
          <button type="button" onClick={() => { accept(pendingDevice); setPendingDevice(null); }}>
            Yes, this is home
          </button>
          <button type="button" className="loc-link" onClick={() => setPendingDevice(null)}>
            No, enter my address
          </button>
        </div>
      </section>
    );
  }

  if (!location) {
    return (
      <section className="loc-prompt">
        {notice && <p className="loc-notice">{notice}</p>}
        <form
          className="loc-zip"
          onSubmit={(e) => {
            e.preventDefault();
            submitZip(String(new FormData(e.currentTarget).get('postal-code')).trim());
          }}
        >
          <label>
            Your zip code
            <input
              name="postal-code"
              autoComplete="postal-code"
              inputMode="numeric"
              pattern="\d{5}"
              maxLength={5}
              required
            />
          </label>
          <button type="submit" disabled={busy}>
            {busy ? 'Looking up…' : 'Show my representatives'}
          </button>
        </form>
        {deviceAllowed && (
          <button type="button" className="loc-link" onClick={useDevice} disabled={busy}>
            Use my current location
          </button>
        )}
        {error && <p className="loc-error" role="alert">{error}</p>}
      </section>
    );
  }

  const candidates = result?.candidates?.cd ?? [];
  const unresolved = !location.keys.cd && candidates.length > 0;
  const stateName = STATE_NAMES[location.state] ?? location.state;
  return (
    <section className="loc-prompt">
      <p className="loc-summary">
        {location.zip ? `${location.zip} · ` : ''}
        {stateName}
        {location.keys.cd && <> · {location.names.cd}</>}
        {location.keys.vtd && <> · {location.names.vtd}</>}{' '}
        <button type="button" className="loc-link" onClick={reset}>
          Change location
        </button>
      </p>

      {unresolved && (
        <div className="loc-candidates">
          <p>{location.zip} is split between House districts. Which one is yours?</p>
          <ul>
            {candidates.map((c, i) => (
              <li key={c.key}>
                <button type="button" disabled={busy} onClick={() => pickDistrict(location.zip, c.key)}>
                  {i === 0 ? `Most of ${location.zip} is in ${c.key}` : `${pct(c.share)} is in ${c.key}`}
                  {c.member ? ` (${c.member.name})` : ''}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      {location.precision !== 'address' && location.precision !== 'device' && (
        showAddress ? (
          <AddressForm zip={location.zip} busy={busy} onSubmit={submitAddress} />
        ) : (
          <button type="button" className="loc-link" onClick={() => setShowAddress(true)}>
            Add your street address to see your state legislators and precinct
          </button>
        )
      )}
      {error && <p className="loc-error" role="alert">{error}</p>}
    </section>
  );
}


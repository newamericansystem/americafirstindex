import { useEffect, useState } from 'react';
import { STATE_NAMES } from '@afi/shared';
import { api } from '../lib/api';
import { clearLocation, hasSourceParam, isKiosk, refreshSavedLocation, saveLocation } from '../lib/location';
import AddressFields, { readAddress } from './AddressFields';
import './LocationPrompt.css';

const GEO_TIMEOUT_MS = 15_000;
const GEO_DENIED = 1;

function locate(options) {
  return new Promise((resolve, reject) => navigator.geolocation.getCurrentPosition(resolve, reject, options));
}

function pct(share) {
  return `${Math.round(share * 100)}%`;
}

function errorMessage(err) {
  if (err?.code === 'outside_us') return 'That location is outside the United States.';
  if (err?.status === 429) return 'Too many lookups. Please wait a minute and try again.';
  return err?.message || 'Something went wrong. Please try again.';
}

// Ask once for a precise fix; if that times out or finds nothing (common indoors and on laptops), settle for a coarse
// or recently cached position. Only the first ask can prompt for permission, so a refusal is not asked again.
async function currentPosition() {
  if (!navigator.geolocation) throw new Error('Location is not available in this browser. Enter your zip code instead.');
  let pos;
  try {
    pos = await locate({ enableHighAccuracy: true, timeout: GEO_TIMEOUT_MS, maximumAge: 60_000 });
  } catch (err) {
    if (err?.code === GEO_DENIED) {
      throw new Error(
        'Location access is turned off for this site. Allow it in your browser or device settings, or enter your zip code instead.',
      );
    }
    try {
      pos = await locate({ enableHighAccuracy: false, timeout: GEO_TIMEOUT_MS, maximumAge: 10 * 60_000 });
    } catch {
      throw new Error("We couldn't find your location. Enter your zip code instead.");
    }
  }
  return { lon: pos.coords.longitude, lat: pos.coords.latitude };
}

function AddressForm({ zip, busy, onSubmit, autoFocus }) {
  return (
    <form
      className="loc-address"
      onSubmit={(e) => {
        e.preventDefault();
        const address = readAddress(e.currentTarget);
        if (address) onSubmit(address);
      }}
    >
      <AddressFields idPrefix="loc" zip={zip} required autoFocus={autoFocus} />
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
 * `splitPicker` (default true) asks which House district is theirs when a zip spans several; without it the zip's
 * districts are all kept and the page shows each. `startWithAddress` opens the street address form first, with
 * `initialZip` filled in.
 */
export default function LocationPrompt({ version, onResolved, splitPicker = true, startWithAddress = false, initialZip }) {
  const [location, setLocation] = useState(null);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [notice, setNotice] = useState(null);
  const [showAddress, setShowAddress] = useState(startWithAddress);
  const [pendingDevice, setPendingDevice] = useState(null);
  const deviceAllowed = !hasSourceParam() && !isKiosk();

  useEffect(() => {
    let active = true;
    refreshSavedLocation(version).then(({ location: saved, needsConfirm }) => {
      if (!active) return;
      if (saved) {
        setLocation(saved);
        onResolved?.(saved);
        // A split zip: fetch its districts again (the response is cached). The picker needs them; without the picker,
        // saving them again also upgrades a location saved before all of a zip's districts were kept.
        if (saved.precision === 'zip' && !saved.keys.cd) {
          const keep = splitPicker ? setResult : accept;
          api(`/v1/lookup/zip/${saved.zip}`).then((r) => active && keep(r), () => {});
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
    if (showAddress) {
      // Starting with the full address lets browser AutoFill fill every field at once; a lone zip field never
      // gets address suggestions.
      return (
        <section className="loc-prompt">
          {notice && <p className="loc-notice">{notice}</p>}
          <AddressForm zip={initialZip} busy={busy} onSubmit={submitAddress} autoFocus />
          <button type="button" className="loc-link" onClick={() => setShowAddress(false)}>
            Just use my zip code
          </button>
          {error && <p className="loc-error" role="alert">{error}</p>}
        </section>
      );
    }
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
          <label htmlFor="loc-zip-only">
            Your zip code
            <input
              id="loc-zip-only"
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
        <button type="button" className="loc-link" onClick={() => setShowAddress(true)} disabled={busy}>
          Enter my full address instead
        </button>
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
  const unresolved = splitPicker && !location.keys.cd && candidates.length > 0;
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


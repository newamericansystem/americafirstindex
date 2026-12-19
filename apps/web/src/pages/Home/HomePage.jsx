import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { UNICAMERAL_STATES } from '@afi/shared';
import { api } from '../../lib/api';
import { useConfig } from '../../lib/config';
import { clearLocation, hasDistricts, peekSavedLocation, primaryAndOthers, refreshSavedLocation } from '../../lib/location';
import { useSession } from '../../lib/session';
import { loadEndorsements } from '../../data/endorsements';
import LocationPrompt from '../../components/LocationPrompt';
import SiteHeader from '../../components/SiteHeader/SiteHeader';
import CandidateCarousel from '../../components/districts/CandidateCarousel';
import { useDistrictPanel } from '../../components/districts/useDistrictPanel';
import { boundaryTypeOfKey } from '../../components/map/mapStyle';
import { BillsSection, LobbyingSection } from './BillsAndLobbying';
import {
  LocalOfficialsSection,
  PrecinctSection,
  RepresentativeSection,
  SenatorsSection,
  StateLegislatorsSection,
  UpcomingElectionsSection,
} from './sections';
import './Home.css';

// The map (MapLibre, ~300 kB gzipped) is its own chunk. Its download starts with this module rather than after the
// config arrives, so the two load in parallel.
const loadMap = () => import('../../components/map/AfiMap');
const AfiMap = lazy(loadMap);
if (typeof window !== 'undefined') loadMap().catch(() => {});

const LEVELS = ['cd', 'sldu', 'sldl', 'county', 'vtd'];

/** `/v1/my-district` for a saved (anonymous) location. Signed-in visitors send no keys: the API uses theirs. */
function myDistrictUrl(saved) {
  if (!saved) return '/v1/my-district';
  const { keys } = primaryAndOthers(saved);
  const q = new URLSearchParams({ state: saved.state });
  for (const level of LEVELS) if (keys[level]) q.set(level, keys[level]);
  return `/v1/my-district?${q}`;
}

/** The other districts a split zip covers, each as its own `/v1/my-district` request: `[{ level, key, url }]`. */
function otherDistrictUrls(saved) {
  if (!saved) return [];
  return primaryAndOthers(saved).others.map(({ level, key }) => ({
    level,
    key,
    url: `/v1/my-district?${new URLSearchParams({ state: saved.state, [level]: key })}`,
  }));
}

/** Every House seat to show: the primary district's, then any others a split zip covers. */
function houseSeats(district, others) {
  const seats = [{ house: district.federal.house, districtName: district.location.districts.cd?.name }];
  for (const o of others) if (o.level === 'cd') seats.push({ house: o.body.federal.house, districtName: o.body.location.districts.cd?.name });
  return seats;
}

/** Every state legislative district to show for one chamber (`sldu` upper, `sldl` lower). */
function chamberSeats(district, others, level) {
  const side = level === 'sldu' ? 'upper' : 'lower';
  const seats = [{ chamber: district.state[side], district: district.location.districts[level] }];
  for (const o of others) if (o.level === level) seats.push({ chamber: o.body.state[side], district: o.body.location.districts[level] });
  return seats;
}

/** A district code that never wraps at its hyphen ("TX-37"), via a word joiner after it. */
const noBreak = (key) => key.replace(/-/g, '-\u2060');

function Hero({ hero }) {
  const h = hero && typeof hero === 'object' ? hero : {};
  return (
    <section className="title-sec">
      <p className="lbl">{h.label ?? 'Endorsed Candidates'}</p>
      {h.title ? (
        <h1>{h.title}</h1>
      ) : (
        <h1>Where We&rsquo;re <span style={{ color: '#F0D060' }}>Fighting</span></h1>
      )}
      <p>
        {h.body ??
          'Our endorsed candidates are running in congressional districts across America. We’re on the ground organizing, producing content, and pushing them across the finish line. Click any district to see the current representative.'}
      </p>
    </section>
  );
}

/** Current members of Congress for the visitor: their House member, then their senators. */
function congressMembers(district, others = []) {
  return [
    ...houseSeats(district, others).map((s) => s.house.member),
    ...district.federal.senate.map((s) => s.member),
  ].filter(Boolean);
}

/** Everyone whose sponsored bills the Bills section lists. */
function representedBy(district, others = []) {
  const legislators = [...chamberSeats(district, others, 'sldu'), ...chamberSeats(district, others, 'sldl')].flatMap((s) => s.chamber.legislators);
  return [
    ...congressMembers(district, others).map((m) => ({ kind: 'member', id: m.bioguideId, name: m.name })),
    ...legislators.map((l) => ({ kind: 'state_legislator', id: l.id, name: l.name })),
  ];
}

/**
 * `/` and `/district/:key`. With a location (the signed-in user's, else the one saved in this browser) and the
 * `myDistrict` flag on: the regional map and everyone who represents the visitor. Otherwise, and for deep links:
 * the national Explore map with the endorsed-race carousel, as the legacy page had it.
 */
export default function HomePage() {
  const { key: deepKey } = useParams();
  const deepType = deepKey ? boundaryTypeOfKey(deepKey) : null;
  const config = useConfig();
  const { isEnabled, settings } = config;
  const flagOn = !config.loading && isEnabled('myDistrict');
  const signup = !config.loading && isEnabled('signup');
  const session = useSession({ enabled: signup });
  const version = settings['boundaries.version'];

  const [saved, setSaved] = useState(null);
  const [savedChecked, setSavedChecked] = useState(false);
  const [needsConfirm, setNeedsConfirm] = useState(false);
  const [promptDismissed, setPromptDismissed] = useState(false);
  const [district, setDistrict] = useState(null);
  const [others, setOthers] = useState([]);
  const [startWithAddress, setStartWithAddress] = useState(false);
  const [lastZip, setLastZip] = useState(null);
  const [mode, setMode] = useState(deepType ? 'explore' : 'personal');
  const [focus, setFocus] = useState(deepType ? { type: deepType, key: deepKey, seq: 0 } : null);
  const [endorsed, setEndorsed] = useState([]);
  const [loadingEndorsed, setLoadingEndorsed] = useState(true);
  const [settledUrl, setSettledUrl] = useState(null);
  const focusSeq = useRef(0);
  // The location saved in this browser, read once without waiting for the config: while it is being re-resolved the
  // page keeps its personal layout instead of showing the hero and then swapping it out (a large layout shift).
  const [peek] = useState(() => (deepType ? null : peekSavedLocation()));

  const user = signup ? session.user : null;
  const userHasLocation = Boolean(user?.state);
  const sessionSettled = !signup || !session.loading;

  // The browser's saved location (anonymous visitors), re-resolved when the boundaries changed.
  useEffect(() => {
    if (config.loading || !flagOn || !sessionSettled || userHasLocation) {
      if (!config.loading && sessionSettled) setSavedChecked(true);
      return;
    }
    let active = true;
    refreshSavedLocation(version).then(({ location, needsConfirm: confirm }) => {
      if (!active) return;
      setSaved(hasDistricts(location) ? location : null);
      setNeedsConfirm(confirm);
      setSavedChecked(true);
    });
    return () => {
      active = false;
    };
  }, [config.loading, flagOn, sessionSettled, userHasLocation, version]);

  // Everything that represents the visitor.
  const source = userHasLocation ? 'user' : saved ? 'saved' : null;
  const requestUrl = flagOn && source ? myDistrictUrl(source === 'saved' ? saved : null) : null;
  const otherUrls = source === 'saved' && flagOn ? otherDistrictUrls(saved) : [];
  const othersKey = otherUrls.map((o) => o.url).join(' ');
  useEffect(() => {
    if (!requestUrl) {
      setDistrict(null);
      setOthers([]);
      return;
    }
    let active = true;
    // The other districts of a split zip; one that fails to load is left out.
    const loadOthers = Promise.all(otherUrls.map((o) => api(o.url).then((body) => ({ ...o, body }), () => null)));
    Promise.all([api(requestUrl), loadOthers]).then(
      ([body, more]) => {
        if (!active) return;
        setDistrict(body);
        setOthers(more.filter(Boolean));
        setSettledUrl(requestUrl);
      },
      (err) => {
        if (!active) return;
        setDistrict(null);
        setSettledUrl(requestUrl);
        if (err.code === 'unknown_boundary' && source === 'saved') {
          clearLocation();
          setSaved(null);
          setNeedsConfirm(true);
        }
      },
    );
    return () => {
      active = false;
    };
  }, [requestUrl, othersKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const hasLocation = Boolean(district);
  // Still finding out whether this visitor has a location we can show.
  const locationPending =
    !hasLocation &&
    !deepKey &&
    (userHasLocation || hasDistricts(peek)) &&
    (config.loading || !sessionSettled || (flagOn && (!savedChecked || (requestUrl != null && settledUrl !== requestUrl))));
  const effectiveMode = hasLocation ? mode : locationPending ? 'personal' : 'explore';

  // Endorsements (carousel and the endorsed panel) for Explore.
  useEffect(() => {
    loadEndorsements()
      .catch(() => [])
      .then((cards) => {
        setEndorsed(cards);
        setLoadingEndorsed(false);
      });
  }, []);

  const endorsedByKey = useMemo(() => new Map(endorsed.map((c) => [c.distKey, c])), [endorsed]);
  const panels = useDistrictPanel({ endorsedByKey });

  // A deep link opens its district's panel once the endorsements are known (an endorsed seat opens EndorsedView).
  const openedDeepLink = useRef(null);
  useEffect(() => {
    if (!deepType || loadingEndorsed || openedDeepLink.current === deepKey) return;
    openedDeepLink.current = deepKey;
    setMode('explore');
    setFocus({ type: deepType, key: deepKey, seq: ++focusSeq.current });
    panels.open(deepType, deepKey);
  }, [deepKey, deepType, loadingEndorsed]); // eslint-disable-line react-hooks/exhaustive-deps

  function handleCard(card) {
    setMode('explore');
    setFocus({ type: 'cd', key: card.distKey, seq: ++focusSeq.current });
    panels.openCard(card);
  }

  function changeLocation({ address = false } = {}) {
    setLastZip(address ? (saved?.zip ?? null) : null);
    clearLocation();
    setStartWithAddress(address);
    setSaved(null);
    setDistrict(null);
    setOthers([]);
    setNeedsConfirm(false);
    setPromptDismissed(false);
    setMode('personal');
  }

  const loc = district?.location;
  const districts = loc?.districts ?? {};
  const personal = useMemo(
    () =>
      loc
        ? {
            state: loc.state,
            version,
            keys: Object.fromEntries(LEVELS.map((l) => [l, loc.districts[l]?.key ?? null])),
          }
        : null,
    [loc, version],
  );
  const houseKeys = district ? houseSeats(district, others).map((s) => s.house.distKey).filter(Boolean) : [];
  const peekCds = peek ? (peek.keys?.cd ? [peek.keys.cd] : (peek.alternates?.cd ?? []).map((a) => a.key)) : [];
  const place = loc
    ? [districts.county?.name, houseKeys.length ? houseKeys.map(noBreak).join(', ') : loc.stateName].filter(Boolean).join(' · ')
    : peek
      ? [peek.names?.county, peekCds.join(', ')].filter(Boolean).join(' · ')
      : null;
  // A zip-only location shows every district the zip touches; an address narrows it to the visitor's own.
  const zipOnly = source === 'saved' && saved?.precision === 'zip';
  const showPrompt = flagOn && savedChecked && !locationPending && !hasLocation && !userHasLocation && !deepKey && !promptDismissed;
  // Until we know whether the prompt shows, hold its place (phones put it below the map), so it doesn't push the page.
  const promptUndecided =
    !showPrompt && !locationPending && !hasLocation && !userHasLocation && !deepKey && !promptDismissed &&
    (config.loading || !sessionSettled || !savedChecked);
  // A signed-in user's stored districts can outlive a boundary reload: the API drops them and says so.
  const userReconfirm = Boolean(user?.needsReconfirm || (source === 'user' && district?.location?.needsReconfirm));
  const reconfirm = (needsConfirm || userReconfirm) && flagOn;
  // "Enter your street address" at the bottom of the page: bring the address form into view.
  const promptRef = useRef(null);
  useEffect(() => {
    if (showPrompt && startWithAddress) promptRef.current?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  }, [showPrompt, startWithAddress]);
  const ready = !config.loading;

  return (
    <div className="em-page hm-page">
      <div className="em-page-inner">
        <SiteHeader />
      </div>

      <main id="main">

      {reconfirm && (
        <div className="hm-banner" role="status">
          District maps changed. Please confirm your location.
          {userReconfirm && <> <Link to="/account#location">Confirm</Link></>}
        </div>
      )}

      {hasLocation || locationPending ? (
        <div className="em-page-inner hm-place">
          <p>
            <span className="hm-place-name">{place || '\u00a0'}</span>
            {user ? (
              <Link className="loc-link" to="/account#location">Change location</Link>
            ) : (
              <button type="button" className="loc-link" onClick={() => changeLocation()}>Change location</button>
            )}
          </p>
          {(signup || config.loading) && !user && (
            <Link className="hm-join" to="/join">Get updates for your district &mdash; Join</Link>
          )}
        </div>
      ) : (
        !deepKey && (
          <div className="em-page-inner">
            <Hero hero={settings['home.hero']} />
          </div>
        )
      )}

      <div className={`hm-map${hasLocation || locationPending ? ' hm-map-personal' : ''}`}>
        {/* A fixed-size box, so the map arriving late can't move what's around it. */}
        <div className="hm-map-area">
        {ready && (
          <Suspense fallback={<div className="map-loading">Loading map&hellip;</div>}>
            <AfiMap
              mode={effectiveMode}
              onModeChange={(m) => {
                setMode(m);
                if (m === 'personal') setFocus(null);
              }}
              personal={personal}
              tiles={settings['map.tiles'] ?? null}
              basemap={settings['map.basemap'] ?? null}
              focus={focus}
              onSelect={({ type, key, name }) => panels.open(type, key, name)}
            />
          </Suspense>
        )}
        </div>
        {promptUndecided && <div className="hm-prompt hm-prompt-pending" aria-hidden="true" />}
        {showPrompt && (
          <div className="hm-prompt" ref={promptRef}>
            <button type="button" className="hm-prompt-close" aria-label="Dismiss" onClick={() => setPromptDismissed(true)}>&times;</button>
            <p className="hm-prompt-title">See who represents you</p>
            <LocationPrompt
              version={version}
              splitPicker={false}
              startWithAddress={startWithAddress}
              initialZip={lastZip ?? undefined}
              onResolved={(l) => {
                if (hasDistricts(l)) {
                  setSaved(l);
                  setNeedsConfirm(false);
                  setMode('personal');
                }
              }}
            />
          </div>
        )}
      </div>

      <div className="em-page-inner">
        {effectiveMode === 'explore' && (
          <div className="map-wrap hm-carousel">
            <CandidateCarousel cards={endorsed} loading={loadingEndorsed} activeCard={panels.activeKey} onCardClick={handleCard} />
          </div>
        )}

        {/* Holds the sections' space so the footer doesn't show and then get pushed down. */}
        {locationPending && <div className="hm-sections hm-sections-pending" aria-busy="true" />}
        {hasLocation && (
          <div className="hm-sections">
            <RepresentativeSection seats={houseSeats(district, others)} />
            <SenatorsSection senate={district.federal.senate} senateEndorsements={district.federal.senateEndorsements} stateName={loc.stateName} />
            <StateLegislatorsSection
              state={district.state}
              districts={districts}
              upperSeats={chamberSeats(district, others, 'sldu')}
              lowerSeats={chamberSeats(district, others, 'sldl')}
              unicameral={UNICAMERAL_STATES.includes(loc.state)}
              stateCode={loc.state}
            />
            <PrecinctSection districts={districts} />
            <LocalOfficialsSection officials={district.local.officials} contactEmail={settings['contact.localOfficialsEmail']} />
            <UpcomingElectionsSection elections={district.elections} stateName={loc.stateName} />
            <BillsSection state={loc.state} people={representedBy(district, others)} />
            <LobbyingSection members={congressMembers(district, others)} />
            {zipOnly && (
              <p className="hm-zip-note">
                These are all the districts that include ZIP code {saved.zip}, so some may not be yours. For more accurate
                results,{' '}
                <button type="button" className="loc-link" onClick={() => changeLocation({ address: true })}>
                  enter your street address
                </button>
                .
              </p>
            )}
          </div>
        )}
        </div>
      </main>

      <div className="em-page-inner">
        <footer className="pg-ft">
          <p>&copy; 2026 America First Index &middot; <a href="/">americafirstindex.us</a></p>
        </footer>
      </div>

      {panels.panel}
    </div>
  );
}

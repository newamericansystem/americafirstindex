import { useEffect, useState } from 'react';
import { fetchSponsoredLegislation, finalColorBucket } from '../../data/congress';
import { FinalProgress, RING_COLORS, Spinner, formatDate } from '../../components/districts/CandidateView';

/** Small inline sparkline of `final` across rating periods (no chart library). */
export function Sparkline({ history }) {
  const points = (history ?? []).filter((h) => h.final != null);
  if (points.length < 2) return null;
  const w = 120;
  const h = 32;
  const step = w / (points.length - 1);
  const y = (v) => h - 3 - v * (h - 6);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${(i * step).toFixed(1)},${y(p.final).toFixed(1)}`).join(' ');
  const last = points.at(-1);
  const color = RING_COLORS[finalColorBucket(last.final) ?? 'orange'];
  const label = `Grade history: ${points.map((p) => `${p.periodLabel} ${Math.round(p.final * 100)}%`).join(', ')}`;
  return (
    <svg className="hm-spark" width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label}>
      <path d={d} fill="none" stroke={color} strokeWidth="2" strokeLinejoin="round" />
      {points.map((p, i) => (
        <circle key={i} cx={i * step} cy={y(p.final)} r={i === points.length - 1 ? 3.5 : 2} fill={color} />
      ))}
    </svg>
  );
}

function Section({ id, title, children }) {
  return (
    <section className="hm-section" aria-labelledby={`hm-${id}`}>
      <h2 id={`hm-${id}`} className="hm-title">{title}</h2>
      {children}
    </section>
  );
}

const telHref = (phone) => `tel:${String(phone).replace(/[^\d+]/g, '')}`;

function Contact({ phone, phoneLabel = 'Call', websiteUrl, email }) {
  if (!phone && !websiteUrl && !email) return null;
  return (
    <div className="hm-actions">
      {phone && <a className="hm-btn" href={telHref(phone)}>{phoneLabel} {phone}</a>}
      {websiteUrl && <a className="hm-btn hm-btn-line" href={websiteUrl} target="_blank" rel="noopener noreferrer">Official website</a>}
      {email && <a className="hm-btn hm-btn-line" href={`mailto:${email}`}>Email</a>}
    </div>
  );
}

function Person({ imageUrl, name, meta, children, aside }) {
  return (
    <div className="hm-card">
      <div className="hm-card-head">
        {imageUrl ? <img className="hm-photo" src={imageUrl} alt={name} loading="lazy" /> : <div className="hm-photo hm-photo-empty" aria-hidden="true" />}
        <div className="hm-card-meta">
          {meta && <p className="cv-dist">{meta}</p>}
          <h3 className="hm-name">{name}</h3>
        </div>
        {aside}
      </div>
      {children}
    </div>
  );
}

function RecentBills({ bioguideId }) {
  const [state, setState] = useState({ loading: true, bills: [] });
  useEffect(() => {
    let active = true;
    fetchSponsoredLegislation(bioguideId, 5).then(
      (bills) => active && setState({ loading: false, bills }),
      () => active && setState({ loading: false, bills: [] }),
    );
    return () => {
      active = false;
    };
  }, [bioguideId]);
  return (
    <div className="cv-leg-section">
      <p className="cv-leg-title">Recent Legislation</p>
      {state.loading ? (
        <div className="cv-leg-loading"><Spinner /> <span>Loading bills&hellip;</span></div>
      ) : state.bills.length === 0 ? (
        <p className="cv-leg-empty">No sponsored legislation found.</p>
      ) : (
        <ul className="hm-bills">
          {state.bills.map((b, i) => (
            <li key={i}>
              <span className="cv-leg-num">{b.type} {b.number}</span>
              {b.introducedDate && <span className="cv-leg-date"> &middot; {formatDate(b.introducedDate)}</span>}
              <br />
              {b.url ? <a href={b.url} target="_blank" rel="noopener noreferrer">{b.title}</a> : b.title}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Grade({ rating }) {
  if (!rating || rating.final == null) return <p className="hm-muted hm-grade-none">Not yet graded</p>;
  return (
    <div className="hm-grade">
      <FinalProgress value={rating.final} />
      <Sparkline history={rating.history} />
      {rating.periodLabel && <p className="hm-muted">{rating.periodLabel}</p>}
    </div>
  );
}

function EndorsedCard({ e }) {
  return (
    <Person
      imageUrl={e.imageUrl}
      name={e.name}
      meta={[e.role ?? 'Endorsed candidate', e.party].filter(Boolean).join(' · ')}
      aside={e.status && <div className={`mp-badge ${e.status === 'won' ? 'won' : 'act'}`}>{e.status === 'won' ? '✓ Won Primary' : '● Active Race'}</div>}
    >
      {e.bio && <p className="cv-bio">{e.bio}</p>}
      <div className="hm-actions">
        {e.websiteUrl && <a className="hm-btn hm-btn-line" href={e.websiteUrl} target="_blank" rel="noopener noreferrer">Campaign website</a>}
        {e.donateUrl && <a className="hm-btn" href={e.donateUrl} target="_blank" rel="noopener noreferrer">Donate</a>}
        {e.volunteerUrl && <a className="hm-btn hm-btn-line" href={e.volunteerUrl} target="_blank" rel="noopener noreferrer">Volunteer</a>}
      </div>
    </Person>
  );
}

function HouseSeat({ house, districtName }) {
  const m = house.member;
  return (
      <div className={house.endorsement ? 'hm-pair' : undefined}>
        {m ? (
          <Person
            imageUrl={m.imageUrl}
            name={m.name}
            meta={[house.distKey, m.party].filter(Boolean).join(' · ')}
            aside={<Grade rating={house.rating} />}
          >
            {house.endorsement && <p className="ev-col-label">Current Representative</p>}
            <Contact phone={m.phone} phoneLabel="Call" websiteUrl={m.officialUrl} />
            <RecentBills bioguideId={m.bioguideId} />
          </Person>
        ) : (
          <p className="hm-muted">{districtName ?? house.distKey ?? 'This seat'} is currently vacant.</p>
        )}
        {house.endorsement && (
          <div>
            <p className="ev-col-label">Endorsed Candidate</p>
            <EndorsedCard e={house.endorsement} />
          </div>
        )}
      </div>
  );
}

/** `seats`: `[{ house, districtName }]`, more than one when a zip spans several House districts. */
export function RepresentativeSection({ seats }) {
  return (
    <Section id="rep" title={seats.length > 1 ? 'Your U.S. Representatives' : 'Your U.S. Representative'}>
      {seats.length > 1 && <p className="hm-muted">Your zip code includes parts of {seats.length} House districts.</p>}
      <div className="hm-seats">
        {seats.map((s, i) => (
          <HouseSeat key={s.house.distKey ?? i} house={s.house} districtName={s.districtName} />
        ))}
      </div>
    </Section>
  );
}

export function SenatorsSection({ senate, senateEndorsements, stateName }) {
  return (
    <Section id="senate" title="Your Senators">
      <div className="hm-grid">
        {senate.map(({ member: m, rating }) => (
          <Person key={m.bioguideId} imageUrl={m.imageUrl} name={m.name} meta={[`U.S. Senator, ${stateName}`, m.party].filter(Boolean).join(' · ')} aside={<Grade rating={rating} />}>
            <Contact phone={m.phone} websiteUrl={m.officialUrl} />
          </Person>
        ))}
        {senate.length < 2 && <p className="hm-muted">One of {stateName}&rsquo;s Senate seats is vacant.</p>}
      </div>
      {senateEndorsements?.length > 0 && (
        <div className="hm-grid hm-endorsed">
          {senateEndorsements.map((e) => <EndorsedCard key={e.id} e={e} />)}
        </div>
      )}
    </Section>
  );
}

function Legislator({ chamber, title, district, missingText }) {
  if (!district) return <p className="hm-muted">{missingText}</p>;
  if (!chamber.legislators.length) {
    return <p className="hm-muted">We don&rsquo;t have the {title.toLowerCase()} for {district.name} yet.</p>;
  }
  return chamber.legislators.map((l) => (
    <Person key={l.id} imageUrl={l.imageUrl} name={l.name} meta={[`${title}, ${district.name}`, l.party].filter(Boolean).join(' · ')}>
      <Contact phone={l.phone} phoneLabel="Call the capitol" websiteUrl={l.websiteUrl} email={l.email} />
      {l.districtPhone && (
        <p className="hm-muted">
          District office: <a href={telHref(l.districtPhone)}>{l.districtPhone}</a>
        </p>
      )}
    </Person>
  ));
}

/**
 * `upperSeats` / `lowerSeats`: `[{ chamber, district }]`, more than one when a zip spans several districts of a
 * chamber. Without them, the one district in `state` and `districts` is shown.
 */
export function StateLegislatorsSection({ state, districts, unicameral, stateCode, upperSeats, lowerSeats }) {
  const needAddress = 'Add your street address to see this district.';
  const upper = upperSeats ?? [{ chamber: state.upper, district: districts.sldu }];
  const lower = lowerSeats ?? [{ chamber: state.lower, district: districts.sldl }];
  return (
    <Section id="state" title="Your State Legislators">
      <div className="hm-grid">
        {upper.map((s, i) => (
          <Legislator key={s.district?.key ?? `u${i}`} chamber={s.chamber} title="State Senator" district={s.district} missingText={needAddress} />
        ))}
        {!unicameral &&
          lower.map((s, i) => (
            <Legislator key={s.district?.key ?? `l${i}`} chamber={s.chamber} title="State Representative" district={s.district} missingText={needAddress} />
          ))}
      </div>
      {stateCode === 'NH' && districts.sldl && (
        <p className="hm-muted hm-nh-floterial">
          New Hampshire also elects floterial representatives, who share a seat across several House districts. They are
          coming soon.
        </p>
      )}
      {state.endorsements?.length > 0 && (
        <>
          <h3 className="hm-subtitle">Endorsed in your state</h3>
          <div className="hm-grid">{state.endorsements.map((e) => <EndorsedCard key={e.id} e={e} />)}</div>
        </>
      )}
    </Section>
  );
}

export function PrecinctSection({ districts }) {
  const vtd = districts.vtd;
  return (
    <Section id="precinct" title="Your Precinct">
      {vtd ? (
        <div className="hm-card">
          <h3 className="hm-name">{vtd.name}</h3>
          {districts.county && <p>{districts.county.name}</p>}
          {/2020/.test(vtd.vintage ?? '') ? (
            <p className="hm-muted">Precinct boundaries as of 2020; your county may have changed them.</p>
          ) : (
            vtd.vintage && <p className="hm-muted">Boundaries: {vtd.vintage}</p>
          )}
        </div>
      ) : (
        <p className="hm-muted">
          {districts.county ? `${districts.county.name}. ` : ''}Add your street address to see your precinct.
        </p>
      )}
    </Section>
  );
}

const CATEGORY_LABEL = { county: 'County', city: 'City', school_board: 'School board', judicial: 'Judicial', statewide: 'Statewide' };

export function LocalOfficialsSection({ officials, contactEmail }) {
  if (!officials.length) return null;
  return (
    <Section id="local" title="Local Officials">
      <ul className="hm-local">
        {officials.map((o) => (
          <li key={o.id} className="hm-local-item">
            {o.imageUrl && <img src={o.imageUrl} alt="" loading="lazy" />}
            <div>
              <p className="cv-dist">{[o.officeTitle, CATEGORY_LABEL[o.officeCategory]].filter(Boolean).join(' · ')}</p>
              <p className="hm-local-name">
                {o.websiteUrl ? <a href={o.websiteUrl} target="_blank" rel="noopener noreferrer">{o.name}</a> : o.name}
                {o.party && <span className="hm-muted"> &middot; {o.party}</span>}
              </p>
              {(o.termEnds || o.nextElectionDate) && (
                <p className="hm-muted">
                  {o.termEnds && <>Term ends {formatDate(o.termEnds)}</>}
                  {o.termEnds && o.nextElectionDate && ' · '}
                  {o.nextElectionDate && <>Next election {formatDate(o.nextElectionDate)}</>}
                </p>
              )}
            </div>
          </li>
        ))}
      </ul>
      {contactEmail && (
        <p className="hm-muted">
          <a href={`mailto:${contactEmail}?subject=${encodeURIComponent('Local officials')}`}>Know your local officials? Tell us</a>
        </p>
      )}
    </Section>
  );
}

const API_BASE = import.meta.env.VITE_API_BASE_URL ?? '';
const todayLocal = () => new Date().toLocaleDateString('en-CA');
const daysUntil = (ymd, today) => Math.round((Date.parse(`${ymd}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
const longDate = (ymd) =>
  new Date(`${ymd}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

function countdown(days) {
  // The API keeps an election listed until the day is over everywhere (Hawaii), so it can be yesterday here.
  if (days < 0) return 'Ended';
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `In ${days} days`;
}

function ElectionCard({ election, today, featured }) {
  const days = daysUntil(election.electionDate, today);
  return (
    <article className={`hm-card hm-election${featured ? ' hm-election-next' : ''}`}>
      <div className="hm-election-head">
        <div>
          <h3 className="hm-election-name">{election.name}</h3>
          <p className="hm-muted">{longDate(election.electionDate)}</p>
        </div>
        <p className="hm-election-countdown" aria-label={`${countdown(days)} until ${election.name}`}>
          {countdown(days)}
        </p>
      </div>
      {election.description && <p>{election.description}</p>}
      {featured && election.deadlines.length > 0 && (
        <ul className="hm-deadlines">
          {election.deadlines.map((d) => {
            const past = d.date < today;
            return (
              <li key={d.id} className={past ? 'hm-deadline-past' : undefined}>
                <span className="hm-deadline-date">{longDate(d.date)}</span>
                <span>
                  {d.label}
                  {d.timeNote && <span className="hm-muted"> · {d.timeNote}</span>}
                  {past && <span className="hm-sr"> (passed)</span>}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <p className="hm-election-links">
        <a href={`${API_BASE}/v1/elections/${election.id}.ics`} download>
          Add to calendar
        </a>
        <a href={election.voterInfoUrl} target="_blank" rel="noopener noreferrer">
          Official voter info
        </a>
      </p>
    </article>
  );
}

/** Next election with its deadlines and countdown, then any later ones. Dates come only from staff-published data. */
export function UpcomingElectionsSection({ elections, stateName }) {
  const today = todayLocal();
  const [next, ...later] = elections ?? [];
  return (
    <Section id="elections" title="Upcoming Elections">
      {!next ? (
        <p className="hm-muted">Election dates for {stateName} are coming soon.</p>
      ) : (
        <div className="hm-elections">
          <ElectionCard election={next} today={today} featured />
          {later.map((e) => (
            <ElectionCard key={e.id} election={e} today={today} />
          ))}
        </div>
      )}
    </Section>
  );
}

import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { formatDate } from '../../components/districts/CandidateView';
import { renderMarkdown } from '../../lib/markdown';

/** Becomes true once the element scrolls near the viewport (immediately where IntersectionObserver is missing). */
function useNearViewport() {
  const ref = useRef(null);
  const [near, setNear] = useState(false);
  useEffect(() => {
    if (near) return;
    if (typeof IntersectionObserver === 'undefined' || !ref.current) {
      setNear(true);
      return;
    }
    const io = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && setNear(true), { rootMargin: '400px' });
    io.observe(ref.current);
    return () => io.disconnect();
  }, [near]);
  return [ref, near];
}

/** Fetches `url` once `enabled`; `{ status: 'idle' | 'loading' | 'done' | 'failed', data }`. */
function useLazyJson(url, enabled) {
  const [state, setState] = useState({ status: 'idle', data: null });
  useEffect(() => {
    if (!enabled || !url) return;
    let active = true;
    setState({ status: 'loading', data: null });
    api(url).then(
      (data) => active && setState({ status: 'done', data }),
      () => active && setState({ status: 'failed', data: null }),
    );
    return () => {
      active = false;
    };
  }, [url, enabled]);
  return state;
}

const money = (n) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: n % 1 ? 2 : 0 });

/** The organization's own position on a tracked bill. */
const POSITION_LABEL = { support: 'We support', oppose: 'We oppose', watching: 'Watching' };

function BillLine({ bill }) {
  return (
    <>
      <p className="hm-bill-head">
        <span className="cv-leg-num">{bill.identifier}</span>
        {bill.jurisdiction !== 'us' && <span className="hm-muted"> &middot; {bill.jurisdiction.toUpperCase()} {bill.session}</span>}
      </p>
      <p className="hm-bill-title">
        {bill.url ? (
          <a href={bill.url} target="_blank" rel="noopener noreferrer">{bill.title}</a>
        ) : (
          bill.title
        )}
      </p>
      {bill.latestAction && (
        <p className="hm-muted">
          Latest action{bill.latestAction.date && <> ({formatDate(bill.latestAction.date)})</>}: {bill.latestAction.text ?? '—'}
        </p>
      )}
    </>
  );
}

function TrackedList({ items }) {
  if (!items.length) return <p className="hm-muted">Bills we&rsquo;re tracking for your area, with our positions, are coming soon.</p>;
  return (
    <ul className="hm-billlist">
      {items.map((t) => (
        <li key={t.id} className="hm-card hm-bill">
          {t.position && <span className={`hm-position hm-position-${t.position}`}>{POSITION_LABEL[t.position]}</span>}
          <BillLine bill={t.bill} />
          <div className="hm-bill-summary" dangerouslySetInnerHTML={{ __html: renderMarkdown(t.summary) }} />
        </li>
      ))}
    </ul>
  );
}

function SponsoredList({ items, names }) {
  if (!items.length) return <p className="hm-muted">No bills from your representatives had action in the last 120 days.</p>;
  return (
    <ul className="hm-billlist">
      {items.map(({ bill, sponsors }) => (
        <li key={bill.id} className="hm-card hm-bill">
          <BillLine bill={bill} />
          <p className="hm-muted">
            {sponsors
              .map((s) => `${s.role === 'sponsor' ? 'Sponsored' : 'Cosponsored'} by ${names[s.personId] ?? 'your representative'}`)
              .join('; ')}
          </p>
        </li>
      ))}
    </ul>
  );
}

/**
 * "Bills": loads `/v1/legislation` when scrolled into view. Tabs for bills we track and bills the visitor's
 * representatives sponsored. Hidden when the request fails.
 */
export function BillsSection({ state, people }) {
  const [ref, near] = useNearViewport();
  const members = people.filter((p) => p.kind === 'member').map((p) => p.id);
  const legislators = people.filter((p) => p.kind === 'state_legislator').map((p) => p.id);
  const q = new URLSearchParams({ state });
  if (members.length) q.set('members', members.join(','));
  if (legislators.length) q.set('legislators', legislators.join(','));
  const { status, data } = useLazyJson(`/v1/legislation?${q}`, near);
  const [tab, setTab] = useState('tracked');

  if (status === 'failed') return null;
  const names = Object.fromEntries(people.map((p) => [p.id, p.name]));
  const tracked = data ? [...data.tracked.federal, ...data.tracked.state] : [];
  const sponsored = data ? [...data.sponsored.federal, ...data.sponsored.state] : [];
  const tabs = [
    ['tracked', 'Tracked by us', tracked.length],
    ['sponsored', 'Sponsored by your representatives', sponsored.length],
  ];

  return (
    <section ref={ref} className="hm-section" aria-labelledby="hm-bills">
      <h2 id="hm-bills" className="hm-title">Bills</h2>
      {status !== 'done' ? (
        <p className="hm-muted" aria-busy="true">Loading bills&hellip;</p>
      ) : (
        <>
          <div className="hm-tabs" role="tablist" aria-label="Bills">
            {tabs.map(([id, label, n]) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={`hm-bills-tab-${id}`}
                aria-selected={tab === id}
                aria-controls={`hm-bills-panel-${id}`}
                className={`hm-tab${tab === id ? ' hm-tab-on' : ''}`}
                onClick={() => setTab(id)}
              >
                {label} ({n})
              </button>
            ))}
          </div>
          <div role="tabpanel" id={`hm-bills-panel-${tab}`} aria-labelledby={`hm-bills-tab-${tab}`}>
            {tab === 'tracked' ? <TrackedList items={tracked} /> : <SponsoredList items={sponsored} names={names} />}
          </div>
        </>
      )}
    </section>
  );
}

export const LOBBYING_FOOTER =
  'Source: U.S. Senate Lobbying Disclosure Act filings (LD-203 and LD-2). ' +
  'Lobbying reports do not state whether an organization supports or opposes an issue.';

function MemberLobbying({ member, data }) {
  return (
    <details className="hm-card hm-lobby">
      <summary>
        <span className="hm-lobby-name">{member.name}</span>
        <span className="hm-muted">
          {money(data.totals.amount)} in reported contributions from lobbyists and lobbying organizations since {formatDate(data.since)}
        </span>
      </summary>
      <ol className="hm-lobby-list">
        {data.byRegistrant.map((r) => (
          <li key={r.registrant.id ?? r.registrant.name}>
            <p className="hm-lobby-reg">
              <strong>{r.registrant.name}</strong> &middot; {money(r.amount)}
              {r.clients.length > 0 && <span className="hm-muted"> &middot; clients include {r.clients.slice(0, 3).join(', ')}</span>}
            </p>
            <ul className="hm-lobby-contribs">
              {r.contributions.map((c) => (
                <li key={c.id}>
                  <a href={c.filingUrl} target="_blank" rel="noopener noreferrer">
                    {money(c.amount)}
                    {c.date && <> on {formatDate(c.date)}</>}
                  </a>
                  {c.payeeName && <span className="hm-muted"> to {c.payeeName}</span>}
                </li>
              ))}
            </ul>
            {r.issues.length > 0 && (
              <p className="hm-lobby-issues">
                Reported lobbying on:{' '}
                {r.issues.map((i, n) => (
                  <span key={i.code}>
                    {n > 0 && ', '}
                    {i.filings[0] ? (
                      <a href={i.filings[0]} target="_blank" rel="noopener noreferrer">{i.label} ({i.code})</a>
                    ) : (
                      `${i.label} (${i.code})`
                    )}
                    {i.bills.length > 0 && (
                      <>
                        {' — '}
                        {i.bills.map((b, k) => (
                          <span key={b.id}>
                            {k > 0 && ', '}
                            {b.url ? <a href={b.url} target="_blank" rel="noopener noreferrer">{b.identifier}</a> : b.identifier}
                          </span>
                        ))}
                      </>
                    )}
                  </span>
                ))}
              </p>
            )}
          </li>
        ))}
      </ol>
    </details>
  );
}

function useMemberLobbying(members, enabled) {
  const [results, setResults] = useState(null);
  const key = members.map((m) => m.bioguideId).join(',');
  useEffect(() => {
    if (!enabled || !members.length) return;
    let active = true;
    Promise.all(
      members.map((m) =>
        api(`/v1/members/${m.bioguideId}/lobbying?years=2`).then(
          (data) => ({ member: m, data }),
          () => null,
        ),
      ),
    ).then((all) => active && setResults(all.filter((r) => r && r.data.byRegistrant.length > 0)));
    return () => {
      active = false;
    };
  }, [key, enabled]); // eslint-disable-line react-hooks/exhaustive-deps
  return results;
}

/**
 * "Lobbying": for each member of Congress, LD-203 contributions matched to them (approved matches only) and the
 * issues the contributing organizations reported lobbying on. Loaded when scrolled into view; hidden when nothing
 * is reported or the requests fail.
 */
export function LobbyingSection({ members }) {
  const [ref, near] = useNearViewport();
  const results = useMemberLobbying(members, near);
  if (!members.length || (results && results.length === 0)) return null;
  return (
    <section ref={ref} className="hm-section" aria-labelledby="hm-lobbying">
      <h2 id="hm-lobbying" className="hm-title">Lobbying</h2>
      {!results ? (
        <p className="hm-muted" aria-busy="true">Loading lobbying reports&hellip;</p>
      ) : (
        <>
          {results.map(({ member, data }) => <MemberLobbying key={member.bioguideId} member={member} data={data} />)}
          <p className="hm-muted hm-lobby-footer">{LOBBYING_FOOTER}</p>
        </>
      )}
    </section>
  );
}

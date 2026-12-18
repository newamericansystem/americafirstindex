import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { BillsSection, LOBBYING_FOOTER, LobbyingSection } from './BillsAndLobbying';

const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const bill = (id, identifier, extra = {}) => ({
  id,
  jurisdiction: id.slice(0, 2),
  session: '119',
  identifier,
  title: `Title of ${identifier}`,
  subjects: [],
  introducedDate: null,
  latestAction: { text: 'Referred to committee', date: '2026-11-02' },
  url: `https://www.congress.gov/${id}`,
  ...extra,
});

const legislation = {
  tracked: {
    federal: [{ id: 't1', summary: 'Ends **catch and release**.', position: 'support', issueTags: ['immigration'], bill: bill('us-119-hr-2', 'H.R. 2') }],
    state: [{ id: 't2', summary: 'Property tax relief.<script>alert(1)</script>', position: null, issueTags: [], bill: bill('tx-89R-HB 5', 'HB 5', { session: '89R' }) }],
  },
  sponsored: {
    federal: [{ bill: bill('us-119-s-9', 'S. 9'), sponsors: [{ personKind: 'member', personId: 'C000001', role: 'cosponsor' }] }],
    state: [],
  },
};

const lobbying = {
  bioguideId: 'D000001',
  since: '2024-12-18',
  totals: { amount: 3500, filings: 2 },
  byRegistrant: [
    {
      registrant: { id: 1, name: 'ACME STRATEGIES' },
      amount: 3500,
      clients: ['WIDGET CORP'],
      contributions: [{ id: 'c1', date: '2026-03-01', amount: 3500, payeeName: 'Doe for Congress', filingUrl: 'https://lda.gov/filings/public/contribution/c1/print/' }],
      issues: [
        { code: 'IMM', label: 'Immigration', descriptions: [], bills: [{ id: 'us-119-hr-2', identifier: 'H.R. 2', url: 'https://www.congress.gov/hr2' }], filings: ['https://lda.gov/f1'] },
        { code: 'TAX', label: 'Taxation/Internal Revenue Code', descriptions: [], bills: [], filings: [] },
      ],
    },
  ],
  sources: [],
  disclaimer: LOBBYING_FOOTER,
};

let fetchMock;
beforeEach(() => {
  fetchMock = vi.fn(async (url) => {
    const u = String(url);
    if (u.startsWith('/v1/legislation')) return json(legislation);
    if (u === '/v1/members/D000001/lobbying?years=2') return json(lobbying);
    if (u === '/v1/members/E000002/lobbying?years=2') return json({ ...lobbying, totals: { amount: 0, filings: 0 }, byRegistrant: [] });
    return json({ error: { code: 'unavailable' } }, 503);
  });
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const people = [
  { kind: 'member', id: 'C000001', name: 'Carl Congress' },
  { kind: 'state_legislator', id: 'ocd-person/11111111-1111-1111-1111-111111111111', name: 'Sally Senator' },
];

describe('BillsSection', () => {
  it('asks for the visitor’s representatives and shows tracked bills with summary and position', async () => {
    render(<BillsSection state="TX" people={people} />);
    expect(await screen.findByText('Title of H.R. 2')).toBeTruthy();
    const url = decodeURIComponent(fetchMock.mock.calls[0][0]);
    expect(url).toBe('/v1/legislation?state=TX&members=C000001&legislators=ocd-person/11111111-1111-1111-1111-111111111111');
    expect(screen.getByText('We support')).toBeTruthy();
    expect(screen.getByText('catch and release').tagName).toBe('STRONG');
    expect(document.querySelector('script')).toBeNull();
    expect(screen.getByRole('link', { name: 'Title of H.R. 2' }).getAttribute('href')).toBe('https://www.congress.gov/us-119-hr-2');
    expect(screen.getAllByText(/Latest action \(.*2026\): Referred to committee/)).toHaveLength(2);
  });

  it('switches to bills the representatives sponsored', async () => {
    render(<BillsSection state="TX" people={people} />);
    await userEvent.click(await screen.findByRole('tab', { name: /Sponsored by your representatives \(1\)/ }));
    expect(screen.getByText('Cosponsored by Carl Congress')).toBeTruthy();
    expect(screen.queryByText('Title of H.R. 2')).toBeNull();
  });

  it('is hidden when the request fails', async () => {
    fetchMock.mockImplementation(async () => json({}, 500));
    const { container } = render(<BillsSection state="TX" people={[]} />);
    await vi.waitFor(() => expect(container.innerHTML).toBe(''));
  });
});

describe('LobbyingSection', () => {
  it('shows matched contributions per member, collapsed, with lobbied-on issues and source links', async () => {
    render(<LobbyingSection members={[{ bioguideId: 'D000001', name: 'Jane Doe' }, { bioguideId: 'E000002', name: 'Ed Empty' }]} />);
    const details = (await screen.findByText('Jane Doe')).closest('details');
    expect(details.open).toBe(false);
    expect(screen.queryByText('Ed Empty')).toBeNull(); // nothing reported
    const body = within(details);
    expect(body.getByText(/\$3,500 in reported contributions/)).toBeTruthy();
    expect(body.getByRole('link', { name: /\$3,500 on/ }).getAttribute('href')).toBe('https://lda.gov/filings/public/contribution/c1/print/');
    expect(details.textContent).toContain('Reported lobbying on: Immigration (IMM) — H.R. 2, Taxation/Internal Revenue Code (TAX)');
    expect(screen.getByText(LOBBYING_FOOTER)).toBeTruthy();
  });

  it('never says a lobbying organization supports or opposes anything', async () => {
    const { container } = render(<LobbyingSection members={[{ bioguideId: 'D000001', name: 'Jane Doe' }]} />);
    await screen.findByText('Jane Doe');
    const text = container.textContent.replace(LOBBYING_FOOTER, '');
    expect(text).not.toMatch(/support|oppos/i);
  });

  it('is hidden when no member has reports or the requests fail', async () => {
    const { container } = render(<LobbyingSection members={[{ bioguideId: 'E000002', name: 'Ed Empty' }, { bioguideId: 'F000003', name: 'Fay Fail' }]} />);
    await vi.waitFor(() => expect(container.innerHTML).toBe(''));
  });
});

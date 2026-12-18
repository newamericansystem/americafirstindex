import { afterAll, beforeEach, describe, expect, inject, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { strToU8, zipSync } from 'fflate';
import { billSponsors, bills, createDb, stateLegislators, syncCursors, trackedBills } from '@afi/db';
import { OpenStatesClient, parseSessionZip, sessionsToKeep, syncStateBills, refreshStateBill, type ApiBill, type Logger } from '../src/index.ts';

const { pool, db } = createDb(inject('databaseUrl'), { max: 2 });
afterAll(() => pool.end());
const silent: Logger = { info() {}, warn() {}, error() {} };

const SPONSOR = 'ocd-person/aaaa';
const OTHER = 'ocd-person/bbbb';

beforeEach(async () => {
  await db.execute(sql`TRUNCATE bills, sync_cursors, state_legislators CASCADE`);
  await db.insert(stateLegislators).values({ id: SPONSOR, state: 'TX', chamber: 'lower', district: '1', name: 'Ann Author' });
});

const sessions = [
  { identifier: '89R', classification: 'primary', start_date: '2025-01-14', downloads: [{ data_type: 'csv', url: 'https://data.openstates.test/TX_89R.zip' }] },
  { identifier: '891', classification: 'special', start_date: '2025-07-21' },
  { identifier: '88R', classification: 'primary', start_date: '2023-01-10' },
  { identifier: '87R', classification: 'primary', start_date: '2021-01-12' },
];

const apiBill = (identifier: string, session = '89R', extra: Partial<ApiBill> = {}): ApiBill => ({
  id: `ocd-bill/${identifier.replace(' ', '')}`,
  session,
  identifier,
  title: `An act ${identifier}`,
  subject: ['Taxation'],
  first_action_date: '2025-02-01',
  latest_action_date: '2025-05-02T00:00:00+00:00',
  latest_action_description: 'Signed by the Governor',
  sponsorships: [
    { name: 'Ann Author', primary: true, person: { id: SPONSOR } },
    { name: 'Unknown', primary: false, person: { id: OTHER } },
  ],
  sources: [{ url: `https://capitol.texas.gov/${identifier}` }],
  ...extra,
});

function sessionZip() {
  return zipSync({
    'TX/89R/TX_89R_bills.csv': strToU8(
      'id,identifier,title,classification,subject,session_identifier,jurisdiction,first_action_date,latest_action_date,latest_action_description\n' +
        'ocd-bill/1,HB 1,"General Appropriations, 2026-27",bill,"{Budget,Taxation}",89R,Texas,2025-01-20,2025-06-01,Effective\n' +
        'ocd-bill/2,SB 2,Border security,bill,,89R,Texas,2025-01-21,2025-04-01,Referred\n',
    ),
    'TX/89R/TX_89R_sponsorships.csv': strToU8(
      `id,name,entity_type,organization_id,person_id,bill_id,primary,classification\n1,Ann Author,person,,${SPONSOR},ocd-bill/1,True,primary\n2,Bo,person,,${OTHER},ocd-bill/2,True,primary\n`,
    ),
    'TX/89R/TX_89R_bill_sources.csv': strToU8('bill_id,url,note\nocd-bill/1,https://capitol.texas.gov/HB1,\n'),
  });
}

/** Fake Open States: sessions, the session zip and paged /bills. */
function fakeFetch({ zip = true, pages = [[apiBill('HB 9')]] as ApiBill[][] } = {}) {
  const calls: string[] = [];
  const impl = (async (input: string | URL, init?: RequestInit) => {
    const url = new URL(String(input));
    calls.push(`${url.pathname}${url.search}`);
    if (url.hostname === 'data.openstates.test') return zip ? new Response(sessionZip()) : new Response('no', { status: 404 });
    if ((init?.headers as Record<string, string>)['x-api-key'] !== 'k') return new Response('{}', { status: 401 });
    if (url.pathname.startsWith('/jurisdictions/')) return Response.json({ legislative_sessions: sessions });
    if (url.pathname === '/bills') {
      const page = Number(url.searchParams.get('page'));
      return Response.json({ results: pages[page - 1] ?? [], pagination: { max_page: pages.length } });
    }
    if (url.pathname.startsWith('/bills/')) return Response.json(apiBill('HB 77'));
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { impl, calls };
}

const client = (f: typeof fetch, maxRequests = 50) => new OpenStatesClient({ apiKey: 'k', fetch: f, perMinute: 6000, maxRequests });

describe('sessionsToKeep', () => {
  it('keeps the two latest regular sessions and newer special sessions', () => {
    expect(sessionsToKeep(sessions)).toEqual({ keep: ['891', '89R', '88R'], current: ['891', '89R'] });
  });
});

describe('parseSessionZip', () => {
  it('reads bills, sponsorships and sources', () => {
    const rows = parseSessionZip('TX', sessionZip(), new Date())!;
    expect(rows.map((r) => r.row.id)).toEqual(['tx-89R-HB 1', 'tx-89R-SB 2']);
    expect(rows[0]!.row).toMatchObject({ subjects: ['Budget', 'Taxation'], latestActionDate: '2025-06-01', url: 'https://capitol.texas.gov/HB1' });
    expect(rows[0]!.sponsors).toEqual([{ billId: 'tx-89R-HB 1', personId: SPONSOR, role: 'sponsor' }]);
  });

  it('refuses files without the expected columns', () => {
    expect(parseSessionZip('TX', zipSync({ 'x_bills.csv': strToU8('a,b\n1,2\n') }), new Date())).toBeNull();
  });
});

describe('syncStateBills', () => {
  it('backfills from the session CSV, then pages through updates, keeping only known sponsors', async () => {
    const { impl, calls } = fakeFetch();
    const first = await syncStateBills(db, client(impl), { log: silent, states: ['TX'], fetch: impl });
    // 891 has no download and no bills (API), 89R loads from its CSV.
    expect(first).toMatchObject({ states: 1, bills: 3, bulkLoaded: ['TX'], failedStates: [] });
    expect(calls.filter((c) => c.startsWith('/bills?'))).toEqual([expect.stringContaining('session=891')]);

    const second = await syncStateBills(db, client(impl), { log: silent, states: ['TX'], fetch: impl });
    expect(second.bills).toBe(1);
    expect(calls.findLast((c) => c.startsWith('/bills?'))).toContain('updated_since=');

    const sponsors = await db.select().from(billSponsors).orderBy(billSponsors.billId);
    expect(sponsors.map((s) => [s.billId, s.personKind, s.role])).toEqual([
      ['tx-89R-HB 1', 'state_legislator', 'sponsor'],
      ['tx-89R-HB 9', 'state_legislator', 'sponsor'],
    ]);
  });

  it('falls back to the API, resumes after the budget runs out, and drops old sessions except tracked bills', async () => {
    const now = new Date();
    await db.insert(bills).values([
      { id: 'tx-87R-HB 1', jurisdiction: 'tx', session: '87R', identifier: 'HB 1', title: 'Old', source: 'openstates', syncedAt: now },
      { id: 'tx-87R-HB 2', jurisdiction: 'tx', session: '87R', identifier: 'HB 2', title: 'Old tracked', source: 'openstates', syncedAt: now },
    ]);
    await db.insert(trackedBills).values({ billId: 'tx-87R-HB 2' });
    const { impl } = fakeFetch({ zip: false, pages: [[apiBill('HB 3')], [apiBill('HB 4')], [apiBill('HB 5')]] });

    // 1 sessions request + 2 bills pages, then the budget is gone.
    const first = await syncStateBills(db, client(impl, 3), { log: silent, states: ['TX'], fetch: impl });
    expect(first).toMatchObject({ budgetExhausted: true, removed: 1 });
    const [cursor] = await db.select().from(syncCursors).where(eq(syncCursors.name, 'openstates:tx'));
    expect(cursor!.value).toMatchObject({ backfillPage: 3, backfilled: [] });

    const second = await syncStateBills(db, client(impl, 10), { log: silent, states: ['TX'], fetch: impl });
    expect(second.budgetExhausted).toBe(false);
    const ids = (await db.select({ id: bills.id }).from(bills)).map((b) => b.id).sort();
    expect(ids).toEqual(['tx-87R-HB 2', 'tx-89R-HB 3', 'tx-89R-HB 4', 'tx-89R-HB 5']);
  });
});

describe('refreshStateBill', () => {
  it('fetches one bill by identifier', async () => {
    const { impl } = fakeFetch();
    expect(await refreshStateBill(db, client(impl), { state: 'TX', session: '89R', identifier: 'HB 77' })).toBe('tx-89R-HB 77');
    const [row] = await db.select().from(bills).where(eq(bills.id, 'tx-89R-HB 77'));
    expect(row).toMatchObject({ sourceId: 'ocd-bill/HB77', latestActionDate: '2025-05-02', url: 'https://capitol.texas.gov/HB 77' });
  });
});

import { afterAll, beforeEach, describe, expect, it, inject, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { createDb, ldaActivities, ldaContributions, memberCommittees, members, syncCursors } from '@afi/db';
import type { FecSource, LdaContributionReport, LdaFiling, LdaPage, LdaSource } from '../src/client.ts';
import { runMatching, syncLda, syncMemberCommittees, type Logger } from '../src/sync.ts';

const { pool, db } = createDb(inject('databaseUrl'), { max: 2 });
afterAll(() => pool.end());

const log: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

beforeEach(async () => {
  await db.execute(
    sql`TRUNCATE members, lda_activities, lda_contributions, lda_registrants, lda_clients, member_committees, sync_cursors CASCADE`,
  );
  await db.insert(members).values([
    { bioguideId: 'D000001', fullName: 'Jane Doe', firstName: 'Jane', lastName: 'Doe', state: 'TX', chamber: 'house', district: 1, distKey: 'TX-1' },
    { bioguideId: 'R000001', fullName: 'Robert Roe', firstName: 'Robert', lastName: 'Roe', state: 'WY', chamber: 'senate' },
  ]);
});

const filing = (uuid: string, posted: string, activities: LdaFiling['lobbying_activities']): LdaFiling => ({
  filing_uuid: uuid,
  filing_type: 'Q3',
  filing_year: 2025,
  filing_period: 'third_quarter',
  filing_document_url: `https://lda.gov/filings/public/filing/${uuid}/print/`,
  dt_posted: posted,
  registrant: { id: 10, name: 'ACME STRATEGIES' },
  client: { id: 20, name: 'WIDGET CORP' },
  lobbying_activities: activities,
});

const report = (uuid: string, posted: string, items: LdaContributionReport['contribution_items'], type = 'MM'): LdaContributionReport => ({
  filing_uuid: uuid,
  filing_type: type,
  filing_year: 2025,
  filing_period: 'mid_year',
  filing_document_url: `https://lda.gov/filings/public/contribution/${uuid}/print/`,
  dt_posted: posted,
  registrant: { id: 10, name: 'ACME STRATEGIES' },
  lobbyist: { id: 77 },
  contribution_items: items,
});

const item = (payee: string, honoree: string | null, amount = '1000.00') => ({
  contribution_type: 'feca',
  contributor_name: 'SELF',
  payee_name: payee,
  honoree_name: honoree,
  amount,
  date: '2025-03-01',
});

/** Pages of 2 for both kinds, recording each request. */
function fakeSource(filings: LdaFiling[], reports: LdaContributionReport[]) {
  const calls: string[] = [];
  const pageOf = <T extends { dt_posted: string | null }>(all: T[], postedAfter: string, page: number): LdaPage<T> => {
    const rows = all.filter((r) => r.dt_posted!.slice(0, 10) >= postedAfter);
    return { count: rows.length, next: rows.length > page * 2 ? 'more' : null, results: rows.slice((page - 1) * 2, page * 2) };
  };
  const source = {
    async page(kind: 'filings' | 'contributions', postedAfter: string, page: number) {
      calls.push(`${kind} ${postedAfter} ${page}`);
      return kind === 'filings' ? pageOf(filings, postedAfter, page) : pageOf(reports, postedAfter, page);
    },
  } as LdaSource;
  return { source, calls };
}

describe('syncLda', () => {
  it('stores activities with parsed bills, resumes across runs, and matches contributions', async () => {
    await db.insert(memberCommittees).values({
      bioguideId: 'D000001',
      fecCommitteeId: 'C001',
      name: 'Jane Doe for Congress',
      normalizedName: 'JANE DOE FOR CONGRESS',
    });
    const filings = [
      filing('f1', '2025-10-01T10:00:00-04:00', [
        { general_issue_code: 'IMM', description: 'H.R. 2, border security' },
        { general_issue_code: 'TAX', description: 'Tax extenders' },
      ]),
      filing('f2', '2025-10-02T10:00:00-04:00', [{ general_issue_code: 'IMM', description: null }]),
      filing('f3', '2025-10-03T10:00:00-04:00', [{ general_issue_code: 'BUD', description: 'S. 7 appropriations' }]),
    ];
    const reports = [
      report('c1', '2025-07-20T10:00:00-04:00', [item('Jane Doe for Congress Inc', 'Jane Doe'), item('Roe for Wyoming', 'Senator Robert Roe', '500')]),
    ];
    const { source, calls } = fakeSource(filings, reports);
    const now = new Date('2025-12-01T00:00:00Z');

    const first = await syncLda(db, source, { log, now, maxRequests: 2 });
    expect(first.contributions).toMatchObject({ complete: true, stored: 2, postedAfter: '2024-01-01' });
    expect(first.filings).toMatchObject({ complete: false, pages: 1 });

    const second = await syncLda(db, source, { log, now, maxRequests: 10 });
    expect(second.filings).toMatchObject({ complete: true, pages: 1 });
    expect(calls).toContain('filings 2024-01-01 2'); // resumed at page 2

    const activities = await db.select().from(ldaActivities).orderBy(ldaActivities.filingUuid, ldaActivities.itemIndex);
    expect(activities.map((a) => [a.filingUuid, a.issueCode, a.billIds])).toEqual([
      ['f1', 'IMM', ['us-119-hr-2']],
      ['f1', 'TAX', null],
      ['f2', 'IMM', null],
      ['f3', 'BUD', ['us-119-s-7']],
    ]);

    const contributions = await db.select().from(ldaContributions).orderBy(ldaContributions.itemIndex);
    expect(contributions.map((c) => [c.bioguideId, c.matchMethod, c.matchStatus])).toEqual([
      ['D000001', 'committee_exact', 'approved'],
      ['R000001', 'honoree_exact', 'suggested'],
    ]);

    // Caught up: the next run starts a day before the newest report.
    const [cursor] = await db.select().from(syncCursors).where(eq(syncCursors.name, 'lda:filings'));
    expect(cursor!.value).toEqual({ postedAfter: '2025-10-02', page: 1, maxPosted: null });
  });

  it('keeps staff decisions and marks amended reports as superseded', async () => {
    const original = report('c1', '2025-07-20T10:00:00-04:00', [item('Roe for Wyoming', 'Robert Roe')]);
    const { source } = fakeSource([], [original]);
    await syncLda(db, source, { log, now: new Date('2025-12-01Z') });
    await db.update(ldaContributions).set({ matchStatus: 'rejected', matchMethod: 'staff', bioguideId: null });

    const amendment = report('c2', '2025-08-01T10:00:00-04:00', [item('Roe for Wyoming', 'Robert Roe', '750')], 'MA');
    const again = fakeSource([], [original, amendment]);
    await db.delete(syncCursors);
    await syncLda(db, again.source, { log, now: new Date('2025-12-01Z') });

    const rows = await db.select().from(ldaContributions).orderBy(ldaContributions.filingUuid);
    expect(rows.map((r) => [r.filingUuid, r.superseded, r.matchStatus])).toEqual([
      ['c1', true, 'rejected'],
      ['c2', false, 'suggested'],
    ]);
  });
});

describe('runMatching', () => {
  it('upgrades a suggestion once the committee is known and leaves ambiguous names alone', async () => {
    await db.insert(members).values({ bioguideId: 'D000002', fullName: 'Jane Doe', firstName: 'Jane', lastName: 'Doe', state: 'CA', chamber: 'house', district: 2, distKey: 'CA-2' });
    await db.insert(ldaContributions).values([
      { filingUuid: 'x', itemIndex: 0, contributorName: 'SELF', payeeName: 'Doe Victory', honoreeName: 'Jane Doe', amount: '10', filingUrl: 'https://lda.gov/x' },
    ]);
    expect(await runMatching(db)).toMatchObject({ checked: 1, approved: 0, suggested: 0 });
    let [row] = await db.select().from(ldaContributions);
    expect(row!.matchStatus).toBe('unmatched'); // two current members are named Jane Doe

    await db.insert(memberCommittees).values({ bioguideId: 'D000002', fecCommitteeId: 'C9', name: 'Doe Victory', normalizedName: 'DOE VICTORY' });
    await runMatching(db);
    [row] = await db.select().from(ldaContributions);
    expect(row).toMatchObject({ bioguideId: 'D000002', matchMethod: 'committee_exact', matchStatus: 'approved' });
  });
});

describe('syncMemberCommittees', () => {
  it('maps FEC candidates to members, stores nicknames and reports coverage', async () => {
    const fec: FecSource = {
      committees: vi.fn(async (filter: string, ids: string[]) =>
        filter === 'candidate_id'
          ? [{ committee_id: 'C001', name: 'Jane Doe for Congress', designation: 'P', candidate_ids: ids.filter((i) => i === 'H0TX01') }]
          : [{ committee_id: 'C002', name: 'Roe PAC', designation: 'U', sponsor_candidate_ids: ['S0WY00'] }],
      ),
    };
    const result = await syncMemberCommittees(db, fec, {
      log,
      legislators: [
        { id: { bioguide: 'D000001', fec: ['H0TX01'] }, name: { first: 'Jane', last: 'Doe' } },
        { id: { bioguide: 'R000001', fec: ['S0WY00'] }, name: { first: 'Robert', last: 'Roe', nickname: 'Bob' } },
        { id: { bioguide: 'Z000001', fec: ['H0ZZ00'] }, name: { first: 'Not', last: 'Stored' } },
      ],
    });
    expect(result).toMatchObject({ members: 2, withFecIds: 2, committees: 2, membersWithCommittee: 2, coverage: 100 });
    const rows = await db.select().from(memberCommittees).orderBy(memberCommittees.fecCommitteeId);
    expect(rows.map((r) => [r.bioguideId, r.normalizedName, r.designation])).toEqual([
      ['D000001', 'JANE DOE FOR CONGRESS', 'P'],
      ['R000001', 'ROE PAC', 'D'],
    ]);
    const [roe] = await db.select().from(members).where(eq(members.bioguideId, 'R000001'));
    expect(roe!.nickname).toBe('Bob');
  });
});

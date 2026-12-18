import { afterAll, beforeEach, describe, expect, it, inject, vi } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { billSponsors, bills, createDb, members } from '@afi/db';
import { refreshFederalBill, refreshMemberBills, syncMemberBills, syncMembers, type CongressSource, type Logger } from '../src/store.ts';
import { fixture, listMember } from './fixtures.ts';

const { pool, db } = createDb(inject('databaseUrl'), { max: 2 });
afterAll(() => pool.end());

beforeEach(async () => {
  await db.execute(sql`TRUNCATE members, bills CASCADE`);
});

const log: Logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

const details: Record<string, any> = {
  L000595: fixture('member-L000595'),
  L000575: fixture('member-L000575'),
  H001096: fixture('member-H001096'),
};

function source(list: any[], overrides: Partial<CongressSource> = {}): CongressSource {
  return {
    async *listCurrentMembers() {
      yield* list;
    },
    getMember: async (id) => details[id] ?? null,
    getSponsoredLegislation: async () => fixture('sponsored-legislation-G000594').sponsoredLegislation,
    ...overrides,
  };
}

const allListed = () => fixture('member-list').members as any[];
const current = async () =>
  (await db.select({ id: members.bioguideId }).from(members).where(eq(members.isCurrent, true)))
    .map((r) => r.id)
    .sort();

describe('syncMembers', () => {
  it('upserts the list and refreshes details', async () => {
    const result = await syncMembers(db, source(allListed()), { log, minSeenToRetire: 1 });
    expect(result).toMatchObject({ seen: 10, upserted: 10, retired: 0, detailsRefreshed: 3 });
    expect(result.errors).toBe(7); // the other members have no detail fixture

    const [letlow] = await db.select().from(members).where(eq(members.bioguideId, 'L000595'));
    expect(letlow).toMatchObject({
      fullName: 'Julia Letlow',
      distKey: 'LA-5',
      chamber: 'house',
      isCurrent: true,
      phone: '(202) 225-8490',
      officialUrl: 'https://letlow.house.gov',
    });
    expect(letlow!.detailSyncedAt).toBeInstanceOf(Date);
    expect(letlow!.raw).toMatchObject({ name: 'Letlow, Julia' });
  });

  it('retires unseen members only when the run looks complete', async () => {
    await syncMembers(db, source(allListed()), { log, minSeenToRetire: 1, detailBatch: 0 });
    const withoutLetlow = allListed().filter((m) => m.bioguideId !== 'L000595');

    const partial = await syncMembers(db, source(withoutLetlow), { log, minSeenToRetire: 500, detailBatch: 0 });
    expect(partial).toMatchObject({ retired: 0, retireSkipped: true });
    expect(await current()).toContain('L000595');

    const complete = await syncMembers(db, source(withoutLetlow), { log, minSeenToRetire: 5, detailBatch: 0 });
    expect(complete).toMatchObject({ retired: 1, retireSkipped: false });
    expect(await current()).not.toContain('L000595');
  });

  it('hands a seat to a new member without violating the one-per-seat index', async () => {
    await syncMembers(db, source(allListed()), { log, minSeenToRetire: 1, detailBatch: 0 });
    const successor = { ...listMember('L000595'), bioguideId: 'N000001', name: 'Newcomer, Nora' };
    const list = [...allListed().filter((m) => m.bioguideId !== 'L000595'), successor];

    // Even with retirement skipped, the previous holder must give up the seat.
    await syncMembers(db, source(list), { log, minSeenToRetire: 500, detailBatch: 0 });
    const holders = await db
      .select({ id: members.bioguideId, isCurrent: members.isCurrent })
      .from(members)
      .where(eq(members.distKey, 'LA-5'));
    expect(holders.sort((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: 'L000595', isCurrent: false },
      { id: 'N000001', isCurrent: true },
    ]);
  });

  it('keeps the later term start when two members claim one seat', async () => {
    const letlow = listMember('L000595');
    const special = {
      ...letlow,
      bioguideId: 'S999999',
      name: 'Special, Sam',
      terms: { item: [{ chamber: 'House of Representatives', startYear: 2026 }] },
    };
    await syncMembers(db, source([letlow, special]), { log, minSeenToRetire: 1, detailBatch: 0 });
    expect(await current()).toEqual(['S999999']);
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('two current members'), expect.anything());
  });

  it('fails without retiring anyone when the list request fails', async () => {
    await syncMembers(db, source(allListed()), { log, minSeenToRetire: 1, detailBatch: 0 });
    const broken = source([], {
      async *listCurrentMembers() {
        throw new Error('Congress.gov returned 403 for /v3/member');
      },
    });
    await expect(syncMembers(db, broken, { log, minSeenToRetire: 1 })).rejects.toThrow('403');
    expect(await current()).toHaveLength(10);
  });
});

describe('member bills', () => {
  it('upserts sponsored and cosponsored bills and stamps billsSyncedAt', async () => {
    await syncMembers(db, source(allListed()), { log, minSeenToRetire: 1, detailBatch: 0 });
    const withCosponsored = source([], {
      getCosponsoredLegislation: async () => [
        { congress: 119, type: 'HR', number: '42', title: 'A cosponsored bill', introducedDate: '2026-01-05', latestAction: { actionDate: '2026-01-06', text: 'Referred.' } },
        { congress: 119, amendmentNumber: '7' }, // amendments have no bill number and are skipped
      ],
    });
    expect(await refreshMemberBills(db, withCosponsored, 'L000595')).toBe(4);
    expect(await refreshMemberBills(db, withCosponsored, 'L000595')).toBe(4); // idempotent

    const sponsors = await db.select().from(billSponsors).where(eq(billSponsors.personId, 'L000595'));
    expect(sponsors).toHaveLength(4);
    expect(sponsors.filter((s) => s.role === 'cosponsor').map((s) => s.billId)).toEqual(['us-119-hr-42']);
    const [bill] = await db.select().from(bills).where(eq(bills.id, 'us-119-hr-7593'));
    expect(bill).toMatchObject({
      jurisdiction: 'us',
      session: '119',
      identifier: 'H.R. 7593',
      introducedDate: '2026-02-17',
      source: 'congress',
      url: 'https://www.congress.gov/bill/119th-congress/house-bill/7593',
    });
    const [m] = await db.select().from(members).where(eq(members.bioguideId, 'L000595'));
    expect(m!.billsSyncedAt).toBeInstanceOf(Date);
  });

  it('refreshes one bill with its policy area and known sponsors', async () => {
    await syncMembers(db, source(allListed()), { log, minSeenToRetire: 1, detailBatch: 0 });
    const client = source([], {
      getBill: async (congress, type, number) =>
        number === '9'
          ? {
              congress,
              type: type.toUpperCase(),
              number,
              title: 'Border Act',
              introducedDate: '2025-03-01',
              latestAction: { actionDate: '2025-04-01', text: 'Passed House.' },
              policyArea: { name: 'Immigration' },
              sponsors: [{ bioguideId: 'L000595' }, { bioguideId: 'Z999999' }],
            }
          : null,
    });
    expect(await refreshFederalBill(db, client, { congress: 119, billType: 'HR', billNumber: '9' })).toBe(true);
    expect(await refreshFederalBill(db, client, { congress: 119, billType: 'HR', billNumber: '10' })).toBe(false);
    const [bill] = await db.select().from(bills).where(eq(bills.id, 'us-119-hr-9'));
    expect(bill).toMatchObject({ subjects: ['Immigration'], latestActionText: 'Passed House.' });
    const sponsors = await db.select().from(billSponsors).where(eq(billSponsors.billId, 'us-119-hr-9'));
    expect(sponsors.map((s) => s.personId)).toEqual(['L000595']); // unknown members are not stored
  });

  it('syncs the least recently synced current members and counts failures', async () => {
    await syncMembers(db, source(allListed()), { log, minSeenToRetire: 1, detailBatch: 0 });
    const flaky = source([], {
      getSponsoredLegislation: async (id) => {
        if (id === 'L000575') throw new Error('boom');
        return fixture('sponsored-legislation-G000594').sponsoredLegislation;
      },
    });
    await refreshMemberBills(db, flaky, 'L000595');
    const result = await syncMemberBills(db, flaky, { log, batch: 9 });
    expect(result).toEqual({ members: 8, bills: 24, errors: 1 });
    const [letlow] = await db.select().from(members).where(eq(members.bioguideId, 'L000595'));
    expect(letlow!.billsSyncedAt).not.toBeNull();
  });
});

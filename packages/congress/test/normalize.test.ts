import { describe, expect, it } from 'vitest';
import {
  congressGovBillUrl,
  normalizeBill,
  normalizeListMember,
  normalizeMemberDetail,
  NormalizeError,
  parseName,
  toUsps,
} from '../src/normalize.ts';
import { fixture, listMember } from './fixtures.ts';

describe('parseName', () => {
  it.each([
    ['Letlow, Julia', 'Julia Letlow'],
    ['Hageman, Harriet M.', 'Harriet M. Hageman'],
    ['King, Angus S., Jr.', 'Angus S. King Jr.'],
    ['Cher', 'Cher'],
    ['', ''],
  ])('%s → %s', (raw, expected) => expect(parseName(raw)).toBe(expected));
});

describe('toUsps', () => {
  it.each([
    ['Texas', 'TX'],
    ['tx', 'TX'],
    ['District of Columbia', 'DC'],
    ['Puerto Rico', 'PR'],
    ['Northern Mariana Islands', 'MP'],
    ['Atlantis', null],
    ['ZZ', null],
  ])('%s → %s', (raw, expected) => expect(toUsps(raw)).toBe(expected));
});

describe('normalizeListMember', () => {
  it('normalizes a House member with a district', () => {
    expect(normalizeListMember(listMember('L000595'))).toEqual({
      bioguideId: 'L000595',
      fullName: 'Julia Letlow',
      party: 'Republican',
      state: 'LA',
      district: 5,
      distKey: 'LA-5',
      chamber: 'house',
      imageUrl: 'https://www.congress.gov/img/member/l000595_200.jpg',
      termStartYear: 2021,
      congressGovUrl: 'https://www.congress.gov/member/julia-letlow/L000595',
    });
  });

  it('treats a missing district as at-large (1)', () => {
    expect(normalizeListMember(listMember('H001096'))).toMatchObject({ state: 'WY', district: 1, distKey: 'WY-1' });
  });

  it('uses the latest term for the chamber (House → Senate move)', () => {
    expect(normalizeListMember(listMember('H001082'))).toMatchObject({
      chamber: 'senate',
      state: 'OK',
      district: null,
      distKey: null,
      termStartYear: 2026,
    });
  });

  it('stores delegates with their USPS code but no map key', () => {
    const dc = normalizeListMember(listMember('N000147'));
    expect(dc).toMatchObject({ state: 'DC', chamber: 'house', district: 1, distKey: null });
    const pr = normalizeListMember(fixture('member-list').members.find((m: any) => m.state === 'Puerto Rico'));
    expect(pr).toMatchObject({ state: 'PR', distKey: null });
  });

  it('handles name suffixes and accents in the profile URL', () => {
    expect(normalizeListMember(listMember('K000383'))).toMatchObject({
      fullName: 'Angus S. King Jr.',
      congressGovUrl: 'https://www.congress.gov/member/angus-s-king-jr/K000383',
    });
    const pr = normalizeListMember(fixture('member-list').members.find((m: any) => m.state === 'Puerto Rico'));
    expect(pr.congressGovUrl).toMatch(/\/member\/pablo-jose-hernandez\//);
  });

  it('rejects unknown states and chambers', () => {
    expect(() => normalizeListMember({ ...listMember('L000595'), state: 'Atlantis' })).toThrow(NormalizeError);
    expect(() => normalizeListMember({ ...listMember('L000595'), terms: { item: [] } })).toThrow(NormalizeError);
  });

  it('normalizes every member in the captured list page', () => {
    for (const raw of fixture('member-list').members) expect(() => normalizeListMember(raw)).not.toThrow();
  });
});

describe('normalizeMemberDetail', () => {
  it('fills contact details for a House member', () => {
    expect(normalizeMemberDetail(fixture('member-L000595'))).toMatchObject({
      bioguideId: 'L000595',
      fullName: 'Julia Letlow',
      firstName: 'Julia',
      lastName: 'Letlow',
      state: 'LA',
      district: 5,
      distKey: 'LA-5',
      chamber: 'house',
      officialUrl: 'https://letlow.house.gov',
      phone: '(202) 225-8490',
      officeAddress: '142 Cannon House Office Building, Washington, DC 20515',
      isCurrent: true,
    });
  });

  it('keeps the Senate address as given', () => {
    expect(normalizeMemberDetail(fixture('member-L000575'))).toMatchObject({
      chamber: 'senate',
      district: null,
      officeAddress: '731 Hart Senate Office Building, Washington, DC 20510',
    });
  });

  it('handles at-large members and former members', () => {
    expect(normalizeMemberDetail(fixture('member-H001096'))).toMatchObject({ distKey: 'WY-1', isCurrent: true });
    expect(normalizeMemberDetail(fixture('member-G000594'))).toMatchObject({
      fullName: 'Tony Gonzales',
      distKey: 'TX-23',
      isCurrent: false,
      phone: null,
      officeAddress: null,
    });
  });
});

describe('normalizeBill', () => {
  it('maps a sponsored bill and builds the public congress.gov URL', () => {
    const [first] = fixture('sponsored-legislation-G000594').sponsoredLegislation;
    expect(normalizeBill(first)).toEqual({
      congress: 119,
      billType: 'HR',
      billNumber: '7593',
      title: 'Reserve Forces Travel Fairness Act',
      introducedDate: '2026-02-17',
      latestActionText: 'Referred to the House Committee on Armed Services.',
      latestActionDate: '2026-02-17',
      url: 'https://www.congress.gov/bill/119th-congress/house-bill/7593',
    });
  });

  it('skips amendments', () => {
    expect(normalizeBill({ congress: 119, amendmentNumber: '12', type: null, number: null })).toBeNull();
  });

  it.each([
    [121, 'S', '5', 'https://www.congress.gov/bill/121st-congress/senate-bill/5'],
    [112, 'HJRES', '3', 'https://www.congress.gov/bill/112th-congress/house-joint-resolution/3'],
    [122, 'SRES', '9', 'https://www.congress.gov/bill/122nd-congress/senate-resolution/9'],
    [119, 'XX', '1', null],
  ])('bill URL %s %s %s', (congress, type, number, expected) =>
    expect(congressGovBillUrl(congress, type, number)).toBe(expected),
  );
});

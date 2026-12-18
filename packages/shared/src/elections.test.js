import { describe, expect, it } from 'vitest';
import { addDays, daysBetween, electionAppliesTo, isYmd, localDateHour } from './elections.js';
import { ElectionCreate, parseElectionCsv } from './schemas/elections.js';

describe('election date helpers', () => {
  it('validates and does arithmetic on calendar dates', () => {
    expect(isYmd('2028-02-29')).toBe(true);
    expect(isYmd('2027-02-29')).toBe(false);
    expect(isYmd('2027-2-1')).toBe(false);
    expect(addDays('2027-02-27', 3)).toBe('2027-03-02');
    expect(addDays('2027-01-01', -1)).toBe('2026-12-31');
    expect(daysBetween('2027-03-01', '2027-03-15')).toBe(14);
  });

  it('computes local date and hour across DST', () => {
    expect(localDateHour('America/Chicago', new Date('2027-01-29T15:00:00Z'))).toEqual({ date: '2027-01-29', hour: 9 });
    expect(localDateHour('America/Chicago', new Date('2027-07-29T14:00:00Z'))).toEqual({ date: '2027-07-29', hour: 9 });
    expect(localDateHour('America/Los_Angeles', new Date('2027-01-30T05:30:00Z'))).toEqual({ date: '2027-01-29', hour: 21 });
    expect(localDateHour('America/New_York', new Date('2027-01-29T05:00:00Z')).hour).toBe(0);
  });

  it('matches district-scoped elections by boundary key', () => {
    expect(electionAppliesTo({ scope: 'statewide' }, [])).toBe(true);
    expect(electionAppliesTo({ scope: 'districts', boundaryKeys: ['TX-18'] }, ['TX-18', null])).toBe(true);
    expect(electionAppliesTo({ scope: 'districts', boundaryKeys: ['TX-18'] }, ['TX-19'])).toBe(false);
  });
});

describe('election schemas', () => {
  it('defaults the cycle to the election year and uppercases state and keys', () => {
    const v = ElectionCreate.parse({ state: 'tx', name: 'X', kind: 'special', electionDate: '2027-05-01', scope: 'districts', boundaryKeys: ['tx-18', 'TX-18'] });
    expect(v).toMatchObject({ state: 'TX', cycle: 2027, boundaryKeys: ['TX-18'], deadlines: [] });
  });

  it('parses the import CSV, reporting bad rows by line', () => {
    const { elections, errors } = parseElectionCsv(
      [
        '\uFEFFstate,election_name,kind,election_date,cycle,deadline_kind,deadline_date,time_note,info_url,source_url',
        'TX,P,primary,2027-03-02,,registration,2027-02-01,"Postmarked by, or in person",,https://e.org',
        'TX,P,primary,2027-03-02,,election_day,2027-03-02,,,https://e.org',
        'ZZ,Q,primary,2027-03-02,,,,,,',
      ].join('\r\n'),
    );
    expect(elections).toHaveLength(1);
    expect(elections[0].deadlines).toEqual([
      { kind: 'registration', date: '2027-02-01', timeNote: 'Postmarked by, or in person', notes: null },
      { kind: 'election_day', date: '2027-03-02', timeNote: null, notes: null },
    ]);
    expect(errors).toEqual([{ line: 4, message: expect.stringContaining('Unknown state') }]);
    expect(parseElectionCsv('name\nx').errors[0].message).toContain('Missing column');
  });
});

import { describe, expect, it } from 'vitest';
import { LocalOfficialCreate, parseLocalOfficialsCsv } from './index.js';

const HEADER = 'state,county_fips,office_title,office_category,name,party,term_ends,next_election_date,website_url';

describe('LocalOfficialCreate', () => {
  it('accepts a county office and rejects a county from another state', () => {
    const ok = LocalOfficialCreate.parse({ state: 'tx', countyKey: '48453', officeTitle: 'Sheriff', officeCategory: 'county', name: 'A B' });
    expect(ok).toMatchObject({ state: 'TX', countyKey: '48453', sortOrder: 0 });
    const bad = LocalOfficialCreate.safeParse({ state: 'TX', countyKey: '56001', officeTitle: 'Sheriff', name: 'A B' });
    expect(bad.success).toBe(false);
  });
});

describe('parseLocalOfficialsCsv', () => {
  it('parses rows, expands three-digit county codes, and treats a blank county as statewide', () => {
    const csv = [
      HEADER,
      'TX,453,Sheriff,county,Sally Sheriff,Republican,2028-12-31,2028-11-07,https://example.org/sheriff',
      'TX,48453,"School Board Trustee, Place 3",school board,Tom Trustee,,,,',
      'TX,,Governor,,Gail Governor,Republican,2027-01-19,2026-11-03,',
    ].join('\n');
    const { rows, errors } = parseLocalOfficialsCsv(csv);
    expect(errors).toEqual([]);
    expect(rows.map((r) => [r.line, r.value.countyKey, r.value.officeTitle, r.value.officeCategory])).toEqual([
      [2, '48453', 'Sheriff', 'county'],
      [3, '48453', 'School Board Trustee, Place 3', 'school_board'],
      [4, null, 'Governor', 'statewide'],
    ]);
    expect(rows[0].value).toMatchObject({ termEnds: '2028-12-31', websiteUrl: 'https://example.org/sheriff', party: 'Republican' });
  });

  it('reports line errors', () => {
    const csv = [HEADER, 'TX,56001,Sheriff,county,A,,,,', 'TX,453,,county,B,,,,', 'TX,453,Judge,judicial,C,,31/12/2028,,'].join('\n');
    const { rows, errors } = parseLocalOfficialsCsv(csv);
    expect(rows).toEqual([]);
    expect(errors.map((e) => e.line)).toEqual([2, 3, 4]);
    expect(errors[0].message).toMatch(/not in TX/);
  });

  it('requires the key columns', () => {
    expect(parseLocalOfficialsCsv('state,name\nTX,A').errors).toEqual([{ line: 1, message: 'Missing required column "office_title"' }]);
  });
});

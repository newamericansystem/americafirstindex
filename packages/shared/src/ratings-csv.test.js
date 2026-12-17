import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseCsvLine, parseRatingsCsv } from './index.js';

const HEADER = 'District,Role,Immigration,Economy,Social,Foreign,Aggregate,Adjustment,Final';
const fixture = readFileSync(new URL('../test/fixtures/house.csv', import.meta.url), 'utf8');

describe('parseCsvLine', () => {
  it('splits on commas outside quotes and unescapes doubled quotes', () => {
    expect(parseCsvLine('a,"b, c","say ""hi""",')).toEqual(['a', 'b, c', 'say "hi"', '']);
  });
});

describe('parseRatingsCsv', () => {
  it('parses the real House ratings file without errors', () => {
    const { rows, errors, warnings } = parseRatingsCsv(fixture);
    expect(errors).toEqual([]);
    expect(warnings).toEqual([]);
    expect(rows).toHaveLength(219);
    expect(rows[0]).toEqual({
      line: 2,
      distKey: 'TX-26',
      role: 'ANCHOR — 100',
      immigration: 100,
      economy: 100,
      social: 100,
      foreign: 100,
      aggregate: 1,
      adjustment: null,
      final: 1,
    });
    expect(rows.find((r) => r.distKey === 'AZ-5')).toMatchObject({ final: 0.8675 });
    expect(rows.find((r) => r.distKey === 'TX-21')).toMatchObject({ role: 'FC, very AF' });
    expect(rows.find((r) => r.distKey === 'CA-22')).toMatchObject({ adjustment: 0.05, final: 0.5575 });
  });

  it('strips a BOM, accepts CRLF and case-insensitive headers, and skips blank lines', () => {
    const { rows, errors } = parseRatingsCsv(`\uFEFF district , FINAL\r\n\r\nWY-AL,0.5\r\n`);
    expect(errors).toEqual([]);
    expect(rows).toEqual([
      expect.objectContaining({ line: 3, distKey: 'WY-1', final: 0.5, role: null, immigration: null }),
    ]);
  });

  it('warns about unknown columns and ignores them', () => {
    const { rows, errors, warnings } = parseRatingsCsv('District,Final,Notes\nTX-1,0.4,hello');
    expect(errors).toEqual([]);
    expect(warnings).toEqual([{ line: 1, message: 'Unknown column "Notes" ignored' }]);
    expect(rows[0]).toMatchObject({ distKey: 'TX-1', final: 0.4 });
  });

  it('requires District and Final columns', () => {
    expect(parseRatingsCsv('District,Role\nTX-1,x').errors).toEqual([
      { line: 1, message: 'Missing required column "Final"' },
    ]);
    expect(parseRatingsCsv('').errors).toEqual([{ line: 1, message: 'File is empty' }]);
    expect(parseRatingsCsv(HEADER).errors).toEqual([{ line: 1, message: 'No rating rows found' }]);
  });

  it('treats blank and "-" values as missing', () => {
    const { rows, errors } = parseRatingsCsv(`${HEADER}\nTX-2,,,,,,-,,-`);
    expect(errors).toEqual([]);
    expect(rows[0]).toMatchObject({ role: null, immigration: null, aggregate: null, adjustment: null, final: null });
  });

  it('reports bad numbers, districts, duplicates, and column-count mismatches by line', () => {
    const text = [
      HEADER,
      'TX-1,ok,101,80,80,80,0.8,-,0.8',
      'TX-2,ok,8.5,80,80,80,0.8,-,0.8',
      'TX-3,ok,80,80,80,80,1.2,-,0.8',
      'TX-4,ok,80,80,80,80,0.8,abc,0x1',
      'ZZ-9,ok,80,80,80,80,0.8,-,0.8',
      'TX-5,ok,80,80,80,80,0.8,-,0.8',
      'TX-05,dupe,80,80,80,80,0.8,-,0.8',
      'TX-6,FC, very AF,80,80,80,80,0.8,-,0.8',
      'TX-7,fine,80,80,80,80,0.8,+0.05,0.85',
    ].join('\n');
    const { rows, errors } = parseRatingsCsv(text);
    expect(errors).toEqual([
      { line: 2, message: 'Immigration: 101 is outside 0–100' },
      { line: 3, message: 'Immigration: "8.5" is not a whole number' },
      { line: 4, message: 'Aggregate: 1.2 is outside 0–1' },
      { line: 5, message: 'Adjustment: "abc" is not a number' },
      { line: 5, message: 'Final: "0x1" is not a number' },
      { line: 6, message: 'Invalid district "ZZ-9"' },
      { line: 8, message: 'Duplicate district TX-5 (first on line 7)' },
      { line: 9, message: 'Expected 9 columns, found 10 (quote values that contain commas)' },
    ]);
    expect(rows.map((r) => r.distKey)).toEqual(['TX-5', 'TX-7']);
  });
});

describe('parseRatingsCsv (senate)', () => {
  it('keys rows by state and member and ignores a District column', () => {
    const { rows, errors, warnings } = parseRatingsCsv(
      'State,Member,District,Final\ntx,Ted Cruz,,0.9\nTX,"José Smith, Jr.",,0.45\n',
      { chamber: 'senate' },
    );
    expect(errors).toEqual([]);
    expect(warnings).toEqual([{ line: 1, message: 'Unknown column "District" ignored' }]);
    expect(rows.map((r) => [r.distKey, r.state, r.member, r.final])).toEqual([
      ['TX-S-ted-cruz', 'TX', 'Ted Cruz', 0.9],
      ['TX-S-jose-smith-jr', 'TX', 'José Smith, Jr.', 0.45],
    ]);
  });

  it('requires State and Member and rejects bad states and duplicates', () => {
    expect(parseRatingsCsv('District,Final\nTX-1,0.5\n', { chamber: 'senate' }).errors.map((e) => e.message)).toEqual([
      'Missing required column "State"',
      'Missing required column "Member"',
    ]);
    const { errors } = parseRatingsCsv('State,Member,Final\nZZ,A,0.5\nTX,,0.5\nTX,A B,0.5\nTX,a b,0.6\n', { chamber: 'senate' });
    expect(errors.map((e) => [e.line, e.message])).toEqual([
      [2, 'Invalid state "ZZ"'],
      [3, 'Member is required'],
      [5, 'Duplicate member TX-S-a-b (first on line 4)'],
    ]);
  });
});

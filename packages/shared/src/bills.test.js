import { describe, expect, it } from 'vitest';
import {
  congressForYear,
  federalBillId,
  federalBillIdentifier,
  parseBillReferences,
  parseFederalBillId,
  stateBillId,
} from './bills.js';
import { LDA_ISSUES, ldaIssueLabel } from './ldaIssues.js';

describe('bill ids', () => {
  it('maps years to Congresses', () => {
    expect(congressForYear(2025)).toBe(119);
    expect(congressForYear(2026)).toBe(119);
    expect(congressForYear(2027)).toBe(120);
    expect(congressForYear(2023)).toBe(118);
  });

  it('builds and parses federal ids', () => {
    expect(federalBillId(119, 'HR', '1234')).toBe('us-119-hr-1234');
    expect(federalBillIdentifier('hjres', 7)).toBe('H.J.Res. 7');
    expect(parseFederalBillId('us-119-sconres-3')).toEqual({ congress: 119, billType: 'SCONRES', billNumber: '3' });
    expect(parseFederalBillId('tx-89R-HB 5')).toBeNull();
    expect(stateBillId('TX', '89R', 'HB 5')).toBe('tx-89R-HB 5');
  });
});

describe('parseBillReferences', () => {
  it('finds the common spellings', () => {
    const text = 'Issues related to H.R. 1, H.R.4521, HR 815, S. 2226, S.J.Res. 7, H. Con. Res. 14 and H.Res.12.';
    expect(parseBillReferences(text, 2025)).toEqual([
      'us-119-hr-1',
      'us-119-hr-4521',
      'us-119-hr-815',
      'us-119-s-2226',
      'us-119-sjres-7',
      'us-119-hconres-14',
      'us-119-hres-12',
    ]);
  });

  it('uses the filing year for the Congress and removes duplicates', () => {
    expect(parseBillReferences('H.R. 5376, the Inflation Reduction Act; HR 5376', 2022)).toEqual(['us-117-hr-5376']);
  });

  it('ignores look-alikes', () => {
    const text = '26 U.S.C. 501, U.S. 1 corridor, Section 230, FY2026 NDAA, issues 5 and 6, S 12, Res. 4, H.R. 0';
    expect(parseBillReferences(text, 2025)).toEqual([]);
    expect(parseBillReferences(null, 2025)).toEqual([]);
  });
});

describe('LDA issues', () => {
  it('has the official list', () => {
    expect(Object.keys(LDA_ISSUES).length).toBeGreaterThanOrEqual(75);
    expect(ldaIssueLabel('IMM')).toBe('Immigration');
    expect(ldaIssueLabel('ZZZ')).toBe('ZZZ');
  });
});

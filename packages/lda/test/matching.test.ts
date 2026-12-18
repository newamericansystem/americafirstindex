import { describe, expect, it } from 'vitest';
import { buildMatchIndex, matchContribution, memberNameVariants, normalizeOrgName, normalizePersonName } from '../src/matching.ts';

describe('name normalization', () => {
  it('normalizes committee names', () => {
    expect(normalizeOrgName('Friends of Jane Doe, Inc.')).toBe('FRIENDS OF JANE DOE');
    expect(normalizeOrgName('  JANE DOE FOR CONGRESS  committee ')).toBe('JANE DOE FOR CONGRESS');
    expect(normalizeOrgName('The Prosperity PAC')).toBe('PROSPERITY PAC');
    expect(normalizeOrgName('Smith & Jones Victory Cmte')).toBe('SMITH AND JONES VICTORY');
    expect(normalizeOrgName(null)).toBe('');
  });

  it('normalizes people', () => {
    expect(normalizePersonName('Rep. Beto O’Rourke')).toBe('BETO OROURKE');
    expect(normalizePersonName('Senator John A. Smith, Jr.')).toBe('JOHN SMITH');
    expect(normalizePersonName('Hon. José Núñez')).toBe('JOSE NUNEZ');
  });

  it('builds member name variants', () => {
    expect(
      memberNameVariants({ bioguideId: 'S1', fullName: 'Robert A. Smith', firstName: 'Robert', lastName: 'Smith', nickname: 'Bob' }).sort(),
    ).toEqual(['BOB SMITH', 'ROBERT SMITH', 'SMITH BOB', 'SMITH ROBERT']);
  });
});

describe('matchContribution', () => {
  const index = buildMatchIndex(
    [
      { bioguideId: 'D000001', normalizedName: normalizeOrgName('Jane Doe for Congress') },
      { bioguideId: 'D000001', normalizedName: normalizeOrgName('Doe Leadership PAC') },
      { bioguideId: 'X000001', normalizedName: normalizeOrgName('Shared Victory Fund') },
      { bioguideId: 'X000002', normalizedName: normalizeOrgName('Shared Victory Fund') },
    ],
    [
      { bioguideId: 'D000001', fullName: 'Jane Doe', firstName: 'Jane', lastName: 'Doe', nickname: null },
      { bioguideId: 'S000001', fullName: 'John Smith', firstName: 'John', lastName: 'Smith', nickname: null },
      { bioguideId: 'S000002', fullName: 'John Smith', firstName: 'John', lastName: 'Smith', nickname: null },
      { bioguideId: 'R000001', fullName: 'Robert Roe', firstName: 'Robert', lastName: 'Roe', nickname: 'Bob' },
    ],
  );

  it('approves an exact committee match', () => {
    expect(matchContribution({ payeeName: 'JANE DOE FOR CONGRESS, INC.', honoreeName: 'Someone Else' }, index)).toEqual({
      bioguideId: 'D000001',
      matchMethod: 'committee_exact',
      matchStatus: 'approved',
    });
  });

  it('only suggests a unique honoree match', () => {
    expect(matchContribution({ payeeName: 'Unknown Committee', honoreeName: 'Rep. Bob Roe' }, index)).toEqual({
      bioguideId: 'R000001',
      matchMethod: 'honoree_exact',
      matchStatus: 'suggested',
    });
    expect(matchContribution({ payeeName: null, honoreeName: 'Roe, Robert' }, index)?.matchStatus).toBe('suggested');
  });

  it('leaves ambiguous and partial names unmatched', () => {
    expect(matchContribution({ payeeName: 'Smith for Senate', honoreeName: 'John Smith' }, index)).toBeNull();
    expect(matchContribution({ payeeName: 'Shared Victory Fund', honoreeName: null }, index)).toBeNull();
    expect(matchContribution({ payeeName: 'Friends of Jane', honoreeName: 'Doe' }, index)).toBeNull();
  });
});

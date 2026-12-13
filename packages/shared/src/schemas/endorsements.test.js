import { describe, expect, it } from 'vitest';
import { EndorsementCreate, EndorsementPatch, resolveSeat } from './index.js';

const base = { state: 'tx', electionCycle: 2026, candidateName: '  Jane Doe ' };

describe('EndorsementCreate', () => {
  it('derives state and district from a House distKey and applies defaults', () => {
    expect(EndorsementCreate.parse({ ...base, distKey: 'TX-05', bio: '' })).toEqual({
      ...base,
      candidateName: 'Jane Doe',
      officeLevel: 'us_house',
      state: 'TX',
      district: '5',
      distKey: 'TX-5',
      bio: null,
      raceStatus: 'active',
      sortOrder: 0,
    });
  });

  it('builds the House seat from state + district when distKey is omitted', () => {
    expect(EndorsementCreate.parse({ ...base, state: 'WY', district: 'AL' })).toMatchObject({ distKey: 'WY-1', district: '1' });
  });

  it.each([['TX-39'], ['DC-1'], [null]])('rejects House seat %s', (distKey) => {
    const result = EndorsementCreate.safeParse({ ...base, distKey });
    expect(result.success).toBe(false);
    expect(result.error.issues[0]).toMatchObject({ path: ['distKey'] });
  });

  it('drops the district for statewide offices and keeps it for state legislative ones', () => {
    expect(EndorsementCreate.parse({ ...base, officeLevel: 'us_senate', district: '5' })).toMatchObject({
      state: 'TX',
      district: null,
      distKey: null,
    });
    expect(EndorsementCreate.parse({ ...base, officeLevel: 'state_house', district: '121' })).toMatchObject({
      district: '121',
      distKey: null,
    });
  });

  it('validates URLs and rejects unknown fields', () => {
    expect(EndorsementCreate.safeParse({ ...base, distKey: 'TX-5', websiteUrl: 'javascript:alert(1)' }).success).toBe(false);
    expect(EndorsementCreate.parse({ ...base, distKey: 'TX-5', websiteUrl: ' ' }).websiteUrl).toBeNull();
    expect(EndorsementCreate.safeParse({ ...base, distKey: 'TX-5', status: 'published' }).success).toBe(false);
  });
});

describe('EndorsementPatch', () => {
  it('requires updatedAt and accepts partial changes', () => {
    expect(EndorsementPatch.safeParse({ bio: 'x' }).success).toBe(false);
    expect(EndorsementPatch.parse({ bio: 'x', updatedAt: '2026-01-01T00:00:00.000Z' })).toEqual({
      bio: 'x',
      updatedAt: '2026-01-01T00:00:00.000Z',
    });
  });
});

describe('resolveSeat', () => {
  it('reports a readable error', () => {
    expect(resolveSeat({ officeLevel: 'us_house', state: 'TX', distKey: 'TX-99' })).toEqual({
      error: expect.stringContaining('U.S. House district'),
    });
  });
});

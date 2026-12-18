import { describe, expect, it } from 'vitest';
import { LdaMatchAction, TrackedBillCreate, TrackedBillPatch } from './bills.js';

describe('tracked bill schemas', () => {
  it('defaults a new tracked bill to an empty draft', () => {
    expect(TrackedBillCreate.parse({ billId: 'us-119-hr-1' })).toEqual({ billId: 'us-119-hr-1', summary: '', position: null, issueTags: [], sortOrder: 0 });
  });

  it('accepts only known positions and tags', () => {
    expect(TrackedBillCreate.safeParse({ billId: 'tx-89R-HB 5', position: 'endorse' }).success).toBe(false);
    expect(TrackedBillCreate.safeParse({ billId: 'tx-89R-HB 5', issueTags: ['guns'] }).success).toBe(false);
    expect(TrackedBillPatch.parse({ position: '', issueTags: ['economy', 'economy'], updatedAt: '2026-01-01T00:00:00Z' })).toMatchObject({
      position: null,
      issueTags: ['economy'],
    });
    expect(TrackedBillPatch.safeParse({ summary: 'x' }).success).toBe(false); // updatedAt required
  });
});

describe('LdaMatchAction', () => {
  it('requires a member for assign', () => {
    expect(LdaMatchAction.safeParse({ action: 'assign', expectedStatus: 'unmatched' }).success).toBe(false);
    expect(LdaMatchAction.parse({ action: 'assign', bioguideId: 'd000001', expectedStatus: 'unmatched' }).bioguideId).toBe('D000001');
    expect(LdaMatchAction.safeParse({ action: 'approve' }).success).toBe(false);
  });
});

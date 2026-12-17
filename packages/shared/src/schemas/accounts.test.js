import { describe, expect, it } from 'vitest';
import { Email, MePatchBody, SignupBody } from './accounts.js';

const prefs = { electionReminders: true, actionAlerts: false, newsletter: false };

describe('account schemas', () => {
  it('normalizes emails', () => {
    expect(Email.parse('  Pat@Example.COM ')).toBe('pat@example.com');
    expect(Email.safeParse('not-an-email').success).toBe(false);
  });

  it('requires accepting the terms', () => {
    expect(SignupBody.safeParse({ email: 'a@b.co', zip: '78701', prefs, acceptTerms: false }).success).toBe(false);
    const ok = SignupBody.parse({ email: 'a@b.co', zip: '78701', prefs, acceptTerms: true, firstName: '  ' });
    expect(ok.firstName).toBeUndefined();
  });

  it('rejects unknown fields on PATCH /v1/me', () => {
    expect(MePatchBody.safeParse({ email: 'x@y.z' }).success).toBe(false);
    expect(MePatchBody.parse({ prefs: { newsletter: true } })).toEqual({ prefs: { newsletter: true } });
  });
});

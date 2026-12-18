import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { emailHash, signUnsubscribeToken, usableSecret, verifyUnsubscribeToken } from '../src/unsubscribe.ts';
import { reminderSubject } from '../src/templates/electionReminder.ts';

const SECRET = 's'.repeat(48);
const userId = '7f1f8a52-56f4-4f3a-9a4e-1d3c1b0c2a11';

describe('unsubscribe tokens', () => {
  it('round-trips', () => {
    const t = signUnsubscribeToken(SECRET, { userId, scope: 'election_reminders' });
    expect(verifyUnsubscribeToken(SECRET, t)).toEqual({ userId, scope: 'election_reminders' });
  });

  it('rejects tampering, other secrets and junk', () => {
    const t = signUnsubscribeToken(SECRET, { userId, scope: 'newsletter' });
    const [payload, sig] = t.split('.');
    const forged = Buffer.from(JSON.stringify({ u: userId, c: 'all', v: 1 })).toString('base64url');
    expect(verifyUnsubscribeToken(SECRET, `${forged}.${sig}`)).toBeNull();
    expect(verifyUnsubscribeToken(SECRET, `${payload}.${sig!.slice(0, -2)}AA`)).toBeNull();
    expect(verifyUnsubscribeToken('o'.repeat(48), t)).toBeNull();
    for (const junk of ['', 'abc', 'a.b.c', `${payload}.`, null, undefined]) expect(verifyUnsubscribeToken(SECRET, junk)).toBeNull();
  });

  it('rejects an unknown scope even when signed', () => {
    const payload = Buffer.from(JSON.stringify({ u: userId, c: 'everything', v: 1 })).toString('base64url');
    const sig = createHmac('sha256', SECRET).update(payload).digest('base64url');
    expect(verifyUnsubscribeToken(SECRET, `${payload}.${sig}`)).toBeNull();
  });

  it('hashes addresses like the API and refuses unresolved secrets', () => {
    expect(emailHash(' Pat@Example.com ')).toBe(emailHash('pat@example.com'));
    expect(usableSecret('@Microsoft.KeyVault(SecretUri=x)')).toBeNull();
    expect(usableSecret('short')).toBeNull();
    expect(usableSecret(SECRET)).toBe(SECRET);
  });
});

describe('reminderSubject', () => {
  it('reads naturally', () => {
    expect(reminderSubject('registration', 3, 'TX')).toBe('Voter registration closes in 3 days in Texas');
    expect(reminderSubject('early_voting_start', 0, 'TX')).toBe('Early voting starts today in Texas');
    expect(reminderSubject('election_day', 1, 'TX')).toBe('Election Day is tomorrow');
    expect(reminderSubject('absentee_request', 1, 'GA')).toBe('The deadline to request a mail ballot is tomorrow in Georgia');
  });
});

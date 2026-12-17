import { describe, expect, it } from 'vitest';
import { STATE_NAMES } from './districts.js';
import { STATE_TIMEZONE, stateTimezone } from './timezones.js';

describe('STATE_TIMEZONE', () => {
  it('covers every state and DC with a zone the runtime knows', () => {
    for (const state of Object.keys(STATE_NAMES)) {
      const zone = STATE_TIMEZONE[state];
      expect(zone, state).toBeTruthy();
      expect(() => new Intl.DateTimeFormat('en-US', { timeZone: zone })).not.toThrow();
    }
  });

  it('uses the most populous zone in split states', () => {
    expect(stateTimezone('TX')).toBe('America/Chicago');
    expect(stateTimezone('fl')).toBe('America/New_York');
    expect(stateTimezone('IN')).toBe('America/Indiana/Indianapolis');
    expect(stateTimezone(null)).toBeNull();
    expect(stateTimezone('ZZ')).toBeNull();
  });
});

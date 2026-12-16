import { describe, expect, it } from 'vitest';
import { boundaryKey, boundaryLevel, countyGeoid, normalizeCode } from './index.js';

describe('boundaryKey', () => {
  it('builds keys for every level', () => {
    expect(boundaryKey('state', 'tx', 'TX')).toBe('TX');
    expect(boundaryKey('cd', 'TX', '23')).toBe('TX-23');
    expect(boundaryKey('sldu', 'TX', '014')).toBe('TX-U-14');
    expect(boundaryKey('sldl', 'TX', '121')).toBe('TX-L-121');
    expect(boundaryKey('county', 'TX', '48453')).toBe('48453');
    expect(boundaryKey('vtd', 'TX', '0101', '453')).toBe('TX-V-48453-101');
    expect(boundaryKey('vtd', 'TX', '101', '48453')).toBe('TX-V-48453-101');
  });

  it('strips leading zeros from numeric codes only', () => {
    expect(boundaryKey('cd', 'AZ', '05')).toBe('AZ-5');
    expect(boundaryKey('sldl', 'NH', 'HI1')).toBe('NH-L-HI1');
    expect(boundaryKey('sldu', 'VT', 'chi')).toBe('VT-U-CHI');
    expect(boundaryKey('vtd', 'TX', '0001A', '48001')).toBe('TX-V-48001-0001A');
  });

  it('maps at-large congressional codes to district 1', () => {
    expect(boundaryKey('cd', 'WY', '00')).toBe('WY-1');
    expect(boundaryKey('cd', 'AK', '0')).toBe('AK-1');
    expect(boundaryKey('cd', 'DC', '98')).toBe('DC-1');
  });

  it("stores Nebraska's unicameral chamber as sldu", () => {
    expect(boundaryLevel('sldl', 'NE')).toBe('sldu');
    expect(boundaryLevel('sldl', 'TX')).toBe('sldl');
    expect(boundaryKey('sldl', 'NE', '012')).toBe('NE-U-12');
  });

  it('rejects input that cannot form a key', () => {
    expect(() => boundaryKey('cd', 'ZZ', '1')).toThrow(/Unknown state/);
    expect(() => boundaryKey('cd', 'TX', ' ')).toThrow(/Empty/);
    expect(() => boundaryKey('vtd', 'TX', '1', '06001')).toThrow(/not in TX/);
    expect(() => boundaryKey('vtd', 'TX', '1')).toThrow(/Invalid county/);
    expect(() => boundaryKey('ward', 'TX', '1')).toThrow(/Unknown boundary type/);
  });
});

describe('helpers', () => {
  it('normalizes codes', () => {
    expect(normalizeCode(' 007 ')).toBe('7');
    expect(normalizeCode('000')).toBe('0');
    expect(normalizeCode('a-1')).toBe('A-1');
  });

  it('builds county GEOIDs from 3- or 5-digit codes', () => {
    expect(countyGeoid('TX', '1')).toBe('48001');
    expect(countyGeoid('WY', 21)).toBe('56021');
    expect(countyGeoid('WY', '56021')).toBe('56021');
  });
});

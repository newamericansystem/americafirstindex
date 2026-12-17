import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import AddressFields, { normalizeState, readAddress } from './AddressFields';

afterEach(cleanup);

describe('normalizeState', () => {
  it('accepts codes and full names as AutoFill supplies them', () => {
    expect(normalizeState('tx')).toBe('TX');
    expect(normalizeState('Texas')).toBe('TX');
    expect(normalizeState(' new york ')).toBe('NY');
    expect(normalizeState('District of Columbia')).toBe('DC');
    expect(normalizeState('Atlantis')).toBeUndefined();
    expect(normalizeState('')).toBeUndefined();
  });
});

describe('AddressFields', () => {
  it('uses the names, ids, labels, and autocomplete tokens AutoFill looks for', () => {
    render(<form><AddressFields idPrefix="t" zip="78701" /></form>);
    const expected = [
      [/street address/i, 'address', 'address-line1'],
      [/^city$/i, 'city', 'address-level2'],
      [/^state$/i, 'state', 'address-level1'],
      [/^zip$/i, 'zip', 'postal-code'],
    ];
    for (const [label, name, token] of expected) {
      const input = screen.getByLabelText(label);
      expect(input.getAttribute('name')).toBe(name);
      expect(input.id).toBe(`t-${name}`);
      expect(input.getAttribute('autocomplete')).toBe(token);
    }
    // A full state name must fit.
    expect(Number(screen.getByLabelText(/^state$/i).getAttribute('maxlength'))).toBeGreaterThanOrEqual(20);
  });

  it('reads a filled form, trimming ZIP+4 and normalizing the state', () => {
    const { container } = render(<form><AddressFields idPrefix="t" /></form>);
    const form = container.querySelector('form');
    expect(readAddress(form, '78701')).toBeNull();
    form.elements.namedItem('address').value = '1100 Congress Ave';
    form.elements.namedItem('city').value = 'Austin';
    form.elements.namedItem('state').value = 'Texas';
    form.elements.namedItem('zip').value = '78701-1234';
    expect(readAddress(form)).toEqual({ line1: '1100 Congress Ave', city: 'Austin', state: 'TX', zip: '78701' });
  });
});

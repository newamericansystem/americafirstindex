import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { StateLegislatorsSection } from './sections';

afterEach(cleanup);

const legislator = (id, name) => ({ id, name, party: null, imageUrl: null, phone: null, websiteUrl: null, email: null, districtPhone: null });
const state = { upper: { legislators: [legislator('u1', 'Upper Person')] }, lower: { legislators: [legislator('l1', 'Lower Person')] } };
const districts = { sldu: { name: 'State Senate District 9' }, sldl: { name: 'Rockingham 1' } };
const NOTE = /floterial representatives/;

describe('StateLegislatorsSection', () => {
  it('says New Hampshire floterial seats are coming soon', () => {
    render(<StateLegislatorsSection state={state} districts={districts} stateCode="NH" />);
    expect(screen.getByText('Lower Person')).toBeTruthy();
    expect(screen.getByText(NOTE).textContent).toMatch(/coming\s+soon/);
  });

  it('shows no floterial note in other states or without a House district', () => {
    render(<StateLegislatorsSection state={state} districts={districts} stateCode="VT" />);
    expect(screen.queryByText(NOTE)).toBeNull();
    cleanup();
    render(<StateLegislatorsSection state={state} districts={{ ...districts, sldl: null }} stateCode="NH" />);
    expect(screen.queryByText(NOTE)).toBeNull();
  });
});

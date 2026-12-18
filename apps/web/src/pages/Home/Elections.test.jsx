import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { UpcomingElectionsSection } from './sections';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2099-02-10T12:00:00'));
});

const election = (over = {}) => ({
  id: 'e1',
  state: 'TX',
  name: 'TEST Primary',
  kind: 'primary',
  electionDate: '2099-03-03',
  description: null,
  voterInfoUrl: 'https://www.votetexas.gov/',
  deadlines: [
    { id: 'd1', kind: 'registration', label: 'Voter registration deadline', date: '2099-02-02', timeNote: 'Postmarked by', notes: null },
    { id: 'd2', kind: 'early_voting_start', label: 'Early voting starts', date: '2099-02-17', timeNote: null, notes: null },
    { id: 'd3', kind: 'election_day', label: 'Election Day', date: '2099-03-03', timeNote: null, notes: null },
  ],
  ...over,
});

describe('UpcomingElectionsSection', () => {
  it('shows the next election with a countdown, greys out past deadlines, and links to the calendar file and voter info', () => {
    render(<UpcomingElectionsSection elections={[election(), election({ id: 'e2', name: 'TEST Runoff', electionDate: '2099-05-26', deadlines: [] })]} stateName="Texas" />);
    expect(screen.getByText('In 21 days')).toBeTruthy();
    const past = screen.getByText('Voter registration deadline').closest('li');
    expect(past.className).toBe('hm-deadline-past');
    expect(screen.getByText('(passed)')).toBeTruthy();
    expect(screen.getByText('Early voting starts').closest('li').className).toBe('');
    const [ics] = screen.getAllByRole('link', { name: 'Add to calendar' });
    expect(ics.getAttribute('href')).toBe('/v1/elections/e1.ics');
    expect(screen.getAllByRole('link', { name: 'Official voter info' })[0].getAttribute('href')).toBe('https://www.votetexas.gov/');
    expect(screen.getByText('TEST Runoff')).toBeTruthy();
  });

  it('says dates are coming when none are published', () => {
    render(<UpcomingElectionsSection elections={[]} stateName="Wyoming" />);
    expect(screen.getByText('Election dates for Wyoming are coming soon.')).toBeTruthy();
  });
});

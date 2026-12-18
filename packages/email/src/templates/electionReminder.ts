import { DEADLINE_LABELS, formatLongDate, STATE_NAMES, type DeadlineKind } from '@afi/shared';
import { button, layout, linkFallback, marketingFooter, marketingTextFooter, paragraph, type FooterSettings } from '../layout.ts';
import type { EmailContext, RenderedEmail } from '../types.ts';

export type ElectionReminderData = {
  state: string;
  electionName: string;
  electionDate: string;
  deadline: { kind: DeadlineKind; date: string; timeNote: string | null };
  daysBefore: number;
  voterInfoUrl: string;
  firstName?: string | null;
};

const when = (days: number) => (days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`);

/** "Voter registration closes in 3 days in Texas", "Early voting starts today in Texas", "Election Day is tomorrow". */
export function reminderSubject(kind: DeadlineKind, daysBefore: number, state: string): string {
  const w = when(daysBefore);
  const where = STATE_NAMES[state] ?? state;
  switch (kind) {
    case 'registration':
      return `Voter registration closes ${w} in ${where}`;
    case 'registration_online':
      return `Online voter registration closes ${w} in ${where}`;
    case 'registration_mail':
      return `Voter registration by mail closes ${w} in ${where}`;
    case 'registration_in_person':
      return `In-person voter registration closes ${w} in ${where}`;
    case 'absentee_request':
      return `The deadline to request a mail ballot is ${w} in ${where}`;
    case 'mail_ballot_return':
      return `Mail ballots are due ${w} in ${where}`;
    case 'early_voting_start':
      return daysBefore === 0 ? `Early voting starts today in ${where}` : `Early voting starts ${w} in ${where}`;
    case 'early_voting_end':
      return `Early voting ends ${w} in ${where}`;
    case 'election_day':
      return daysBefore === 0 ? 'Election Day is today' : daysBefore === 1 ? 'Election Day is tomorrow' : `Election Day is in ${daysBefore} days`;
  }
}

export function electionReminder(
  ctx: EmailContext,
  data: ElectionReminderData,
  footer: FooterSettings,
  preferencesUrl: string,
): RenderedEmail {
  const subject = reminderSubject(data.deadline.kind, data.daysBefore, data.state);
  const label = DEADLINE_LABELS[data.deadline.kind];
  const date = formatLongDate(data.deadline.date);
  const greeting = data.firstName ? `Hi ${data.firstName},` : 'Hi,';
  const detail = `${label}: ${date}${data.deadline.timeNote ? ` (${data.deadline.timeNote})` : ''}.`;
  const election = `${data.electionName}: ${formatLongDate(data.electionDate)}.`;
  const check = 'Check the official rules and your registration status with your state before the deadline.';
  const reason = `You're getting this because election reminders are on for your ${ctx.siteName} account.`;
  return {
    subject,
    html: layout(ctx, {
      preheader: detail,
      bodyHtml: [
        paragraph(greeting),
        paragraph(detail),
        paragraph(election),
        paragraph(check),
        button(data.voterInfoUrl, 'Official voter information'),
        linkFallback(data.voterInfoUrl),
        paragraph(`See what's on your ballot and who represents you: ${ctx.webOrigin}/`),
      ].join('\n'),
      footerHtml: marketingFooter(ctx, footer, { preferencesUrl, reason }),
    }),
    text: [
      greeting,
      '',
      detail,
      election,
      '',
      check,
      `Official voter information: ${data.voterInfoUrl}`,
      '',
      `See what's on your ballot and who represents you: ${ctx.webOrigin}/`,
      '',
      '--',
      marketingTextFooter(footer, { preferencesUrl, reason }),
    ].join('\n'),
  };
}

import { button, layout, linkFallback, marketingFooter, marketingTextFooter, paragraph, type FooterSettings } from '../layout.ts';
import type { EmailContext, RenderedEmail } from '../types.ts';

export function addressNudge(
  ctx: EmailContext,
  { firstName }: { firstName?: string | null },
  footer: FooterSettings,
  preferencesUrl: string,
): RenderedEmail {
  const url = `${ctx.webOrigin}/account#location`;
  const greeting = firstName ? `Hi ${firstName},` : 'Hi,';
  const lines = [
    'Right now we only know your ZIP code, which can span several districts and precincts.',
    'Add your address to see your precinct and local opportunities. We use it once to find your districts and never store it.',
  ];
  const reason = `You're getting this because action alerts are on for your ${ctx.siteName} account.`;
  return {
    subject: 'Add your address to see your precinct and local opportunities',
    html: layout(ctx, {
      preheader: 'See your precinct and local opportunities.',
      bodyHtml: [paragraph(greeting), paragraph(lines[0]!), paragraph(lines[1]!), button(url, 'Add my address'), linkFallback(url)].join('\n'),
      footerHtml: marketingFooter(ctx, footer, { preferencesUrl, reason }),
    }),
    text: [greeting, '', lines[0], '', lines[1], '', `Add your address: ${url}`, '', '--', marketingTextFooter(footer, { preferencesUrl, reason })].join('\n'),
  };
}

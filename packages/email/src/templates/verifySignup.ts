import { button, layout, linkFallback, paragraph, standardFooter, textFooter } from '../layout.ts';
import type { EmailContext, RenderedEmail } from '../types.ts';

export function verifySignup(ctx: EmailContext, { url, firstName }: { url: string; firstName?: string | null }): RenderedEmail {
  const greeting = firstName ? `Hi ${firstName},` : 'Hi,';
  const lines = [
    `Thanks for joining ${ctx.siteName}. Please confirm your email address to finish signing up.`,
    'This link works once and expires in 24 hours.',
  ];
  return {
    subject: `Confirm your email for ${ctx.siteName}`,
    html: layout(ctx, {
      preheader: 'Confirm your email to finish signing up.',
      bodyHtml: [paragraph(greeting), paragraph(lines[0]!), button(url, 'Confirm my email'), paragraph(lines[1]!), linkFallback(url)].join('\n'),
      footerHtml: standardFooter(ctx),
    }),
    text: [greeting, '', lines[0], '', `Confirm your email: ${url}`, '', lines[1], '', '--', textFooter(ctx)].join('\n'),
  };
}

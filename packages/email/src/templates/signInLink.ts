import { button, layout, linkFallback, paragraph, standardFooter, textFooter } from '../layout.ts';
import type { EmailContext, RenderedEmail } from '../types.ts';

export function signInLink(ctx: EmailContext, { url, firstName }: { url: string; firstName?: string | null }): RenderedEmail {
  const greeting = firstName ? `Hi ${firstName},` : 'Hi,';
  const lines = [`Use the button below to sign in to ${ctx.siteName}.`, 'This link works once and expires in 15 minutes.'];
  return {
    subject: `Your sign-in link for ${ctx.siteName}`,
    html: layout(ctx, {
      preheader: 'Your sign-in link. It expires in 15 minutes.',
      bodyHtml: [paragraph(greeting), paragraph(lines[0]!), button(url, 'Sign in'), paragraph(lines[1]!), linkFallback(url)].join('\n'),
      footerHtml: standardFooter(ctx),
    }),
    text: [greeting, '', lines[0], '', `Sign in: ${url}`, '', lines[1], '', '--', textFooter(ctx)].join('\n'),
  };
}

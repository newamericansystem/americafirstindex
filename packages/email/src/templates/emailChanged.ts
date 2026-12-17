import { button, layout, linkFallback, paragraph, standardFooter, textFooter } from '../layout.ts';
import type { EmailContext, RenderedEmail } from '../types.ts';

/**
 * Two messages for an email change: `confirm` goes to the new address with the link; `notice` goes to the
 * old address so the owner learns about a change they did not ask for.
 */
export function emailChanged(
  ctx: EmailContext,
  input: { kind: 'confirm'; url: string } | { kind: 'notice'; newEmailMasked: string },
): RenderedEmail {
  if (input.kind === 'confirm') {
    const lines = [
      `Confirm this address to use it for your ${ctx.siteName} account.`,
      'This link works once and expires in 1 hour. Until you confirm, we keep using your old address.',
    ];
    return {
      subject: `Confirm your new email for ${ctx.siteName}`,
      html: layout(ctx, {
        preheader: 'Confirm your new email address.',
        bodyHtml: [paragraph(lines[0]!), button(input.url, 'Confirm new email'), paragraph(lines[1]!), linkFallback(input.url)].join('\n'),
        footerHtml: standardFooter(ctx),
      }),
      text: [lines[0], '', `Confirm: ${input.url}`, '', lines[1], '', '--', textFooter(ctx)].join('\n'),
    };
  }
  const lines = [
    `Someone asked to change the email address on your ${ctx.siteName} account to ${input.newEmailMasked}.`,
    'Nothing changes unless the new address is confirmed. If this wasn’t you, sign in and check your account, or reply to this email.',
  ];
  const signIn = `${ctx.webOrigin}/sign-in`;
  return {
    subject: `Email change requested for your ${ctx.siteName} account`,
    html: layout(ctx, {
      preheader: 'An email change was requested on your account.',
      bodyHtml: [paragraph(lines[0]!), paragraph(lines[1]!), button(signIn, 'Sign in')].join('\n'),
      footerHtml: standardFooter(ctx),
    }),
    text: [lines[0], '', lines[1], '', `Sign in: ${signIn}`, '', '--', textFooter(ctx)].join('\n'),
  };
}

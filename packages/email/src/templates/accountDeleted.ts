import { layout, paragraph } from '../layout.ts';
import { escapeHtml } from '../escape.ts';
import type { EmailContext, RenderedEmail } from '../types.ts';

export function accountDeleted(ctx: EmailContext): RenderedEmail {
  const lines = [
    `Your ${ctx.siteName} account and the data stored with it have been deleted.`,
    'We keep only a one-way fingerprint of your email address so we never email you again unless you sign up anew.',
    'Changed your mind? You are welcome to join again any time.',
  ];
  const join = `${ctx.webOrigin}/join`;
  return {
    subject: `Your ${ctx.siteName} account was deleted`,
    html: layout(ctx, {
      preheader: 'Your account was deleted.',
      bodyHtml: [paragraph(lines[0]!), paragraph(lines[1]!), paragraph(lines[2]!)].join('\n'),
      footerHtml: `<a href="${escapeHtml(join)}" style="color:#666666">${escapeHtml(join)}</a>`,
    }),
    text: [lines[0], '', lines[1], '', lines[2], join].join('\n'),
  };
}

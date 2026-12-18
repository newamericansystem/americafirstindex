import { escapeHtml } from './escape.ts';
import type { EmailContext } from './types.ts';

const GOLD = '#c9a227';
const INK = '#1a1a1a';
const MUTED = '#666666';

/**
 * Shared HTML shell with inline styles (email clients ignore <style> blocks unevenly).
 * `bodyHtml` and `footerHtml` must already be escaped; `preheader` is escaped here.
 */
export function layout(ctx: EmailContext, { preheader, bodyHtml, footerHtml }: { preheader: string; bodyHtml: string; footerHtml?: string }) {
  const logo = ctx.logoUrl
    ? `<img src="${escapeHtml(ctx.logoUrl)}" width="48" height="48" alt="" style="display:block;border-radius:50%;margin:0 auto 8px">`
    : '';
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(ctx.siteName)}</title></head>
<body style="margin:0;padding:0;background:#f4f4f4;font-family:Helvetica,Arial,sans-serif;color:${INK}">
<div style="display:none;max-height:0;overflow:hidden">${escapeHtml(preheader)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f4f4f4">
<tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:6px">
<tr><td style="padding:24px 32px 8px;text-align:center;border-bottom:2px solid ${GOLD}">
${logo}<a href="${escapeHtml(ctx.webOrigin)}/" style="font-size:18px;font-weight:bold;color:${INK};text-decoration:none">${escapeHtml(ctx.siteName)}</a>
</td></tr>
<tr><td style="padding:24px 32px;font-size:16px;line-height:1.5">
${bodyHtml}
</td></tr>
<tr><td style="padding:16px 32px 24px;font-size:12px;line-height:1.5;color:${MUTED};border-top:1px solid #eeeeee">
${footerHtml ?? ''}
</td></tr>
</table>
</td></tr>
</table>
</body>
</html>
`;
}

/** A bulletproof-ish button: a padded link that still works when images and CSS are stripped. */
export function button(href: string, label: string) {
  return `<p style="margin:24px 0;text-align:center"><a href="${escapeHtml(href)}" style="display:inline-block;padding:12px 24px;background:${GOLD};color:${INK};font-weight:bold;text-decoration:none;border-radius:4px">${escapeHtml(label)}</a></p>`;
}

export function paragraph(text: string) {
  return `<p style="margin:0 0 16px">${escapeHtml(text)}</p>`;
}

/** The link spelled out, for clients that strip the button. */
export function linkFallback(href: string) {
  return `<p style="margin:0 0 16px;font-size:13px;color:${MUTED};word-break:break-all">Or paste this link into your browser:<br><a href="${escapeHtml(href)}" style="color:${MUTED}">${escapeHtml(href)}</a></p>`;
}

export const standardFooter = (ctx: EmailContext) =>
  `You received this email because someone entered this address at ${escapeHtml(ctx.siteName)}. ` +
  `If that wasn&#39;t you, you can ignore it. <a href="${escapeHtml(ctx.webOrigin)}/privacy" style="color:${MUTED}">Privacy Policy</a>`;

export const textFooter = (ctx: EmailContext) =>
  `You received this email because someone entered this address at ${ctx.siteName}. If that wasn't you, you can ignore it.\nPrivacy Policy: ${ctx.webOrigin}/privacy`;

/** Footer fields from the `email.footer` site setting. */
export type FooterSettings = { orgName: string; postalAddress: string };

/**
 * Footer for every non-transactional email: why they got it, a visible unsubscribe/preferences link, and the
 * organization's postal address (CAN-SPAM).
 */
export function marketingFooter(ctx: EmailContext, footer: FooterSettings, { preferencesUrl, reason }: { preferencesUrl: string; reason: string }) {
  const address = escapeHtml(footer.postalAddress).replace(/\r?\n/g, '<br>');
  return [
    `${escapeHtml(reason)}`,
    `<a href="${escapeHtml(preferencesUrl)}" style="color:${MUTED}">Unsubscribe or change your email preferences</a>`,
    `<br><br>${escapeHtml(footer.orgName)}<br>${address}`,
  ].join(' ');
}

export function marketingTextFooter(footer: FooterSettings, { preferencesUrl, reason }: { preferencesUrl: string; reason: string }) {
  return `${reason}\nUnsubscribe or change your email preferences: ${preferencesUrl}\n\n${footer.orgName}\n${footer.postalAddress}`;
}

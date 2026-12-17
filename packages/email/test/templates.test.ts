import { describe, expect, it } from 'vitest';
import { accountDeleted, createTransport, emailChanged, escapeHtml, signInLink, SmtpTransport, verifySignup } from '../src/index.ts';

const ctx = { siteName: 'America First Index', webOrigin: 'https://example.org', logoUrl: 'https://media.example.org/media/brand/logo.png' };
const url = 'https://example.org/auth/verify?token=abc_DEF-123';

describe('escapeHtml', () => {
  it('escapes every HTML-significant character', () => {
    expect(escapeHtml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
    expect(escapeHtml(null)).toBe('');
  });
});

describe('templates', () => {
  it('verifySignup', () => {
    const m = verifySignup(ctx, { url, firstName: 'Pat' });
    expect(m.html).toMatchSnapshot();
    expect(m.text).toMatchSnapshot();
    expect(m.subject).toBe('Confirm your email for America First Index');
  });

  it('signInLink', () => {
    const m = signInLink(ctx, { url });
    expect(m.html).toMatchSnapshot();
    expect(m.text).toMatchSnapshot();
  });

  it('emailChanged (confirm and notice)', () => {
    const confirm = emailChanged(ctx, { kind: 'confirm', url });
    const notice = emailChanged(ctx, { kind: 'notice', newEmailMasked: 'p***@example.com' });
    expect(confirm.html).toMatchSnapshot();
    expect(confirm.text).toMatchSnapshot();
    expect(notice.html).toMatchSnapshot();
    expect(notice.text).toMatchSnapshot();
  });

  it('accountDeleted', () => {
    const m = accountDeleted({ ...ctx, logoUrl: null });
    expect(m.html).toMatchSnapshot();
    expect(m.text).toMatchSnapshot();
  });

  it('escapes interpolated values in HTML but not in text', () => {
    const m = verifySignup(ctx, { url: 'https://example.org/?a=1&b=<2>', firstName: '<script>alert(1)</script>' });
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;');
    expect(m.html).toContain('a=1&amp;b=&lt;2&gt;');
    expect(m.text).toContain('Hi <script>alert(1)</script>,');
  });
});

describe('createTransport', () => {
  it('uses SMTP locally', () => {
    expect(createTransport({ APP_ENV: 'local' })).toBeInstanceOf(SmtpTransport);
  });

  it('returns null outside local without a usable ACS connection string', () => {
    expect(createTransport({ APP_ENV: 'dev', MAIL_FROM: 'a@b.c' })).toBeNull();
    expect(createTransport({ APP_ENV: 'dev', MAIL_FROM: 'a@b.c', ACS_CONNECTION_STRING: '@Microsoft.KeyVault(SecretUri=x)' })).toBeNull();
    expect(
      createTransport({ APP_ENV: 'prod', MAIL_FROM: 'a@b.c', ACS_CONNECTION_STRING: 'endpoint=https://x.communication.azure.com/;accesskey=AAAA' }),
    ).not.toBeNull();
  });
});

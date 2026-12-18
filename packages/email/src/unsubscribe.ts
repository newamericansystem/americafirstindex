import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

/** Preference keys a token can turn off, matching `user_email_prefs` columns, or every one at once. */
export const UNSUBSCRIBE_SCOPES = ['election_reminders', 'action_alerts', 'newsletter', 'all'] as const;
export type UnsubscribeScope = (typeof UNSUBSCRIBE_SCOPES)[number];
export type UnsubscribeClaims = { userId: string; scope: UnsubscribeScope };

const b64 = (s: string | Buffer) => Buffer.from(s).toString('base64url');
const mac = (secret: string, payload: string) => createHmac('sha256', secret).update(payload).digest();

/**
 * `base64url({u, c, v:1}) + "." + base64url(HMAC-SHA256)`. No expiry: links in old emails must keep working.
 * Rotating `UNSUBSCRIBE_SECRET` invalidates every link already sent.
 */
export function signUnsubscribeToken(secret: string, { userId, scope }: UnsubscribeClaims): string {
  const payload = b64(JSON.stringify({ u: userId, c: scope, v: 1 }));
  return `${payload}.${b64(mac(secret, payload))}`;
}

/** The claims, or null when the token is malformed, tampered with, or signed with another secret. */
export function verifyUnsubscribeToken(secret: string, token: string | undefined | null): UnsubscribeClaims | null {
  if (!token || token.length > 512) return null;
  const [payload, sig, extra] = token.split('.');
  if (!payload || !sig || extra !== undefined) return null;
  const expected = mac(secret, payload);
  const given = Buffer.from(sig, 'base64url');
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  try {
    const { u, c, v } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (v !== 1 || typeof u !== 'string' || !(UNSUBSCRIBE_SCOPES as readonly string[]).includes(c)) return null;
    return { userId: u, scope: c };
  } catch {
    return null;
  }
}

/** Key for `email_suppressions`: sha256 hex of the lowercased, trimmed address (same as the API's `emailHash`). */
export const emailHash = (email: string) => createHash('sha256').update(email.trim().toLowerCase()).digest('hex');

/** The secret, unless it is missing or an unresolved Key Vault reference. */
export function usableSecret(value: string | undefined): string | null {
  return value && value.length >= 32 && !value.startsWith('@Microsoft.KeyVault') ? value : null;
}

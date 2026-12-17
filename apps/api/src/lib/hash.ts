import { createHash, randomBytes } from 'node:crypto';

export const sha256Hex = (value: string) => createHash('sha256').update(value).digest('hex');

/** 32 random bytes, base64url: magic-link tokens and session ids. Only their sha256 is stored. */
export const randomToken = () => randomBytes(32).toString('base64url');

/** Key for `email_suppressions` and per-email rate limits: sha256 of the lowercased, trimmed address. */
export const emailHash = (email: string) => sha256Hex(email.trim().toLowerCase());

/** "p***@example.com": enough for the owner to recognize, not enough to harvest. */
export function maskEmail(email: string) {
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
}

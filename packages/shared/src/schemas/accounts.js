import { z } from 'zod';

/** Lowercased and trimmed; the database compares emails case-insensitively anyway. */
export const Email = z.string().trim().toLowerCase().max(254).pipe(z.email({ message: 'Enter a valid email address' }));

export const Zip = z.string().trim().regex(/^\d{5}$/, 'Enter a 5-digit zip code');
export const CdKey = z.string().regex(/^[A-Z]{2}-\d{1,2}$/);

export const Address = z
  .object({
    line1: z.string().trim().min(1, 'Enter your street address').max(100),
    city: z.string().trim().max(100).optional(),
    state: z.string().trim().length(2).toUpperCase().optional(),
    zip: Zip,
  })
  .strict();

export const EmailPrefs = z
  .object({
    electionReminders: z.boolean(),
    actionAlerts: z.boolean(),
    newsletter: z.boolean(),
  })
  .strict();

const tag = z.string().trim().max(100).optional();

/** Event QR `src`, UTM tags, the referring site's host, and kiosk mode, carried from the landing page. */
export const SignupSourceInput = z
  .object({
    src: tag,
    utm_source: tag,
    utm_medium: tag,
    utm_campaign: tag,
    referrer_host: z.string().trim().toLowerCase().max(100).regex(/^[a-z0-9.-]+$/).optional(),
    kiosk: z.boolean().optional(),
  })
  .strict();

const FirstName = z
  .string()
  .trim()
  .max(80)
  .transform((v) => v || undefined)
  .optional();

/** Location fields shared by sign-up and `PATCH /v1/me`: a step 7 token, or a zip (and optionally an address). */
const LocationFields = {
  locationToken: z.string().max(2000).optional(),
  zip: Zip.optional(),
  address: Address.optional(),
  selectedCdKey: CdKey.optional(),
};

export const SignupBody = z.object({
  email: Email,
  ...LocationFields,
  firstName: FirstName,
  prefs: EmailPrefs,
  acceptTerms: z.literal(true, { message: 'You must agree to the Terms and Privacy Policy' }),
  source: SignupSourceInput.optional(),
  /** Honeypot: people never see it, so anything here came from a bot. */
  website: z.string().max(500).optional(),
});

export const SignInBody = z.object({ email: Email }).strict();

export const VerifyBody = z.object({ token: z.string().min(20).max(200) }).strict();

export const MePatchBody = z
  .object({
    firstName: z.string().trim().max(80).nullable().optional(),
    ...LocationFields,
    prefs: EmailPrefs.partial().optional(),
  })
  .strict();

export const EmailChangeBody = z.object({ newEmail: Email }).strict();

export const DeleteMeBody = z.object({ confirm: z.literal('DELETE') }).strict();

export const AdminUsersQuery = z.object({
  email: z.string().trim().min(1).max(254).optional(),
  state: z.string().trim().length(2).toUpperCase().optional(),
  cdKey: CdKey.optional(),
  status: z.enum(['pending', 'active']).optional(),
  cursor: z.uuid().optional(),
});

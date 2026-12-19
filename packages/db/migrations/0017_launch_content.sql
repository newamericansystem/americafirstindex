-- Prod launch content (2026-12-18). The Terms of Service and Privacy Policy are the organization's text, dated
-- December 17, 2026, supplied by the human as .docx and converted to Markdown without wording changes. They
-- replace the dev placeholders, and the policy versions move to that date so new consents record it.
INSERT INTO site_settings (key, value, is_public) VALUES ('page.terms', jsonb_build_object('markdown', $md_terms$# New American System Terms of Service

*Last updated: December 17, 2026*

## 1. Acceptance of These Terms

These Terms of Service (“Terms”) govern your use of the websites, apps, events, emails, and text messages offered by New American System (“NAS,” “we,” “us,” or “our”) (together, the “Services”). By using the Services, you agree to these Terms and to our Privacy Policy. If you do not agree, do not use the Services.

## 2. Eligibility

You must be at least 13 years old to use the Services. You must be at least 18 years old to make a donation. The Services are intended for people in the United States.

## 3. Accounts

When you create an account, you agree to:

- Provide accurate information, including your voting precinct, and keep it up to date.
- Keep your login credentials secure and not share your account with anyone else.
- Tell us promptly at support@newamericansystem.us if you believe your account has been used without your permission.

You are responsible for activity on your account. We may suspend or close accounts that violate these Terms.

## 4. Acceptable Use

You agree not to:

- Harass, threaten, or intimidate any person, including members, staff, and public officials.
- Impersonate any person or organization, or misrepresent your affiliation with NAS.
- Post or share another person’s home address, phone number, or other private information without their consent.
- Send spam, or use the Services for commercial solicitation.
- Scrape, copy, or collect member information or other data from the Services by automated means.
- Interfere with or disrupt the Services, or attempt to gain unauthorized access to them.
- Use the Services for any unlawful purpose.

## 5. Petitions

When you sign a petition through the Services, you authorize NAS to deliver your signature, including your name and precinct, and any comment you add, to the public officials or bodies the petition is addressed to. NAS may also report the total number of signers publicly.

You confirm that the information you submit with a petition is accurate and your own. We may remove signatures that appear false, duplicated, or submitted in violation of these Terms.

## 6. Donations

**Contributions or gifts to New American System are not tax-deductible as charitable contributions for federal income tax purposes.** New American System is a social welfare organization under Section 501(c)(4) of the Internal Revenue Code.

When you donate, you confirm that you are at least 18 years old and that the funds are your own. Donations are processed by a third-party payment processor, and NAS does not store your card or billing details.

If you set up a recurring donation, you authorize us to charge your payment method on the schedule you select until you cancel. You may cancel at any time by contacting us, and cancellation takes effect before the next scheduled charge.

Donations are generally final. We review refund requests case by case, at our discretion. To request a refund, contact support@newamericansystem.us.

## 7. Text Message Program

If you opt in, NAS will send you text messages with news, event updates, and calls to action. Consent to receive texts is not a condition of membership or of donating.

- **Frequency.** Message frequency varies.
- **Costs.** Message and data rates may apply.
- **Opting out.** Reply STOP at any time to stop receiving messages. We will send one message confirming that you have opted out.
- **Help.** Reply HELP, or email support@newamericansystem.us.
- **Carriers.** Mobile carriers are not liable for delayed or undelivered messages.

Our Privacy Policy explains how we handle your mobile number. We will not share your number or your text opt-in consent with third parties for their marketing purposes.

## 8. Intellectual Property

The Services and their content, including the New American System name, logo, Index scores, reports, graphics, and text, belong to NAS or its licensors and are protected by law. Except as permitted below, you may not copy, modify, or distribute this content without our written permission.

**Non-commercial use of Index scores and content.** You may quote and share NAS Index scores and other NAS content for non-commercial purposes, such as personal, educational, journalistic, or advocacy use, if you:

- Credit New American System as the source.
- Link back to the original page where possible.
- Do not alter scores or present them in a misleading way.

Any commercial use, including in paid products, advertising, or materials sold for profit, requires our written permission.

## 9. Opinions and Disclaimers

NAS Index scores, ratings, and commentary reflect NAS’s opinions and analysis of public records. They are not statements of fact about any person’s character, and reasonable people may disagree with them.

The Services are provided “as is” and “as available.” To the fullest extent permitted by law, NAS disclaims all warranties, express or implied, including warranties of accuracy, merchantability, fitness for a particular purpose, and non-infringement. We do not guarantee that the Services will be uninterrupted or error-free, or that precinct, district, or election information will always be current. Always confirm voting details with your local election office.

## 10. Limitation of Liability

To the fullest extent permitted by law, NAS and its directors, officers, employees, and volunteers will not be liable for any indirect, incidental, special, consequential, or punitive damages arising from your use of the Services. NAS’s total liability for any claim relating to the Services will not exceed the greater of the amount you paid NAS in the 12 months before the claim or $100.

## 11. Indemnification

You agree to defend and hold harmless NAS and its directors, officers, employees, and volunteers from any claims, losses, or expenses, including reasonable attorneys’ fees, arising from your violation of these Terms.

## 12. Termination

You may stop using the Services and close your account at any time. We may suspend or terminate your access to the Services if you violate these Terms or if we discontinue the Services. Sections 5, 6, and 8 through 15 continue to apply after termination.

## 13. Governing Law and Disputes

These Terms are governed by the laws of the State of Texas, without regard to its conflict-of-laws rules. Any lawsuit relating to the Services or these Terms must be filed in the state or federal courts located in or serving Grayson County, Texas, and you consent to the jurisdiction of those courts.

## 14. Changes to These Terms

We may update these Terms from time to time. When we do, we will post the revised Terms on this page and change the “Last updated” date. We will email members before any significant change takes effect. Continuing to use the Services after a change means you accept the revised Terms.

## 15. General

If any part of these Terms is found unenforceable, the rest remains in effect. Our failure to enforce any provision is not a waiver of it. These Terms and our Privacy Policy are the entire agreement between you and NAS about the Services.

## 16. Contact Us

If you have questions about these Terms, contact us at support@newamericansystem.us.

$md_terms$), true)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, is_public = true, updated_at = now();
--> statement-breakpoint
INSERT INTO site_settings (key, value, is_public) VALUES ('page.privacy', jsonb_build_object('markdown', $md_privacy$# New American System Privacy Policy

*Last updated: December 17, 2026*

## 1. Our Commitment

**New American System will never sell your personal information.**

This Privacy Policy describes how New American System (“NAS,” “we,” “us,” or “our”) collects, uses, shares, and protects personal information when you use our website, apps, events, emails, and text messages (together, our “Services”). Our Services are intended for people in the United States. By using our Services, you agree to the practices described in this policy and to our Terms of Service.

## 2. Information We Collect

We collect only the information we need to organize our members and keep them informed.

**Information you provide.** When you sign up, create an account, RSVP, volunteer, or donate, you may give us your name, email address, mobile phone number, membership preferences, and any other details you choose to share. When you donate, we receive the amount, date, and any receipt details you provide. Your card and billing details go directly to our payment processor, and NAS does not store them.

**Voting precinct.** We store your voting precinct, county, and legislative districts. You may enter these yourself, or we may determine them from an address you enter.

**We do not store your home address.** When you enter an address to look up your precinct, we use it only for that lookup and then discard it. Your account records your precinct, not where you live.

**Activity information.** We keep records of the events you RSVP to or attend and the volunteer opportunities you sign up for.

**Petitions.** When you sign a petition, we collect your signature, any comment you add, and the information you submit with it. Your name and precinct may be delivered to the officials the petition is addressed to.

**Technical information.** When you visit our website, we automatically collect basic technical information, such as your browser type, device type, and the pages you visit. We do not use advertising pixels or third-party tracking tools to follow you across other websites.

## 3. How We Use Information

We use personal information to carry out NAS’s mission, including to:

- Send you news, event invitations, and calls to action about issues that affect your community.
- Connect you with members, events, and public officials in your precinct and districts.
- Operate your account, process donations, and send receipts.
- Evaluate our programs using aggregate totals and trends.
- Keep our Services secure and comply with our legal obligations.

We do not use your information for commercial advertising.

## 4. How We Share Information

We never sell your personal information. We may share it in the following circumstances:

- **Service providers.** We share information with vendors that operate tools on our behalf, such as email, text messaging, payment processing, and website hosting. They may use it only to provide services to NAS, under contracts that require them to protect it.
- **Partner organizations.** We may share information with aligned groups, coalitions, and campaigns we work with to advance shared goals.
- **Legal requirements.** We may disclose information when required by a valid subpoena, court order, or applicable law. Where the law allows, we will notify you first.
- **Safety.** We may disclose information when needed to protect the safety of our members, our events, or the public.
- **With your consent.** We may share information when you agree to a specific disclosure, such as signing a petition that you know will be delivered to a public official.

If NAS merges with or transfers its operations to another organization, this policy, including our commitment never to sell your personal information, will continue to apply to the information we hold.

## 5. Public Voter Records

We may compare member information with public voter registration records to confirm your precinct and districts. We use these records only for political and civic purposes and never for commercial advertising, in keeping with the laws of each state that provides these records.

## 6. Text Messages

If you opt in to receive text messages from NAS, we will not share your mobile number or your text opt-in consent with third parties for their marketing purposes. Message frequency varies, and message and data rates may apply. Reply STOP at any time to unsubscribe, or HELP for help.

## 7. Donor Information

We keep donor information confidential and disclose it only where the law requires.

## 8. Children’s Privacy

Our Services are not directed to children under 13, and we do not knowingly collect personal information from them. If we learn that we have collected such information, we will delete it.

## 9. How We Protect Information

We use reasonable administrative, technical, and physical safeguards to protect personal information, including:

- Encrypting data in transit and at rest.
- Limiting access to staff and volunteers who need member data for their roles, and only for the members they work with.
- Restricting the export of member lists to designated staff and logging each export.
- Requiring two-factor authentication for accounts with access to member data.
- Requiring our service providers to meet security obligations in their contracts with us.

No system is perfectly secure. If a security breach affects your personal information, we will notify you as required by law.

## 10. Data Retention

We keep personal information while your account is active and for a reasonable period afterward, unless you ask us to delete it sooner. We keep donation records for as long as tax and other laws require.

## 11. Your Choices

- **Unsubscribe.** Every newsletter, alert, and other mass email we send includes an unsubscribe link. You may stop receiving these emails by using that link, and stop receiving texts by replying STOP. We will process your request within 10 business days. Even after you unsubscribe, we may still send messages about your account or donations, such as receipts and security notices.
- **Access and correction.** You may review or correct your information by updating your account or contacting us.
- **Deletion.** You may ask us to delete your account and personal information by contacting us. We will respond within 45 days, except for records the law requires us to keep.

We honor these requests for members in every state. Depending on where you live, state law may give you additional rights, such as the right to obtain a copy of your information in a portable format or to appeal a decision we make on your request. To exercise any of these rights, or to appeal, email us at the address below. Because we do not sell personal information, we have no sale to opt out of; we treat browser privacy signals such as Global Privacy Control as a request to opt out of any sale or targeted advertising.

## 12. Changes to This Policy

We may update this policy from time to time. When we do, we will post the revised version on this page and change the “Last updated” date. We will email members before any significant change takes effect. We will never change this policy to permit the sale of your personal information.

## 13. Contact Us

If you have questions about this policy or wish to make a request, contact us at support@newamericansystem.us.

$md_privacy$), true)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, is_public = true, updated_at = now();
--> statement-breakpoint
INSERT INTO site_settings (key, value, is_public) VALUES
  ('policies.versions', '{"terms":"2026-12-17","privacy":"2026-12-17"}', true)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
--> statement-breakpoint
-- "Know your local officials? Tell us" mailbox, chosen by the human.
INSERT INTO site_settings (key, value, is_public) VALUES
  ('contact.localOfficialsEmail', '"support@newamericansystem.us"', true)
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
--> statement-breakpoint
-- Launch: the human turned on sign-up and the personalized landing page. Other flags keep their values.
UPDATE site_settings
SET value = value || '{"signup":true,"myDistrict":true}'::jsonb, updated_at = now()
WHERE key = 'feature_flags';

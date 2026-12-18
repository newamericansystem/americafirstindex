# Email deliverability (prod)

Prod mail is sent by Azure Communication Services (`acs-afi-prod`) from `noreply@mail.americafirstindex.us`. DNS for
`americafirstindex.us` is hosted at **GoDaddy** (name servers `ns29`/`ns30.domaincontrol.com`), not in Azure, so every
DNS change below is done by a **HUMAN** in the GoDaddy portal. Agents have no GoDaddy access; they can check the result
with `dig`.

GoDaddy DNS editor: sign in at godaddy.com → **My Products** → **Domains** → `americafirstindex.us` → **DNS** →
**DNS Records**.

## Status on 2026-12-18

| Check | State | How it was checked |
| --- | --- | --- |
| Domain, SPF, DKIM, DKIM2 in ACS | Verified | `az communication email domain show -g rg-afi-prod --email-service-name ecs-afi-prod -n mail.americafirstindex.us --query verificationStates` |
| SPF record on `mail.` | `v=spf1 include:spf.protection.outlook.com -all` | `dig +short TXT mail.americafirstindex.us` |
| DKIM CNAMEs on `mail.` | Both selectors point at `azurecomm.net` | `dig +short CNAME selector1-azurecomm-prod-net._domainkey.mail.americafirstindex.us` (and `selector2-…`) |
| DMARC | **Present** at the root: `v=DMARC1; p=quarantine; adkim=r; aspf=r; rua=mailto:dmarc_rua@onsecureserver.net;` | `dig +short TXT _dmarc.americafirstindex.us` against Google, Cloudflare and `ns29.domaincontrol.com`. The 2026-12-17 "missing" finding in `docs/phase-1/values.md` no longer holds; the zone's SOA serial is unchanged, so it was probably a bad lookup. |
| ACS "DMARC" verification | NotStarted | Optional ACS-side check; not required for DMARC to work. Ignore. |

The root record has no `sp=` tag, so its policy also covers `mail.americafirstindex.us`. ACS signs DKIM as
`mail.americafirstindex.us`, which aligns with the From address under relaxed alignment (`adkim=r`).

## 1. Confirm DMARC passes on a real prod email (HUMAN, 5 minutes)

Only a prod email to an inbox a human can read proves alignment end to end.

1. Get one prod email into a Gmail inbox. If account sign-up is turned on in prod (the `signup` feature flag, off by
   default), trigger an account email on `https://americafirstindex.us`, such as a sign-in or email-change link.
   Otherwise ask an agent to send one prod test message. **That send needs explicit human approval**,
   because it writes to the prod database (it uses the same throwaway-script method as the 2026-12-18 dev test and
   deletes its rows afterwards).
2. In Gmail open the message → **⋮** → **Show original**.
3. Expect `SPF: PASS`, `DKIM: PASS` with domain `mail.americafirstindex.us`, and `DMARC: PASS`. For a reminder email
   (not an account email), Gmail also shows an **Unsubscribe** link next to the sender.
4. If DMARC fails, do not loosen the policy first: send the "Show original" text to an agent to diagnose.

## 2. Send DMARC reports somewhere the team can read (HUMAN, optional but recommended)

Today `rua` points at GoDaddy's own collector (`onsecureserver.net`), so the aggregate reports go to GoDaddy and nobody
on the team sees them. To see them:

1. Pick a report mailbox. A plain Gmail address mostly won't work: receivers only send reports to another domain if
   that domain publishes an authorization record, which gmail.com doesn't. Use either a mailbox on
   `americafirstindex.us` (there is no MX or inbox for it today, so that means setting up email hosting first) or a
   DMARC report service (for example Postmark's free DMARC digests, dmarcian or EasyDMARC). The service gives you an
   address to use.
2. In GoDaddy **DNS Records**, edit the existing **TXT** record with name **`_dmarc`**. Keep the rest of the value and
   change only `rua`: `v=DMARC1; p=quarantine; adkim=r; aspf=r; rua=mailto:<report address>;`
   Edit the existing record; don't add a second `_dmarc` record, because two DMARC records make DMARC fail.
3. Check (an agent can do this): `dig +short TXT _dmarc.americafirstindex.us @ns29.domaincontrol.com`.
4. Keep `p=quarantine`. Consider `p=reject` after a few months of reports with no unexpected senders.

## 3. Google Postmaster Tools (HUMAN, 10 minutes)

Shows Gmail's spam-complaint rate and domain reputation. ACS doesn't report spam complaints, so this is the only
complaint signal we get.

1. Use a Google account the organization controls, not a personal one, so access survives staff changes. Open
   `https://postmaster.google.com` and sign in.
2. Add the domain **`mail.americafirstindex.us`** (the DKIM and From domain).
3. Google shows a **TXT** value `google-site-verification=…`. In GoDaddy **DNS Records**, choose **Add New Record**:
   type **TXT**, name **`mail`**, value as shown, TTL default. **Add** a new record: don't edit the existing `mail` TXT
   records (the SPF record and `ms-domain-verification`), which must stay.
4. Back in Postmaster Tools, click **Verify** (DNS can take a few minutes to an hour).
5. Expect empty dashboards at first: Google only shows data once daily volume to Gmail is substantial. Once data
   appears, check monthly that the spam rate stays below 0.1% and never reaches 0.3%, Gmail's bulk-sender limit.
6. Agents can check that the record exists (`dig +short TXT mail.americafirstindex.us`) but can't read the dashboards.

## 4. Microsoft SNDS: not applicable

SNDS (and Microsoft's JMRP complaint feed) work by **IP address**: you register IP ranges you own. ACS sends from
Microsoft's shared IP pools, which we can't register, and Microsoft offers no domain-level reputation dashboard for
Outlook.com. Nothing to do here. For Outlook and Hotmail recipients, rely on bounce and suppression data in the admin
**Email log** (`/admin/email`), which the `emailEvents` function fills from ACS delivery reports.

## 5. Sending limits

Left as they are, by decision on 2026-12-18. The queue settings in `apps/jobs/host.json` (`batchSize` 8,
`newBatchThreshold` 4) keep sends well under ACS's default limits. Raise them only after Azure confirms a higher prod
sending limit (requested through an Azure support ticket in the portal: **HUMAN**), and only when send volume
actually needs it.

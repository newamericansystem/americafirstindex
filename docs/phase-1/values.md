# Phase 1 — Recorded Values

Names and IDs only. Never put secrets in this file.

## Placeholders

| Placeholder | Value | Source |
|---|---|---|
| `<DOMAIN>` | `americafirstindex.us` | Custom domain bound to the legacy App Service (step 1) |
| `<AZURE_REGION>` | `westus2` | Human (step 2), after quota checks below |
| `<SUBSCRIPTION_ID>` | `4f38ff76-0933-4cbf-9746-92570fc83a3f` ("Azure subscription 1") | `az account show` (step 1) |
| `<TENANT_ID>` | `6594b8a2-0781-4a07-85f4-62ab8172d4d6` ("newamericansystem us", `NETORGFT20364170.onmicrosoft.com`) | `az account show` (step 1) |
| `<GITHUB_REPO>` | `newamericansystem/americafirstindex` | `git remote` |
| `<ADMIN_EMAILS>` | `president@newamericansystem.us`, `cscusa1776@gmail.com` | Human (step 1). The Gmail address exists in the tenant as member `cscusa1776__gmail.com@NETORGFT20364170.onmicrosoft.com` (created by GoDaddy); it signs in with that UPN and its own tenant password |
| `<MAIL_FROM_DOMAIN>` | `mail.americafirstindex.us` | Human (step 1) |
| `<ORG_POSTAL_ADDRESS>` | 5900 Balcones Dr. Suite 23684, Austin, TX 78731 US | Human (step 1) |
| `<DNS_PROVIDER>` | GoDaddy (nameservers `ns29.domaincontrol.com`, `ns30.domaincontrol.com`) | `dig NS`, `whois` (step 1) |

## Environments (step 2)

| Item | dev | prod |
|---|---|---|
| Resource group | `rg-afi-dev` | `rg-afi-prod` |
| GitHub deploy identity | `id-afi-github-dev` | `id-afi-github-prod` |
| `AZURE_CLIENT_ID` | `f905608e-8d6d-471b-888c-189065eceb9f` | `986e7df9-25ec-49ea-93ea-f79a30c7f4e7` |
| Federated credential subject | `repo:newamericansystem@252698414/americafirstindex@1249763886:environment:dev` | `repo:newamericansystem@252698414/americafirstindex@1249763886:environment:prod` |
| GitHub Environment | `dev` (no protection) | `prod` (required reviewer `newamericansystem`, `main` branch only) |
| App Service plan SKU | B1 | B1 (human chose dev-size SKUs; plan default B2) |
| Postgres SKU | Standard_B1ms | Standard_B1ms (human chose dev-size SKUs; plan default Standard_B2s) |

### Deployed resources

Resource name suffix: dev `pfhek`, prod `7i7bm` (derived from the subscription and resource group IDs).

| Resource | dev | prod |
|---|---|---|
| Key Vault | `kv-afi-dev-pfhek` | `kv-afi-prod-7i7bm` |
| Postgres | `psql-afi-dev-pfhek.postgres.database.azure.com` (16.15, PostGIS 3.6.4 verified) | `psql-afi-prod-7i7bm.postgres.database.azure.com` (16) |
| Storage account | `stafidevpfhek` | `stafiprod7i7bm` |
| API web app | `app-afi-api-dev-pfhek` → `app-afi-api-dev-pfhek.azurewebsites.net` | `app-afi-api-prod-7i7bm` → `app-afi-api-prod-7i7bm.azurewebsites.net` |
| Function app | `func-afi-jobs-dev-pfhek` (Flex, Node 26) | `func-afi-jobs-prod-7i7bm` (Flex, Node 26) |
| Static Web App | `stapp-afi-dev` → `zealous-ocean-0b965d11e.5.azurestaticapps.net` | `stapp-afi-prod` → `kind-smoke-0c6d3c21e.6.azurestaticapps.net` |
| Communication Services | `acs-afi-dev` / `ecs-afi-dev` | `acs-afi-prod` / `ecs-afi-prod` (custom domain linked, [PR #3](https://github.com/newamericansystem/americafirstindex/pull/3)) |
| Sender address | `DoNotReply@40068d8e-2f52-4b0d-b8b7-cd0f59647143.azurecomm.net` | `noreply@mail.americafirstindex.us` |
| Azure Maps | `maps-afi-dev` | `maps-afi-prod` |
| App Insights / Log Analytics | `appi-afi-dev` / `log-afi-dev` | `appi-afi-prod` / `log-afi-prod` |

Both environments deployed from `main` via the Infrastructure workflow on 2026-11-26; a second dev
deploy completed with no changes. `session-secret` exists in both Key Vaults.

### Step 2 status (2026-11-26)

| Acceptance criterion | Status |
|---|---|
| `infra.yml` deploys dev and prod from GitHub with OIDC; re-running produces no changes | Done. Dev deployed twice (second run no-op); prod deployed, then redeployed to link the mail domain ([PR #2](https://github.com/newamericansystem/americafirstindex/pull/2), [PR #3](https://github.com/newamericansystem/americafirstindex/pull/3)) |
| Key Vault secrets `database-url`, `postgres-admin-password`, `azure-maps-key`, `acs-connection-string`, `session-secret` | Done in both envs (first four from `secrets.bicep`; `session-secret` created by the workflow) |
| API and function apps exist with managed identities and KV references | Done; references resolve once code is deployed in step 3 |
| PostGIS can be created in `afi` | Done. Dev: `CREATE EXTENSION postgis` verified (3.6.4). Prod: `azure.extensions` allow-lists `POSTGIS,CITEXT,PGCRYPTO`; the step 3 migration creates them |
| Prod sender domain verified | Done. Domain, SPF, DKIM, DKIM2 all `Verified`; linked to `acs-afi-prod` |

### Before step 3 (human)

| Item | Status |
|---|---|
| Install Docker Desktop (local Postgres/Azurite/Mailpit and Testcontainers tests) | Done (Docker Desktop 4.100) |
| Use Node 24 locally to match `.nvmrc` and Azure (machine has Node 26) | Done (nvm default 24.22.3) |
| Export the GoDaddy DNS zone as a backup before step 3 changes records | Done 2026-11-26 (kept outside the repo) |
| Confirm domain auto-renew (registration expires 2027-01-10) | Done (auto-renew on) |

### Deferred items

| Item | Why deferred | When to revisit |
|---|---|---|
| Raise prod email sending limits (Azure support request) | Microsoft weighs sender reputation and requires delivery failure rates below 2%; `mail.americafirstindex.us` has no sending history yet. Prod runs under default limits meanwhile. Request template: [Quota increase for email domains](https://learn.microsoft.com/en-us/azure/communication-services/concepts/email/email-quota-increase) | After a few weeks of prod email, with observed per-minute/hour/day volume and failure rate |
| DMARC record for `americafirstindex.us` (**present again 2026-12-18**: `p=quarantine`, `rua` to GoDaddy's collector; next steps in `docs/runbooks/email-deliverability.md`) | Deferred in step 2 because the root `_dmarc` record (`p=quarantine`) covered `mail.`. On 2026-12-17 a public lookup (Google, Cloudflare and GoDaddy's `ns29.domaincontrol.com`) found **no** `_dmarc` record at the root or at `mail.`; the zone's SOA serial is `2026120601`, so it was likely removed around 2026-12-06. Prod mail from `noreply@mail.americafirstindex.us` passes SPF and DKIM but has no DMARC policy, which hurts inbox placement, and Gmail requires DMARC from bulk senders. **HUMAN**: add `_dmarc` TXT `v=DMARC1; p=none; rua=mailto:<monitored mailbox>` at GoDaddy (the root record covers `mail.`); tighten to `quarantine` after clean reports | **Before prod sign-up is turned on (step 8 flag)**; report mailbox with step 10 |
| MX record for `mail.americafirstindex.us` | Optional: ACS only sends, but Microsoft recommends an MX record so mail from the domain is less likely to be marked as spam. Needs an inbox provider to point at | Before sending real volume, or with the email setup in step 10 |

### Region constraints found in step 2 (pay-as-you-go subscription, 2026-11-26)

Checked with ARM preflight validation, which enforces the real quota (the usages API reports a limit
of 30 everywhere and is not reliable).

| Region | App Service plans (B1/S1/P0v3) | Postgres Burstable B1ms |
|---|---|---|
| `centralus` | Blocked: 1 instance total, used by `nassite`; automatic increase refused (`QuotaNotAvailableForResource`) | Works |
| `eastus2` | Blocked (limit 0) | Refused at creation (`SkuNotAvailable`) |
| `eastus` | Blocked | Provisioning restricted |
| `southcentralus`, `northcentralus` | Blocked | Not tested |
| `westus2` | Allowed | Works (throwaway server created and deleted) |
| `westus3`, `westcentralus` | Allowed | Not tested |

To use another region, open a support request with issue type "Service and subscription limits (quotas)".
`Microsoft.Quota` was registered on the subscription during this investigation.

## Admin Entra apps (step 6)

Printed by `infra/scripts/entra-admin-apps.sh ENV`. Role IDs are fixed in the script and the same in both environments.

| Item | dev | prod |
|---|---|---|
| `afi-admin-api-{env}` client ID (`API_CLIENT_ID`) | `fb3d47f9-143c-41bc-b7a9-3633c32fc210` | `92deb901-d26a-4349-8942-829544b730ae` |
| `afi-admin-spa-{env}` client ID (`SPA_CLIENT_ID`) | `f51dea85-2b1f-4139-abc8-ee0719877dfb` | `3e61b171-82b5-4b71-ae1b-f250453a2653` |
| API scope | `api://afi-admin-api-dev/access_as_admin` | `api://afi-admin-api-prod/access_as_admin` |
| Role IDs | Admin `aaff51bb-d149-4a02-b4ea-35c826e0a622`, Editor `bba6fe07-f9c1-4020-8e54-742036e4476f`, Mailer `7ef57d52-5a9f-4185-bcf3-b9eb23631f04` | same |
| Role assignments | Admin: `president@newamericansystem.us`, `cscusa1776__gmail.com@NETORGFT20364170.onmicrosoft.com` | same |

The script was run as `support@newamericansystem.us`, the tenant's Global Administrator (GoDaddy-provisioned).
That account has no Azure subscription access; sign in with `az login --allow-no-subscriptions` to run it.

## Domain

- Registrar: GoDaddy.com, LLC. Created 2026-01-10. Registration expires 2027-01-10; auto-renew is on.
- `www.americafirstindex.us` was never bound to the App Service; only the apex was.

## Legacy deployment (recorded 2026-11-26, removed in step 1)

| Item | Value |
|---|---|
| Web app | `americafirstindex` (Linux, `NODE\|24-lts`, startup `pm2 serve /home/site/wwwroot/dist --no-daemon --spa`) |
| Resource group | `americafirstindex` (Central US) |
| Default hostname | `americafirstindex-g9hcdvf5b3fxhnek.centralus-01.azurewebsites.net` |
| Custom hostnames | `americafirstindex.us` (SNI SSL, App Service managed certificate, thumbprint `800BD37FE951435E49B006469A8DAF6EB970536D`) |
| App settings (names) | `AZURE_COSMOS_CONNECTIONSTRING`, `VITE_CONGRESS_API_KEY` |
| App Service plan | `ASP-americafirstindex-b0e7` (Linux, Basic B1) |
| Other apps on the plan | `nassite` (resource group `newamericansystem`, serves `newamericansystem.us`) |
| GitHub deploy identities | User-assigned managed identities `oidc-msi-9a48` (client ID `251d58ad-90c2-4702-97ac-2d82106b9f61`) and `oidc-msi-99b6` (client ID `76415f53-9aef-4a14-960c-db5326f280d8`), each with Website Contributor on the web app only |
| GitHub secrets | `AZUREAPPSERVICE_CLIENTID_5AC87FCB4BB34E95A54C6B1011C01006`, `AZUREAPPSERVICE_TENANTID_CC1F8C1759B04288AC13433530E00B89`, `AZUREAPPSERVICE_SUBSCRIPTIONID_AA6B4D118C3B4554A563166B407C7C8C`, `VITE_CONGRESS_API_KEY` |

Also in the resource group, unused by the app code: Cosmos DB for MongoDB account
`americafirstindex-server` (one empty database, `americafirstindex-database`), private endpoint
`endpoint-sdw7vo26xiiau` + NIC, private DNS zone `privatelink.mongo.cosmos.azure.com` + VNet link,
VNet `vnet-xrojjeld`.

### Teardown status

| Action | Status |
|---|---|
| Delete `.github/workflows/main_americafirstindex.yml`, root `staticwebapp.config.json` | Done (branch `phase1/step-1-monorepo`) |
| Delete web app `americafirstindex` and its managed certificate | Done 2026-11-26 |
| Delete deploy identities `oidc-msi-9a48`, `oidc-msi-99b6` | Done 2026-11-26 |
| Delete Cosmos DB, private endpoint, private DNS zone, VNet | Done 2026-11-26 (approved by human) |
| App Service plan `ASP-americafirstindex-b0e7` | **Kept** — still hosts `nassite` |
| Resource group `americafirstindex` | **Kept** — still contains the plan |
| Delete `AZUREAPPSERVICE_*` GitHub secrets | Done 2026-11-26 (`VITE_CONGRESS_API_KEY` kept until step 4) |
| Merge step 1 ([PR #1](https://github.com/newamericansystem/americafirstindex/pull/1)) | Done 2026-11-26 |

## DNS records for `americafirstindex.us` (public lookup, 2026-11-26)

Zone hosted at GoDaddy. Captured with `dig`; GoDaddy may hold records not visible this way
(e.g. other subdomains) — export the zone from GoDaddy's DNS panel before changing it in step 3.

| Name | Type | Value | Notes |
|---|---|---|---|
| `@` | NS | `ns29.domaincontrol.com`, `ns30.domaincontrol.com` | |
| `@` | SOA | `ns29.domaincontrol.com dns.jomax.net` | |
| `@` | A | `20.118.56.16` | Legacy App Service inbound IP — now dead; repointed in step 3 |
| `www` | CNAME | `americafirstindex.us` | |
| `asuid` | TXT | `9EB72E4174ACFD298B24ADF4E4A1EFA1F0368B6C03F626F490CEC707F54B4AE7` | Legacy App Service domain verification; safe to remove in step 3 |
| `_dmarc` | TXT | `v=DMARC1; p=quarantine; adkim=r; aspf=r; rua=mailto:dmarc_rua@onsecureserver.net;` | GoDaddy default. Reported gone on 2026-12-17; present again on 2026-12-18 (SOA serial unchanged, so likely a bad lookup) |

No MX, AAAA, CAA, or apex TXT records exist.

### Step 3 custom domain changes (applied 2026-11-26 to 2026-12-06)

`api` was found to have its own `A 20.118.56.16` record (not in the table above; a random subdomain does not
resolve, so there is no wildcard). The App Service domain verification ID is subscription-wide, so `asuid.api`
carries the same value as the legacy `asuid` record.

| Action | Name | Type | Value |
|---|---|---|---|
| Replace `A 20.118.56.16` | `api` | CNAME | `app-afi-api-prod-7i7bm.azurewebsites.net` |
| Add | `asuid.api` | TXT | `9EB72E4174ACFD298B24ADF4E4A1EFA1F0368B6C03F626F490CEC707F54B4AE7` |
| Replace `A 20.118.56.16` | `@` | A | `20.3.34.31` (`stapp-afi-prod` `stableInboundIP`) |
| Replace `CNAME americafirstindex.us` | `www` | CNAME | `kind-smoke-0c6d3c21e.6.azurestaticapps.net` |
| Delete | `asuid` | TXT | legacy apex verification |
| Add | `@` | TXT | `_fwm0ifxer6q6f88socmlsno6c4i3oql` (SWA apex validation token) |

Result: `api.americafirstindex.us`, `americafirstindex.us`, and `www.americafirstindex.us` all serve over HTTPS with
Azure-managed certificates (auto-renewed). The apex TXT token is only needed for validation; a first token expired
unvalidated, and re-adding the domain issued the token above. `az webapp config ssl bind` crashes in az 2.93.0, so the
API certificate was bound with a `PUT` to `hostNameBindings/api.americafirstindex.us` (`sslState: SniEnabled`).

### Email sender records (added step 2, verified 2026-11-26)

Added at GoDaddy for prod's ACS custom domain; all four show `Verified` on `ecs-afi-prod`.

| Name | Type | Value |
|---|---|---|
| `mail` | TXT | `ms-domain-verification=3a0e799e-618d-407d-b655-bbdc1c1b7a65` |
| `mail` | TXT | `v=spf1 include:spf.protection.outlook.com -all` |
| `selector1-azurecomm-prod-net._domainkey.mail` | CNAME | `selector1-azurecomm-prod-net._domainkey.azurecomm.net` |
| `selector2-azurecomm-prod-net._domainkey.mail` | CNAME | `selector2-azurecomm-prod-net._domainkey.azurecomm.net` |

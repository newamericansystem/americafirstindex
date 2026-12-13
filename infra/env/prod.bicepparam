using '../main.bicep'

param env = 'prod'
param domain = 'americafirstindex.us'
param mailFromDomain = 'mail.americafirstindex.us'
param linkCustomMailDomain = true
param postgresAdminPassword = readEnvironmentVariable('POSTGRES_ADMIN_PASSWORD')
param devClientIps = []
param entraTenantId = '6594b8a2-0781-4a07-85f4-62ab8172d4d6'
// Set after running infra/scripts/entra-admin-apps.sh prod.
param entraAdminApiClientId = ''
// Dev-size SKUs until traffic warrants more (human decision, step 2). Plan defaults: B2 / Standard_B2s.
param apiPlanSku = 'B1'
param postgresSkuName = 'Standard_B1ms'

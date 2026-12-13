using '../main.bicep'

param env = 'dev'
param domain = 'americafirstindex.us'
param mailFromDomain = 'mail.americafirstindex.us'
param postgresAdminPassword = readEnvironmentVariable('POSTGRES_ADMIN_PASSWORD')
param devClientIps = []
param entraTenantId = '6594b8a2-0781-4a07-85f4-62ab8172d4d6'
// Set after running infra/scripts/entra-admin-apps.sh dev.
param entraAdminApiClientId = ''

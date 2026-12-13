using '../main.bicep'

param env = 'dev'
param domain = 'americafirstindex.us'
param mailFromDomain = 'mail.americafirstindex.us'
param postgresAdminPassword = readEnvironmentVariable('POSTGRES_ADMIN_PASSWORD')
param devClientIps = []
param entraTenantId = '6594b8a2-0781-4a07-85f4-62ab8172d4d6'
// afi-admin-api-dev, from infra/scripts/entra-admin-apps.sh dev.
param entraAdminApiClientId = 'fb3d47f9-143c-41bc-b7a9-3633c32fc210'

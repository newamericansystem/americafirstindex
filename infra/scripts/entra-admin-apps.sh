#!/usr/bin/env bash
# Creates or updates the admin Entra app registrations for one environment. Safe to re-run.
# Run as an Application Administrator (or Cloud Application Administrator) with `az login` on the tenant.
#
# Usage:
#   ./infra/scripts/entra-admin-apps.sh dev|prod
#   ./infra/scripts/entra-admin-apps.sh dev|prod assign <user email> Admin|Editor|Mailer
set -euo pipefail
ENV="${1:?usage: entra-admin-apps.sh dev|prod [assign <email> <role>]}"
GRAPH="https://graph.microsoft.com/v1.0"

case "$ENV" in
  prod) REDIRECT_URIS='["https://americafirstindex.us/admin/auth","https://www.americafirstindex.us/admin/auth"]' ;;
  dev) REDIRECT_URIS='["https://zealous-ocean-0b965d11e.5.azurestaticapps.net/admin/auth","http://localhost:5173/admin/auth"]' ;;
  *) echo "ENV must be dev or prod" >&2; exit 1 ;;
esac

API_NAME="afi-admin-api-${ENV}"
SPA_NAME="afi-admin-spa-${ENV}"
API_URI="api://${API_NAME}"

# Fixed so re-runs update rather than replace the scope and roles. Entra only requires uniqueness within an app.
SCOPE_ID="62415cd5-e22a-4199-91c1-8fdbcad0a8a6"
ROLE_ADMIN_ID="aaff51bb-d149-4a02-b4ea-35c826e0a622"
ROLE_EDITOR_ID="bba6fe07-f9c1-4020-8e54-742036e4476f"
ROLE_MAILER_ID="7ef57d52-5a9f-4185-bcf3-b9eb23631f04"

# graph METHOD PATH BODY [az args...]; pass "" as BODY for reads.
graph() {
  local method="$1" path="$2" body="$3"
  shift 3
  if [[ -n "$body" ]]; then
    az rest --method "$method" --url "${GRAPH}${path}" --headers Content-Type=application/json --body "$body" "$@"
  else
    az rest --method "$method" --url "${GRAPH}${path}" "$@"
  fi
}

app_id_for() { az ad app list --display-name "$1" --query "[0].appId" -o tsv; }

ensure_app() {
  local app_id
  app_id=$(app_id_for "$1")
  if [[ -z "$app_id" ]]; then
    app_id=$(az ad app create --display-name "$1" --sign-in-audience AzureADMyOrg --query appId -o tsv)
    echo "Created app registration $1" >&2
  fi
  echo "$app_id"
}

ensure_sp() {
  local sp_id
  sp_id=$(az ad sp list --filter "appId eq '$1'" --query "[0].id" -o tsv)
  if [[ -z "$sp_id" ]]; then
    sp_id=$(az ad sp create --id "$1" --query id -o tsv)
  fi
  echo "$sp_id"
}

API_APP_ID=$(app_id_for "$API_NAME")

if [[ "${2:-}" == "assign" ]]; then
  EMAIL="${3:?email required}"
  ROLE="${4:?role required}"
  case "$ROLE" in
    Admin) ROLE_ID="$ROLE_ADMIN_ID" ;; Editor) ROLE_ID="$ROLE_EDITOR_ID" ;; Mailer) ROLE_ID="$ROLE_MAILER_ID" ;;
    *) echo "role must be Admin, Editor, or Mailer" >&2; exit 1 ;;
  esac
  [[ -n "$API_APP_ID" ]] || { echo "Run without 'assign' first to create $API_NAME" >&2; exit 1; }
  # Guests have a mangled UPN, so match on mail as well.
  USER_ID=$(graph GET "/users?\$filter=userPrincipalName%20eq%20'${EMAIL}'%20or%20mail%20eq%20'${EMAIL}'&\$select=id" "" --query "value[0].id" -o tsv)
  if [[ -z "$USER_ID" ]]; then
    echo "No user with email $EMAIL in this tenant. External accounts must be invited first:" >&2
    echo "  Entra admin center → Users → Invite external user, then accept the invitation from that inbox." >&2
    exit 1
  fi
  API_SP_ID=$(ensure_sp "$API_APP_ID")
  EXISTING=$(graph GET "/servicePrincipals/${API_SP_ID}/appRoleAssignedTo" "" \
    --query "value[?principalId=='${USER_ID}' && appRoleId=='${ROLE_ID}'] | length(@)" -o tsv)
  if [[ "$EXISTING" == "0" ]]; then
    graph POST "/servicePrincipals/${API_SP_ID}/appRoleAssignedTo" \
      "{\"principalId\":\"${USER_ID}\",\"resourceId\":\"${API_SP_ID}\",\"appRoleId\":\"${ROLE_ID}\"}" -o none
    echo "Assigned $ROLE to $EMAIL in $ENV"
  else
    echo "$EMAIL already has $ROLE in $ENV"
  fi
  exit 0
fi

TENANT_ID=$(az account show --query tenantId -o tsv)

# ---- API app: scope, roles, v2 tokens ----
API_APP_ID=$(ensure_app "$API_NAME")
API_OBJ_ID=$(az ad app show --id "$API_APP_ID" --query id -o tsv)

role() {
  printf '{"id":"%s","value":"%s","displayName":"%s","description":"%s","allowedMemberTypes":["User"],"isEnabled":true}' "$@"
}
API_BODY=$(cat <<JSON
{
  "api": {
    "requestedAccessTokenVersion": 2,
    "oauth2PermissionScopes": [{
      "id": "${SCOPE_ID}",
      "value": "access_as_admin",
      "type": "Admin",
      "isEnabled": true,
      "adminConsentDisplayName": "Use the America First Index admin",
      "adminConsentDescription": "Lets the admin UI call the admin API as the signed-in staff member."
    }]
  },
  "appRoles": [
    $(role "$ROLE_ADMIN_ID" Admin Admin "Everything, including site settings and the audit log"),
    $(role "$ROLE_EDITOR_ID" Editor Editor "Endorsements, ratings, and other content"),
    $(role "$ROLE_MAILER_ID" Mailer Mailer "Email campaigns and audiences")
  ]
}
JSON
)
graph PATCH "/applications/${API_OBJ_ID}" "$API_BODY" -o none
# Tenants with the default identifier-URI policy reject custom api:// names; fall back to the app ID form.
if ! graph PATCH "/applications/${API_OBJ_ID}" "{\"identifierUris\":[\"${API_URI}\"]}" -o none 2>/dev/null; then
  API_URI="api://${API_APP_ID}"
  graph PATCH "/applications/${API_OBJ_ID}" "{\"identifierUris\":[\"${API_URI}\"]}" -o none
  echo "Tenant policy rejected api://${API_NAME}; using ${API_URI} instead." >&2
fi

API_SP_ID=$(ensure_sp "$API_APP_ID")
graph PATCH "/servicePrincipals/${API_SP_ID}" '{"appRoleAssignmentRequired":true}' -o none

# ---- SPA app: redirect URIs, permission on the API ----
SPA_APP_ID=$(ensure_app "$SPA_NAME")
SPA_OBJ_ID=$(az ad app show --id "$SPA_APP_ID" --query id -o tsv)
SPA_BODY=$(cat <<JSON
{
  "spa": { "redirectUris": ${REDIRECT_URIS} },
  "requiredResourceAccess": [{
    "resourceAppId": "${API_APP_ID}",
    "resourceAccess": [{ "id": "${SCOPE_ID}", "type": "Scope" }]
  }]
}
JSON
)
graph PATCH "/applications/${SPA_OBJ_ID}" "$SPA_BODY" -o none
SPA_SP_ID=$(ensure_sp "$SPA_APP_ID")

# ---- Tenant-wide admin consent: SPA → API, access_as_admin ----
GRANT_ID=$(graph GET "/oauth2PermissionGrants?\$filter=clientId%20eq%20'${SPA_SP_ID}'%20and%20resourceId%20eq%20'${API_SP_ID}'" "" \
  --query "value[?consentType=='AllPrincipals'] | [0].id" -o tsv)
if [[ -z "$GRANT_ID" ]]; then
  graph POST "/oauth2PermissionGrants" \
    "{\"clientId\":\"${SPA_SP_ID}\",\"consentType\":\"AllPrincipals\",\"resourceId\":\"${API_SP_ID}\",\"scope\":\"access_as_admin\"}" -o none
else
  graph PATCH "/oauth2PermissionGrants/${GRANT_ID}" '{"scope":"access_as_admin"}' -o none
fi

cat <<OUT

Environment:       ${ENV}
TENANT_ID=${TENANT_ID}
API_CLIENT_ID=${API_APP_ID}
SPA_CLIENT_ID=${SPA_APP_ID}
API_SCOPE=${API_URI}/access_as_admin
ROLE_ADMIN_ID=${ROLE_ADMIN_ID}
ROLE_EDITOR_ID=${ROLE_EDITOR_ID}
ROLE_MAILER_ID=${ROLE_MAILER_ID}

Next: assign roles, e.g.
  ./infra/scripts/entra-admin-apps.sh ${ENV} assign president@newamericansystem.us Admin
OUT

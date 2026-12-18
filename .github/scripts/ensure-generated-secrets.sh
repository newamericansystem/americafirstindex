#!/usr/bin/env bash
# Creates any missing generated secret in the given Key Vault. Prints "<name> exists" or "<name> created" per secret.
set -uo pipefail
KV="$1"
for secret in session-secret location-token-secret unsubscribe-secret; do
  # Retry while a freshly created Key Vault role assignment propagates.
  for attempt in 1 2 3 4 5 6 7; do
    if [ "$attempt" = 7 ]; then echo "Key Vault never became writable" >&2; exit 1; fi
    if az keyvault secret show --vault-name "$KV" -n "$secret" -o none 2>/dev/null; then
      echo "$secret exists"; break
    fi
    if az keyvault secret set --vault-name "$KV" -n "$secret" \
         --value "$(openssl rand -base64 48)" -o none 2>/dev/null; then
      echo "$secret created"; break
    fi
    echo "Key Vault not writable yet (attempt $attempt); waiting" >&2
    sleep 30
  done
done

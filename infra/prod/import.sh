#!/usr/bin/env bash
#
# Adopts pre-existing GCP resources (assets bucket + Artifact Registry repo)
# into Terraform state without modifying live resources or bucket data.
#
# Usage:
#   ./import.sh <project-id> [region] [bucket-name] [artifact-repo]

set -euo pipefail

PROJECT_ID="${1:-}"
REGION="${2:-europe-west1}"
BUCKET="${3:-vgmq}"
REPO="${4:-vgmq}"

if [ -z "$PROJECT_ID" ]; then
  echo "usage: $0 <project-id> [region] [bucket-name] [artifact-repo]" >&2
  exit 1
fi

import_if_missing() {
  local address="$1"
  local id="$2"

  if terraform state list 2>/dev/null | grep -qx "$address"; then
    echo "==> $address already in state, skipping"
    return
  fi

  echo "==> importing $address <- $id"
  terraform import "$address" "$id"
}

import_if_missing 'google_storage_bucket.assets' "$BUCKET"
import_if_missing 'google_artifact_registry_repository.docker' \
  "projects/$PROJECT_ID/locations/$REGION/repositories/$REPO"

cat <<'EOF'

==> done. Next, run:

  terraform plan

Verify google_storage_bucket.assets shows no replacement ("must be replaced").
If manage_github_oidc = true and the pool/provider/SAs already exist, import
them too before applying.
EOF

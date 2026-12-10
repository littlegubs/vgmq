#!/usr/bin/env bash
#
# One-off: creates the private, versioned GCS bucket holding Terraform state.
#
# Usage:
#   ./bootstrap.sh <project-id> [region] [bucket-name]

set -euo pipefail

PROJECT_ID="${1:-}"
REGION="${2:-europe-west1}"
BUCKET="${3:-vgmq-tfstate}"

if [ -z "$PROJECT_ID" ]; then
  echo "usage: $0 <project-id> [region] [bucket-name]" >&2
  exit 1
fi

echo "==> project: $PROJECT_ID / region: $REGION / state bucket: gs://$BUCKET"

gcloud services enable \
  cloudresourcemanager.googleapis.com \
  iam.googleapis.com \
  serviceusage.googleapis.com \
  storage.googleapis.com \
  --project "$PROJECT_ID"

if gcloud storage buckets describe "gs://$BUCKET" --project "$PROJECT_ID" >/dev/null 2>&1; then
  echo "==> gs://$BUCKET already exists, leaving it alone"
else
  echo "==> creating gs://$BUCKET"
  gcloud storage buckets create "gs://$BUCKET" \
    --project "$PROJECT_ID" \
    --location "$REGION" \
    --default-storage-class STANDARD \
    --uniform-bucket-level-access \
    --public-access-prevention

  gcloud storage buckets update "gs://$BUCKET" --versioning --project "$PROJECT_ID"

  TMP_LIFECYCLE="$(mktemp)"
  cat > "$TMP_LIFECYCLE" <<'JSON'
{
  "rule": [
    {
      "action": { "type": "Delete" },
      "condition": { "numNewerVersions": 10, "daysSinceNoncurrentTime": 30 }
    }
  ]
}
JSON
  gcloud storage buckets update "gs://$BUCKET" \
    --lifecycle-file="$TMP_LIFECYCLE" \
    --project "$PROJECT_ID"
  rm -f "$TMP_LIFECYCLE"
fi

cat <<EOF

==> done. Next:

  cd ../prod
  terraform init -backend-config="bucket=$BUCKET"
EOF

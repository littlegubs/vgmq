#!/usr/bin/env bash
#
# Read-only. Prints live attributes of resources Terraform will adopt so
# prod/terraform.tfvars matches before the first plan/apply.
#
# Usage:
#   ./inspect-existing.sh <project-id> [bucket-name] [region] [artifact-repo]

set -euo pipefail

PROJECT_ID="${1:-}"
BUCKET="${2:-vgmq}"
REGION="${3:-europe-west1}"
REPO="${4:-vgmq}"

if [ -z "$PROJECT_ID" ]; then
  echo "usage: $0 <project-id> [bucket-name] [region] [artifact-repo]" >&2
  exit 1
fi

echo "############################################################"
echo "# gs://$BUCKET — copy into prod/terraform.tfvars"
echo "############################################################"
gcloud storage buckets describe "gs://$BUCKET" \
  --project "$PROJECT_ID" \
  --format="yaml(name,location,location_type,default_storage_class,uniform_bucket_level_access,public_access_prevention,versioning,lifecycle_config,cors,retention_policy,soft_delete_policy,labels)"

echo
echo "############################################################"
echo "# IAM bindings currently on gs://$BUCKET"
echo "############################################################"
gcloud storage buckets get-iam-policy "gs://$BUCKET" \
  --project "$PROJECT_ID" \
  --format="yaml(bindings)"

echo
echo "############################################################"
echo "# Artifact Registry repository $REPO in $REGION"
echo "############################################################"
gcloud artifacts repositories describe "$REPO" \
  --project "$PROJECT_ID" \
  --location "$REGION" \
  --format="yaml(name,format,mode,description,cleanupPolicies)" \
  || echo "  (not found — Terraform will create it)"

echo
echo "############################################################"
echo "# Existing Workload Identity pools"
echo "############################################################"
gcloud iam workload-identity-pools list \
  --project "$PROJECT_ID" \
  --location global \
  --format="table(name,displayName,state)" \
  || true

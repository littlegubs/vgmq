# infra — GCP Production Terraform

Split Cloud Run backend (`vgmq-prod-api` for HTTP/Admin + `vgmq-prod-realtime` for Socket.IO/BullMQ, built from the same `apps/api` Docker image) replacing SSH deployment, with `apps/web` deploying to Cloudflare Pages via `deploy-front.yml` (`pnpm run deploy:web` kept as legacy fallback until DNS cutover).

```
infra/
├── bootstrap/                  one-off scripts (state bucket + live inspection)
├── modules/cloud-run-service/  reusable Cloud Run v2 module (Direct VPC egress)
└── prod/                       production root module
```

| Resource          | File                   | Notes                                                                 |
| ----------------- | ---------------------- | --------------------------------------------------------------------- |
| Cloud Run API     | `cloud-run.tf`         | `vgmq-prod-api` (`APP_MODE=http`, `cpu_idle = true`, `1 vCPU / 1 GiB`) |
| Cloud Run WS      | `cloud-run.tf`         | `vgmq-prod-realtime` (`APP_MODE=realtime`, `cpu_idle = false`, `1 vCPU / 1 GiB`, sticky, 3600s) |
| Cloud Run Migrate | `cloud-run.tf`         | `vgmq-prod-db-migrate` (Drizzle migration job run by `deploy-back.yml` before rollout) |
| Postgres          | `sql.tf`               | Cloud SQL Postgres 16, private IP only, EU backups + PITR             |
| Redis             | `redis-vm.tf`          | COS VM (`redis:8-alpine`), persistent AOF disk, no public IP          |
| Assets Bucket     | `storage.tf`           | Adopted via `import.sh`; CORS enabled for signed MP3 PUTs             |
| Clips / Covers    | _not managed_          | AWS S3 / Cloudflare R2 + CDN (`PUBLIC_*` & `CLIPS_*`)                 |
| Secrets           | `secrets.tf`           | Generated DB/Redis/JWT; container-only external secrets (`realtime` scoped) |
| Cloud Scheduler   | `scheduler.tf`         | 1 daily OIDC job (`/admin/system/cron/daily`); AFK runs in-process    |
| GitHub OIDC       | `github-oidc.tf`       | Locked to `repository_id` + `environment = prod`, split SAs           |

## Public-Repo Security Model

- **Zero defaults with PII or prod IDs** in `variables.tf`; `ops_service_account_email` and WIF/SA outputs are `sensitive = true` so CI `plan` / `output` summaries redact them automatically, and Cloud Monitoring email notification channels are created out-of-band (`alert_notification_channels` takes opaque channel resource names only, so personal emails never enter `tfvars`, `tfstate`, or CI logs).
- **No third-party secrets in `tfstate` or GitHub Actions:** `secrets.tf` creates only empty Secret Manager containers for external credentials (`PATREON_CLIENT_SECRET`, `MAILER_DSN`, `PUBLIC_S3_*`, `CLIPS_S3_*`, etc.). Populate versions once out-of-band and list them in `enabled_external_secrets`.
- **Keyless GCS ADC:** Cloud Run signs upload/download URLs via IAM `signBlob` (`roles/iam.serviceAccountTokenCreator`), with zero `google_service_account_key` resources.

## First Run

```bash
chmod +x infra/bootstrap/*.sh infra/prod/import.sh
./infra/bootstrap/bootstrap.sh <project-id> europe-west1 <tfstate-bucket>
./infra/bootstrap/inspect-existing.sh <project-id> <assets-bucket> europe-west1 vgmq

cd infra/prod
cp terraform.tfvars.example terraform.tfvars
# Fill terraform.tfvars (including live bucket attributes & any existing CORS/lifecycle rules!)

terraform init -backend-config="bucket=<tfstate-bucket>"
./import.sh <project-id> europe-west1 <assets-bucket> vgmq
terraform plan
```

### Bootstrapping OIDC & Secrets

1. Look up immutable `github_repository_id`:
   ```bash
   gh api repos/littlegubs/vgmq --jq '.id'
   ```
2. Set `manage_github_oidc = true` and `github_repository_id` in `terraform.tfvars`, apply the OIDC + Secret Manager containers first (or run initial `terraform apply` for base infra, then push the initial `api` image to Artifact Registry).
3. Populate external secret versions directly in GCP Secret Manager:
   ```bash
   printf '%s' 'SECRET_VALUE' | gcloud secrets versions add vgmq-prod-patreon-client-secret --data-file=- --project=<project-id>
   ```
   (`vgmq-prod-api` requires `PATREON_CLIENT_SECRET`, `PATREON_CLIENT_ID`, `VGMQ_CLIENT_URL`, `MAILER_DSN`, and `PUBLIC_S3_*`/`CLIPS_S3_*` when S3 drivers are active to boot; `vgmq-prod-realtime` only mounts `PG_DB_PASSWORD`, `REDIS_PASSWORD`, `JWT_SECRET`, and realtime external secrets `TWITCH_CLIENT_SECRET`, `DISCORD_BOT_TOKEN`, `YOUTUBE_API_AUTH`, `PUBLIC_S3_*`, `CLIPS_S3_*` — never HTTP-only auth, mail, OAuth, Recaptcha, or moderation secrets.)
4. Add secret names to `enabled_external_secrets` and re-apply.
5. Enable `pg_trgm` once on Cloud SQL (`CREATE EXTENSION IF NOT EXISTS pg_trgm;`), push Drizzle schema via `cloud-sql-proxy`, map custom domains (`api.videogamemusicquiz.com` -> `vgmq-prod-api`, `ws.videogamemusicquiz.com` -> `vgmq-prod-realtime`), then set `api_public_url` and re-apply to enable Google OAuth callback & the daily Cloud Scheduler job.

## GitHub Actions Setup

Create a **`prod`** Environment in GitHub (`Settings -> Environments -> prod`):

- **Required reviewers:** enable at least one reviewer (gates `terraform` plan/apply, `infra-power`, `deploy-back`, and `deploy-front`).
- **Deployment branches and tags:** restrict to `main`, `infra@v*`, `api@v*`, and `web@v*`.

### Environment Secrets (`prod`)

| Secret | Source / Scope |
| --- | --- |
| `GCP_WORKLOAD_IDENTITY_PROVIDER` | `terraform output -raw github_workload_identity_provider` |
| `GCP_TERRAFORM_SERVICE_ACCOUNT` | `terraform output -raw github_deployer_service_account` |
| `GCP_OPS_SERVICE_ACCOUNT` | `terraform output -raw github_ops_service_account` |
| `PROD_TFVARS` | Sync local `terraform.tfvars`: `gh secret set PROD_TFVARS --env prod < infra/prod/terraform.tfvars` |
| `CLOUDFLARE_API_TOKEN` | Cloudflare API token with `Cloudflare Pages: Edit` |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare Account ID |

### Environment Variables (`prod`)

| Variable | Default / Notes |
| --- | --- |
| `GCP_PROJECT_ID` | Required (no default) |
| `GCP_TFSTATE_BUCKET` | Required (no default) |
| `GCP_REGION` | Optional, defaults to `europe-west1` |
| `GCP_ZONE` | Optional, defaults to `europe-west1-b` |
| `GCP_ARTIFACT_REGISTRY_REPO` | Optional, defaults to `vgmq` |
| `CLOUDFLARE_PAGES_PROJECT` | Optional, defaults to `vgmq` |

### Release Tags

Run `pnpm release` from the repo root to interactively pick targets, bump semver (or enter a custom version), and push tags.

- `infra@vX.Y.Z`: runs `terraform plan` on push; run **Terraform (prod)** manually with `action = apply` from the tag to apply.
- `api@vX.Y.Z`: builds `apps/api/Dockerfile`, pushes to Artifact Registry, runs `vgmq-prod-db-migrate`, and deploys both `vgmq-prod-api` and `vgmq-prod-realtime`.
- `web@vX.Y.Z`: builds `apps/web` and deploys `apps/web/dist/browser` to Cloudflare Pages (`--branch=main`).

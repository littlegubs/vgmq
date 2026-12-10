# infra — GCP Production Terraform

Single unified Cloud Run service (`vgmq-prod-api`) replacing SSH deployment while keeping `apps/web` on GitHub Pages (`ng deploy`).

```
infra/
├── bootstrap/                  one-off scripts (state bucket + live inspection)
├── modules/cloud-run-service/  reusable Cloud Run v2 module (Direct VPC egress)
└── prod/                       production root module
```

| Resource          | File                   | Notes                                                       |
| ----------------- | ---------------------- | ----------------------------------------------------------- |
| Cloud Run API     | `cloud-run.tf`         | `vgmq-prod-api` (`cpu_idle = false`, sticky sessions, 3600s) |
| Postgres          | `sql.tf`               | Cloud SQL Postgres 16, private IP only, EU backups + PITR   |
| Redis             | `redis-vm.tf`          | COS VM (`redis:8-alpine`), persistent AOF disk, no public IP |
| Assets Bucket     | `storage.tf`           | Adopted via `import.sh`; CORS enabled for signed MP3 PUTs   |
| Clips / Covers    | _not managed_          | AWS S3 + CloudFront (`PUBLIC_*` & `CLIPS_*`)                |
| Secrets           | `secrets.tf`           | Generated DB/Redis/JWT; container-only external secrets     |
| Cloud Scheduler   | `scheduler.tf`         | 2 OIDC jobs (`/admin/system/cron/{afk,daily}`)              |
| GitHub OIDC       | `github-oidc.tf`       | Locked to `repository_id` + `environment = prod`, split SAs |

## Public-Repo Security Model

- **Zero defaults with PII or prod IDs** in `variables.tf`; `alert_emails`, `deployer_service_account_email`, `ops_service_account_email`, and WIF/SA outputs are `sensitive = true` so CI `plan` / `output` summaries redact them automatically.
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
   (`apps/api` requires `PATREON_CLIENT_SECRET`, `PATREON_CLIENT_ID`, `VGMQ_CLIENT_URL`, and `PUBLIC_S3_*`/`CLIPS_S3_*` when S3 drivers are active to boot.)
4. Add secret names to `enabled_external_secrets` and re-apply.
5. Enable `pg_trgm` once on Cloud SQL (`CREATE EXTENSION IF NOT EXISTS pg_trgm;`), push Drizzle schema via `cloud-sql-proxy`, then set `api_public_url` and re-apply to enable Google OAuth callback & Cloud Scheduler jobs.

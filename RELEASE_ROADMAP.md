# VGMQ GCP + Cloudflare Production Release Roadmap

Step-by-step checklist from first GCP bootstrap to final production cutover.

> [!CAUTION]
> **Public repository:** Never paste real GCP project IDs, bucket names, email addresses, private IPs, or secret values into this file when updating checkboxes or the Session Log. Use placeholders only (`<project-id>`, `<assets-bucket>`, etc.).

**Downtime summary:**
- **Stages 1–6: Zero downtime.** Legacy prod (SSH server, MySQL, AWS S3/CloudFront, GitHub Pages) keeps running untouched while parallel GCP + Cloudflare Pages infra is built and verified.
- **Stage 7 only:** Short **~5–15 min maintenance window** to freeze legacy MySQL writes, run the final migration, and flip DNS.

---

## Session Handoff Guide

When continuing this release in a new AI session, prompt with:

> `Read RELEASE_ROADMAP.md and let's do the next unchecked step.`

At the end of each completed sub-step, check the box (`- [x]`) and add a brief non-sensitive note in the **Session Log** if any decision or deviation occurred.

---

## Stage 1: Git & GitHub Prep (Zero Prod Impact)

- [x] **1.1** Review [environment.prod.ts](apps/web/src/environments/environment.prod.ts): confirm `apiEndpoint`, `lobbySocketUrl`, `lobbyFileSocketUrl`, and `cdnUrl`, and decide whether to flip the pre-existing `production: false` flag to `true` before tagging `web@v*`.
- [x] **1.2** Rename GitHub's default branch `master` -> `main` and merge/push `feat/monorepo` into `main` (required by `prod` branch rules and post-deploy `HEAD:main` version-bump commits).
- [x] **1.3** Look up the immutable numeric GitHub repository ID (used in `github_repository_id`):
  ```bash
  gh api repos/littlegubs/vgmq --jq '.id'
  ```
- [x] **1.4** Check repo branch protection rules on `main`: ensure `github-actions[bot]` (or workflow `GITHUB_TOKEN`) can push `chore(api|web): bump version ... [skip ci]` commits — otherwise disable/adjust the `Commit version bump` step in `deploy-back.yml` / `deploy-front.yml` before tagging.

---

## Stage 2: GCP Bootstrap & Safe Bucket Adoption (Zero Prod Impact)

- [x] **2.1** Authenticate `gcloud` locally and select your target project:
  ```bash
  gcloud auth login
  gcloud auth application-default login
  gcloud config set project <project-id>
  ```
- [x] **2.2** Create the remote Terraform state bucket in the **same GCP project** (name must be globally unique):
  ```bash
  chmod +x infra/bootstrap/*.sh infra/prod/import.sh
  ./infra/bootstrap/bootstrap.sh <project-id> europe-west1 <project-id>-tfstate
  ```
- [x] **2.3** Run read-only inspection on the live assets bucket and Artifact Registry:
  ```bash
  ./infra/bootstrap/inspect-existing.sh <project-id> <assets-bucket> europe-west1 vgmq
  ```
  - **Stop & Check:**
    - Record exact live `location`, `default_storage_class`, `uniform_bucket_level_access`, and `versioning` (`enabled`).
    - If `cors` or `lifecycle_config` is non-empty on the live bucket, add those rules to `infra/prod/storage.tf` **before** running `terraform apply` so Terraform does not overwrite them.
    - Note whether Artifact Registry repo `vgmq` already exists or says `(not found)`.
- [x] **2.4** Create gitignored `infra/prod/terraform.tfvars`:
  ```bash
  cp infra/prod/terraform.tfvars.example infra/prod/terraform.tfvars
  ```
  - Fill `project_id`, `assets_bucket_name`, exact live `assets_bucket_*` attributes from `2.3`, `public_s3_*` / `clips_s3_*` / `clips_cdn_url`, non-secret OAuth/Discord IDs, and `alert_notification_channels` (opaque `projects/<project-id>/notificationChannels/<id>` resource names for email channels created out-of-band via GCP Console or Cloud Monitoring API so personal emails never enter `tfvars`, `tfstate`, or public CI logs).
  - Set `manage_github_oidc = true` and `github_repository_id = "<id-from-1.3>"`.
  - Keep `api_public_url = ""` and `enabled_external_secrets = []` for the initial apply.
- [x] **2.5** Initialize Terraform remote state and import existing resource(s):
  ```bash
  cd infra/prod
  terraform init -backend-config="bucket=<project-id>-tfstate"
  ```
  - If Artifact Registry repo `vgmq` **already exists** in `2.3`, run:
    ```bash
    ./import.sh <project-id> europe-west1 <assets-bucket> vgmq
    ```
  - If Artifact Registry repo `vgmq` was `(not found)` in `2.3`, import only the bucket:
    ```bash
    terraform import google_storage_bucket.assets <assets-bucket>
    ```
- [x] **2.6** Run `terraform plan` and verify `google_storage_bucket.assets`:
  ```bash
  terraform plan
  ```
  - **Stop & Verify:** `google_storage_bucket.assets` must **not** show `must be replaced`, and must show **no** unintended CORS, lifecycle, or `uniform_bucket_level_access` diff.

---

## Stage 3: First Apply, Initial Image & Secret Manager (Zero Prod Impact)

- [x] **3.1** Enable APIs / ensure Artifact Registry exists, then build & push the initial `api:latest` image (with `--platform linux/amd64` on Apple Silicon Macs) so Cloud Run creation succeeds:
  ```bash
  # Run inside infra/prod if Artifact Registry repo `vgmq` did not exist in 2.3:
  terraform apply -target=google_project_service.required -target=google_artifact_registry_repository.docker

  # From repo root:
  gcloud auth configure-docker europe-west1-docker.pkg.dev --quiet
  docker build --platform linux/amd64 -f apps/api/Dockerfile -t europe-west1-docker.pkg.dev/<project-id>/vgmq/api:latest .
  docker push europe-west1-docker.pkg.dev/<project-id>/vgmq/api:latest
  ```
- [x] **3.2** Run the first full `terraform apply` from `infra/prod`:
  ```bash
  terraform apply
  ```
  - Creates VPC, private Cloud SQL Postgres 16, COS Redis VM, Secret Manager containers + generated DB/Redis/JWT secrets, GitHub OIDC pool + `deployer`/`ops` SAs, and the split Cloud Run services `vgmq-prod-api` (`APP_MODE=http`) and `vgmq-prod-realtime` (`APP_MODE=realtime`) with their dedicated runtime SAs.
  - *(Expected note: initial `vgmq-prod-api` and `vgmq-prod-realtime` revisions fail startup until boot-required external secrets are added in `3.3`–`3.4` — `TWITCH_CLIENT_SECRET` for both services, plus `PATREON_CLIENT_SECRET` and `MAILER_DSN` for `vgmq-prod-api`.)*
- [x] **3.3** Populate external secret versions directly in GCP Secret Manager (zero secrets in `tfstate` or git):
  ```bash
  printf '%s' 'SECRET_VALUE' | gcloud secrets versions add <secret-id> --data-file=- --project=<project-id>
  ```
  - **Boot-required (both services):** `vgmq-prod-twitch-client-secret` (`IgdbHttpService` in `GamesModule`)
  - **Boot-required (`vgmq-prod-api` only):** `vgmq-prod-patreon-client-secret`, `vgmq-prod-mailer-dsn` (`vgmq-prod-realtime` does not mount them)
  - **Media (AWS S3 / Cloudflare R2):** `vgmq-prod-public-s3-id`, `vgmq-prod-public-s3-secret`, `vgmq-prod-clips-s3-id`, `vgmq-prod-clips-s3-secret`
  - **OAuth / IGDB / Bot / Integrations:** `vgmq-prod-google-client-secret`, `vgmq-prod-igdb-webhook-secret`, `vgmq-prod-recaptcha-secret-key`, `vgmq-prod-discord-bot-token`, `vgmq-prod-open-ai-moderation-api-key`, `vgmq-prod-youtube-api-auth`
- [x] **3.4** Add all populated secret env names to `enabled_external_secrets` in `infra/prod/terraform.tfvars` and re-apply:
  ```bash
  terraform apply
  ```
- [x] **3.5** Smoke-test both Cloud Run services:
  ```bash
  curl -i "$(terraform output -raw api_url)"
  curl -i "$(terraform output -raw realtime_url)"
  curl -i "$(terraform output -raw realtime_url)/lobbies"
  ```
  - **Stop & Verify:** `api_url` and `realtime_url` return `200 OK`, `realtime_url/lobbies` returns `404` (HTTP routes disabled on `realtime`), and Cloud Run logs show both services booting cleanly without missing env/secret errors.

---

## Stage 4: GitHub Actions & Cloudflare Pages Setup (Zero Prod Impact)

- [x] **4.1** Create GitHub **`prod`** Environment (`Settings -> Environments -> prod`):
  - Enable **Required reviewers** (add yourself).
  - Restrict **Deployment branches and tags** to: `main`, `infra@v*`, `api@v*`, `web@v*`.
- [x] **4.2** Add **`prod`** Environment **Secrets**:
  - `GCP_WORKLOAD_IDENTITY_PROVIDER`: `terraform output -raw github_workload_identity_provider`
  - `GCP_TERRAFORM_SERVICE_ACCOUNT`: `terraform output -raw github_deployer_service_account`
  - `GCP_OPS_SERVICE_ACCOUNT`: `terraform output -raw github_ops_service_account`
  - `PROD_TFVARS`: `gh secret set PROD_TFVARS --env prod < infra/prod/terraform.tfvars`
  - `CLOUDFLARE_API_TOKEN`: Cloudflare token with `Cloudflare Pages: Edit`
  - `CLOUDFLARE_ACCOUNT_ID`: Cloudflare Account ID
- [x] **4.3** Add **`prod`** Environment **Variables**:
  - Required: `GCP_PROJECT_ID`, `GCP_TFSTATE_BUCKET`
  - Optional (defaults shown): `GCP_REGION` (`europe-west1`), `GCP_ZONE` (`europe-west1-b`), `GCP_ARTIFACT_REGISTRY_REPO` (`vgmq`), `CLOUDFLARE_PAGES_PROJECT` (`vgmq`)
- [x] **4.4** Create Cloudflare Pages project (Direct Upload, name matching `CLOUDFLARE_PAGES_PROJECT`, production branch `main`). Leave `videogamemusicquiz.com` custom domain unattached until Stage 7.
- [x] **4.5** Dry-run all 4 workflows:
  - Run **Infra power (prod)** manually with `action = status` -> approve -> verify Cloud SQL/Redis VM/Cloud Run summary.
  - Tag & push `infra@v0.1.0` -> approve `plan` -> verify `No changes`.
  - Tag & push `api@v<next>` -> approve -> verify Cloud Run revision deploys on both `vgmq-prod-api` and `vgmq-prod-realtime` + version bump commit on `main`.
  - Tag & push `web@v<next>` -> approve -> verify Cloudflare Pages preview/production URL (`*.pages.dev`) + version bump commit on `main`.

---

## Stage 5: Postgres Schema & Dry-Run Data Migration (Zero Prod Impact)

- [x] **5.1** Fetch DB password and open an IAP SSH tunnel through the Redis VM to private Cloud SQL Postgres:
  ```bash
  gcloud secrets versions access latest --secret=vgmq-prod-pg-db-password --project=<project-id>
  gcloud compute ssh vgmq-prod-redis --tunnel-through-iap --zone=europe-west1-b --project=<project-id> -- -N -L 15432:$(terraform -chdir=infra/prod output -raw postgres_private_ip):5432
  ```
- [x] **5.2** Run Drizzle schema migrations (creates `pg_trgm` extension + 21 tables):
  ```bash
  PG_DB_HOST=127.0.0.1 PG_DB_PORT=15432 PG_DB_USER=vgmq PG_DB_NAME=vgmq PG_DB_PASSWORD='<pw>' pnpm --filter @vgmq/db run db:migrate
  ```
- [x] **5.3** Run a dry-run `db:migrate-legacy` from a MySQL dump/local copy into Cloud SQL Postgres (time it for Stage 7 sizing):
  > [!WARNING]
  > `db:migrate-legacy` wipes all Postgres tables first before importing from MySQL.
  ```bash
  LEGACY_DB_HOST=127.0.0.1 LEGACY_DB_PORT=3306 LEGACY_DB_USER=<mysql-user> LEGACY_DB_PASSWORD='<mysql-pw>' LEGACY_DB_NAME=vgmq \
  PG_DB_HOST=127.0.0.1 PG_DB_PORT=15432 PG_DB_USER=vgmq PG_DB_NAME=vgmq PG_DB_PASSWORD='<pw>' \
  pnpm --filter @vgmq/db run db:migrate-legacy
  ```
  - **Stop & Verify:** Check row counts in Postgres (`users`, `games`, `musics`, `game_to_musics`, `user_games`, `lobby_reports`).
- [x] **5.4** Smoke-test both Cloud Run services (`*.run.app` URLs): REST (`/games/search-index`, auth, lobby creation, admin signed MP3 upload) on `api_url`, and Socket.IO gameplay, S3/R2/CloudFront clips + covers, and answer reveals on `realtime_url`.

---

## Stage 6: Pre-Cutover Prep (Zero Prod Impact)

- [x] **6.1** Upgrade `sql_tier` in `infra/prod/terraform.tfvars` from `db-f1-micro` to `db-g1-small` (or chosen prod tier), sync `PROD_TFVARS`, tag `infra@v...`, review plan, and dispatch `apply`.
- [x] **6.2** Verify external OAuth & webhook URLs point to `https://api.videogamemusicquiz.com` (Google OAuth callback `/oauth/google/callback`, Patreon redirect URI, IGDB webhook).
- [x] **6.3** Lower DNS TTL (e.g., `60s`) on `videogamemusicquiz.com`, `api.videogamemusicquiz.com`, and `ws.videogamemusicquiz.com` ahead of cutover.
- [x] **6.4** Prepare Cloud Run custom domain mappings for `api.videogamemusicquiz.com` -> `vgmq-prod-api` and `ws.videogamemusicquiz.com` -> `vgmq-prod-realtime` (`ws.` is a brand-new subdomain, so it can be mapped & SSL-verified right in Stage 6 with zero legacy impact; keep Cloudflare proxy **DNS-only / grey cloud** for Google-managed SSL cert verification and WebSocket traffic).

---

## Stage 7: Final Cutover (Maintenance Window ~5–15 min)

- [x] **7.1** Put legacy prod in maintenance: stop `vgmq-api` on the legacy SSH server (`pm2 stop all`) so legacy MySQL accepts zero new writes. Keep MySQL intact for instant rollback.
- [x] **7.2** Take a fresh MySQL dump from the frozen legacy DB, load it locally/into the migration source, and run the final `db:migrate-legacy` through the IAP tunnel into Cloud SQL Postgres.
  > **Stop & Lock:** Never run `db:migrate-legacy` again after Stage 7 opens live traffic.
- [x] **7.3** Flip / verify DNS:
  - `api.videogamemusicquiz.com` -> Cloud Run `vgmq-prod-api` domain mapping.
  - `ws.videogamemusicquiz.com` -> Cloud Run `vgmq-prod-realtime` domain mapping (verify live CNAME & HTTPS/WSS).
  - `videogamemusicquiz.com` -> Cloudflare Pages custom domain (attach domain in Cloudflare Pages).
- [x] **7.4** Enable Google OAuth callback & daily Cloud Scheduler job (`vgmq-prod-daily-maintenance`; hourly AFK cleanup now runs in-process on `vgmq-prod-realtime`):
  - Set `api_public_url = "https://api.videogamemusicquiz.com"` in `infra/prod/terraform.tfvars`.
  - Sync `PROD_TFVARS` (`gh secret set PROD_TFVARS --env prod < infra/prod/terraform.tfvars`).
  - Push `infra@v...` tag -> inspect plan -> dispatch `Terraform (prod)` with `action = apply`.
- [x] **7.5** Live production verification:
  - `https://videogamemusicquiz.com` loads with valid HTTPS, deep links (e.g. `/games`, `/create`) return `200 OK`, and `/` polls `https://api.videogamemusicquiz.com/lobbies` without opening a WebSocket on `ws.videogamemusicquiz.com`.
  - Login + Google/Patreon OAuth callback work.
  - Play a full 5-music lobby end-to-end (autocomplete, Hint Mode, clips/covers/reveals, results, chat).
  - Test an admin signed MP3 upload (confirms GCS bucket CORS + `signBlob`).
  - Trigger scheduler sanity check: `gcloud scheduler jobs run vgmq-prod-daily-maintenance --location=europe-west1 --project=<project-id>`.
  - Verify Cloud Run logs & Cloud Monitoring alerts are clean.

---

## Stage 8: Rollback & Post-Cutover Cleanup

**Instant Rollback (only if Stage 7 fails before significant new Postgres writes):**
1. Point `api.videogamemusicquiz.com` DNS back to the legacy SSH server IP and `videogamemusicquiz.com` back to GitHub Pages.
2. Start legacy `vgmq-api` (`pm2 start`) — legacy MySQL was kept untouched.

- [ ] **8.1** Monitor 48–72h (Cloud Run error rate/CPU/RAM, Cloud SQL connections & disk, Redis VM memory, GCP billing).
- [ ] **8.2** Decommission legacy SSH server, legacy MySQL database, and legacy `vgmq-api` deploy workflow once stable.
- [ ] **8.3** *(Optional)* Remove legacy `angular-cli-ghpages` / `deploy:web` fallback from `apps/web` once GitHub Pages is retired.

---

## Session Log

*(Record completed stages/dates or non-sensitive deviations here — never commit real IDs, emails, or secrets.)*

- **2026-12-17 (Step 1.1):** Confirmed prod URLs in `apps/web/src/environments/environment.prod.ts`, removed unused `lobbyFileSocketUrl` from both `environment.ts` and `environment.prod.ts`, removed the stale `!environment.production` auth guards in `login.component.ts` and `api.interceptor.ts`, and flipped `production: true`.
- **2026-12-17 (Step 1.2):** Renamed GitHub default branch `master` -> `main`, synced local `main`, replayed `feat/monorepo` onto `main` (`0ea9291`) with linear history while keeping `47fa4a1` (`vgmq-api` history & tags) intact and dropping the duplicate `0b0f6cd` commit, and committed `RELEASE_ROADMAP.md`.
- **2026-12-18 (Step 1.3):** Recorded immutable GitHub repository ID for Step 2.4 `github_repository_id`.
- **2026-12-18 (Step 1.4):** Removed `required_pull_request_reviews` from `main` branch protection (keeping force-push and branch-deletion protection enabled) so `github-actions[bot]` can push post-deploy version-bump commits.
- **2026-12-18 (Step 2.1):** Authenticated local `gcloud` CLI and Application Default Credentials (ADC) and selected target `<project-id>`.
- **2026-12-18 (Step 2.2):** Enabled core GCP APIs and created remote Terraform state bucket `gs://<project-id>-tfstate` in `europe-west1` via `infra/bootstrap/bootstrap.sh`.
- **2026-12-18 (Step 2.3):** Inspected live assets bucket (EU / STANDARD / UBLA=true / versioning=false / soft_delete=7d / public_access_prevention=enforced; no live CORS or lifecycle rules), added `public_access_prevention = "enforced"` to `infra/prod/storage.tf`, and confirmed Artifact Registry repo `vgmq` and Workload Identity pools do not exist yet (import bucket only in Step 2.5).
- **2026-12-21 (Architecture & Roadmap alignment):** Aligned Stages 3–7 for the split Cloud Run architecture (`vgmq-prod-api` HTTP + `vgmq-prod-realtime` WS/BullMQ on `ws.videogamemusicquiz.com`, `lobbySocketUrl` updated in `apps/web/src/environments/environment.prod.ts`, `LobbyListSocket` replaced by HTTP polling, `vgmq-prod-realtime` scoped to realtime secrets only, and `vgmq-prod-hourly-afk` replaced by in-process `LobbyAfkService` leaving `vgmq-prod-daily-maintenance`).
- **2026-12-22 (Step 2.4):** Created out-of-band Cloud Monitoring email notification channels in GCP and switched Terraform (`monitoring.tf` / `variables.tf`) to opaque `alert_notification_channels` resource names so personal emails never enter `tfvars`, `tfstate`, or public CI logs; populated gitignored `infra/prod/terraform.tfvars` with `manage_github_oidc = true`, `github_repository_id`, live bucket attributes, storage coordinates, OAuth/Discord IDs, and empty `api_public_url` / `enabled_external_secrets`.
- **2026-12-24 (Step 2.5):** Installed Terraform 1.17.3 via `hashicorp/tap/terraform`, aligned `.github/workflows/terraform.yml` (`1.14.4` -> `1.17.3`), switched `google_secret_manager_secret_iam_member.api` in `infra/prod/iam.tf` to static `for_each = toset(local.all_secret_names)` to unblock pre-apply import, initialized GCS remote state (`gs://<project-id>-tfstate`, prefix `prod`), and imported `google_storage_bucket.assets` (`<assets-bucket>` only; skipped Artifact Registry repo per Step 2.3).
- **2026-12-25 (Step 2.6):** Ran `terraform plan` (`145 to add, 1 to change, 0 to destroy`); verified `google_storage_bucket.assets` is updated in-place only (default labels, intended PUT/OPTIONS CORS for `client_url`, explicit `versioning.enabled = false`) with no replacement or unintended UBLA/lifecycle diff; flagged cost/config review items (notably unbounded Cloud SQL `disk_autoresize_limit = 0`) ahead of Stage 3.
- **2026-12-26 (Step 3.1):** Enabled required GCP APIs and created Artifact Registry repo `vgmq` in `europe-west1` via targeted `terraform apply`, then built (`linux/amd64`) and pushed `europe-west1-docker.pkg.dev/<project-id>/vgmq/api:latest`.
- **2026-12-26 (Step 3.2):** Ran first full `terraform apply` (created VPC, Private Service Access, Cloud SQL Postgres 16 + DB/user, COS Redis VM + disk/snapshots, AR Docker Hub mirror, 17 Secret Manager containers + 4 generated secret versions, GitHub OIDC + `deployer`/`ops` SAs, 10 Cloud Monitoring alerts, and updated `google_storage_bucket.assets` in-place). Live Cloud Run logs verified Postgres and Redis VPC connectivity; both `vgmq-prod-api` (`MAILER_DSN`/`PATREON_CLIENT_SECRET`) and `vgmq-prod-realtime` (`TWITCH_CLIENT_SECRET` via `IgdbHttpService`) hit the expected pre-3.3 startup failure and were untainted in state so Step 3.4 updates both in-place and completes their IAM invoker bindings.
- **2026-12-26 (Steps 3.3–3.5):** Verified all 13 external secrets populated in Secret Manager and wired them into `enabled_external_secrets` in `infra/prod/terraform.tfvars`. Switched `scheduler_invoker` in `infra/prod/scheduler.tf` from v1 `google_cloud_run_service_iam_member` to `google_cloud_run_v2_service_iam_member` after the v1 resource hung on apply; `terraform apply` completed cleanly (`0` destroys) with both Cloud Run services updated in-place and all `run.invoker` IAM bindings attached. Smoke-tested both services: `api_url` returned `200`, `realtime_url` returned `200`, `realtime_url/lobbies` returned `404`, and Cloud Run logs confirmed clean startup (`APP_MODE=http` and `APP_MODE=realtime`, zero errors).
- **2026-12-26 (Steps 4.1–4.3):** Verified and finalized GitHub `prod` environment protection rules (`required_reviewers` enabled and `api@v*` / `web@v*` fixed from `branch` to `tag` alongside `main` branch and `infra@v*` tag). Set all 6 `prod` environment secrets (`GCP_WORKLOAD_IDENTITY_PROVIDER`, `GCP_TERRAFORM_SERVICE_ACCOUNT`, `GCP_OPS_SERVICE_ACCOUNT`, `PROD_TFVARS`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`) and required variables (`GCP_PROJECT_ID`, `GCP_TFSTATE_BUCKET`, leaving optional variables on workflow defaults).
- **2026-12-26 (Step 4.4):** Created Cloudflare Pages Direct Upload project `vgmq` (production branch `main`, leaving `videogamemusicquiz.com` custom domain unattached until Stage 7).
- **2026-12-28 (Step 4.5):** Completed dry-runs of all 4 workflows via `prod` Required Reviewers approval: `Infra power (prod)` (`action = status`), `Terraform (prod)` (`infra@v0.1.0`, `No changes`), `Deploy Back` (`api@v0.31.1` deployed to both `vgmq-prod-api` and `vgmq-prod-realtime` + version bump commit on `main`), and `Deploy Front` (`web@v0.25.1` deployed to Cloudflare Pages `vgmq.pages.dev` + version bump commit on `main`).
- **2026-12-28 (Steps 5.1–5.4):** Opened IAP SSH tunnel via `vgmq-prod-redis` to private Cloud SQL Postgres 16 (`db-f1-micro`), ran Drizzle `db:migrate` (verified `pg_trgm` + 21 tables + 1 migration entry), and timed dry-run `db:migrate-legacy` from local legacy MySQL in `1253.4s` (~20m54s: `262,828` files with `917` collapsed paths, `20,545` users, `60` oauth_patreon, `4` lobby_reports, `15,029` games with `11,349` having `player_count > 0`, `21,292` game_alternative_names, `6,900` game_albums, `256,918` musics, `265,443` game_to_musics with `1` skipped, `99` music_accuracies, `1,045,876` user_games — Stage 6.1 tier upgrade + local NumPy for IAP will improve Stage 7 speed, or size the Stage 7 window accordingly). Smoke-tested `vgmq-prod-api` and `vgmq-prod-realtime` via Option A Node script (`api@v0.31.2` fixed missing `ca-certificates` + `SSL_CERT_FILE` in `apps/api/Dockerfile` for static `ffmpeg` HTTPS TLS and added sanitized `stderr` logging in `LobbyProcessor`): verified unauthenticated `/` `200` on both services (`realtime_url/lobbies` `404`), JWT-authenticated `/games/search-index` `200`/`304` (`11,657` games, `2,524` collections), `/lobbies?query=` `200` (`EASY`, `MEDIUM`, `HARD`, `ALL`), `/admin/games/:slug/musics/upload-urls` `200` GCS `signBlob` URL (without `PUT`/`finalize`), `/lobbies/create` `201`, Socket.IO `join`/`play`/`bufferMusic` (GCS -> `ffmpeg` -> S3/R2 clip `200` from CloudFront) + `enableHintMode` + `lobbyAnswer` reveal + IGDB cover `200`, `leave` cleanup, and clean Cloud Run logs (zero 5xx/DB/Redis/ffmpeg errors; browser reCAPTCHA login, OAuth callbacks, and live browser GCS `PUT` CORS remain verified at Stage 7.5).
- **2026-12-29 (Step 6.1):** Set `sql_tier = "db-g1-small"` in gitignored `infra/prod/terraform.tfvars` (keeping `sql_max_connections = 25`), synced `PROD_TFVARS`, committed `bucket_size_alert_bytes = 2.5e12` (already matched live state) + Stage 5 roadmap updates, and tagged `infra@v0.2.0` (`Plan`: `0 to add, 2 to change, 0 to destroy`). Fixed a pre-checkout `working-directory` bug on `Verify infra tag` in `.github/workflows/terraform.yml` (`working-directory: .`), tagged `infra@v0.2.1`, and applied via `Terraform (prod)` (`Apply complete! Resources: 0 added, 2 changed, 0 destroyed` — Cloud SQL resized in-place to `db-g1-small` in ~5m and removed stale Stage-5 `metadata["ssh-keys"]` from `vgmq-prod-redis` in-place).
- **2026-12-29 (Step 6.2):** Verified route parity between legacy `vgmq-api` and `apps/api` (Google OAuth callback `https://api.videogamemusicquiz.com/oauth/google/callback`, Patreon frontend redirect URI `https://videogamemusicquiz.com/oauth/patreon`, IGDB webhooks `/games/webhook/update` & `/games/webhook/delete`) and confirmed external OAuth/webhook secrets and IGDB webhooks match.
- **2026-12-29 (Step 6.3):** Verified authoritative Cloudflare DNS TTLs: `videogamemusicquiz.com`, `api.videogamemusicquiz.com`, and `www.videogamemusicquiz.com` are already Cloudflare-proxied (orange cloud, fixed `Auto` = `300s` TTL — cannot be lowered while proxied, and `api.` stays proxied until Step 7.3), and `ws.videogamemusicquiz.com` does not exist yet (will be created as DNS-only with `60s` TTL in Step 6.4). No DNS edits needed in 6.3.
- **2026-12-29 (Step 6.4):** Mapped `ws.videogamemusicquiz.com` -> `vgmq-prod-realtime` in Cloud Run, added DNS-only `CNAME ws -> ghs.googlehosted.com.` (`TTL 300s`) in Cloudflare, and verified Google Trust Services TLSv1.3 certificate + green status (`api.videogamemusicquiz.com` DNS stays untouched on legacy prod until Step 7.3).
- **2026-12-30 (Step 7.1):** Stopped legacy `vgmq-api` on the legacy SSH server (maintenance window started) while keeping legacy MySQL running and untouched for final dump and instant rollback.
- **2026-12-30 (Step 7.2):** Loaded the frozen production MySQL dump locally and ran the final `db:migrate-legacy` through the compressed IAP tunnel into Cloud SQL Postgres in `1277s` (~21m17s, exit 0) after updating `packages/db/src/migrate-legacy/` to keyset-paginate `music_accuracy`, bulk-insert `music_accuracies` / `user_games` via `unnest`, drop/recreate secondary indexes around bulk load, and set `synchronous_commit=off` with a final WAL flush. Verified exact Postgres counts, `2026-12-30` `max_created_at` freshness, and all 4 rebuilt indexes: `318,276` files (`912` collapsed), `30,018` users, `102` oauth_patreon, `302` lobby_reports, `17,512` games (`13,724` with `player_count > 0`), `24,499` game_alternative_names, `8,719` game_albums, `311,194` musics, `321,502` game_to_musics (`2` skipped), `6,780,382` music_accuracies, `1,432,982` user_games.
- **2026-12-30 (Step 7.3):** Switched `api.videogamemusicquiz.com` in Cloudflare to DNS-only `CNAME -> ghs.googlehosted.com.`, recreated the Cloud Run domain mapping for `vgmq-prod-api` to reset the 24h cert backoff, and verified Google Trust Services TLSv1.3 + HTTP/2 `200` on `/` and `401` on `/lobbies`. Verified `ws.videogamemusicquiz.com` (`200`, Google Frontend) and attached `videogamemusicquiz.com` to Cloudflare Pages (`200` on `/` and `/games`).
- **2026-12-30 (Step 7.4):** Cancelled stalled `Terraform (prod)` queue run for `infra@v0.3.0`, confirmed `PROD_TFVARS` synced with `api_public_url = "https://api.videogamemusicquiz.com"`, and ran local `terraform apply` (`1 added, 3 changed, 0 destroyed` — created `vgmq-prod-daily-maintenance`, injected `GOOGLE_CALLBACK_URL` + scheduler env vars into `vgmq-prod-api` and `vgmq-prod-realtime`, and cleared stale `ssh-keys` metadata on `vgmq-prod-redis`). Verified `https://api.videogamemusicquiz.com/oauth/google` returns `302` redirecting to `accounts.google.com` with `/oauth/google/callback`, plus `200` on both `api.` and `ws.` roots.
- **2026-12-31 (Step 7.5):** Completed live production verification (Stage 7 cutover complete; entering Stage 8 post-cutover monitoring).

###############################################################################
# Variables — ZERO personal emails, project IDs, or credentials in defaults.
# Supply environment-specific values via gitignored `terraform.tfvars` or GitHub
# `prod` Environment variables at plan/apply time.
###############################################################################

variable "project_id" {
  description = "GCP project id."
  type        = string
}

variable "region" {
  description = "Region for Cloud Run, Cloud SQL, Redis VM, and Artifact Registry."
  type        = string
  default     = "europe-west1"
}

variable "zone" {
  description = "Zone for the Redis VM and its persistent disk. Must be inside var.region."
  type        = string
  default     = "europe-west1-b"
}

###############################################################################
# Existing resources adopted by Terraform (see import.sh)
###############################################################################

variable "artifact_registry_repo" {
  description = "Artifact Registry Docker repository holding the API images."
  type        = string
  default     = "vgmq"
}

variable "assets_bucket_name" {
  description = "Pre-existing GCS bucket holding private music files. Adopted via `terraform import`."
  type        = string
}

variable "assets_bucket_location" {
  description = "Live location of the existing assets bucket (must match live value)."
  type        = string
  default     = "EU"
}

variable "assets_bucket_storage_class" {
  description = "Live default storage class of the existing assets bucket."
  type        = string
  default     = "STANDARD"
}

variable "assets_bucket_uniform_access" {
  description = "Live uniform bucket-level access flag of the existing assets bucket."
  type        = bool
  default     = true
}

variable "assets_bucket_versioning" {
  description = "Live object versioning flag of the existing assets bucket."
  type        = bool
  default     = false
}

###############################################################################
# AWS S3 + CloudFront (album covers + clips) — not managed by Terraform
###############################################################################

variable "public_s3_bucket" {
  description = "S3 bucket holding album covers (PUBLIC_S3_BUCKET). Leave empty to keep GCS fallback until configured."
  type        = string
  default     = ""
}

variable "public_s3_region" {
  description = "AWS region of the album covers S3 bucket (PUBLIC_S3_REGION)."
  type        = string
  default     = "eu-west-3"
}

variable "clips_s3_bucket" {
  description = "S3-compatible bucket holding round clips (CLIPS_S3_BUCKET)."
  type        = string
  default     = ""
}

variable "clips_s3_region" {
  description = "Region of the clips bucket (CLIPS_S3_REGION)."
  type        = string
  default     = "eu-west-3"
}

variable "clips_s3_endpoint" {
  description = "Optional custom S3 endpoint for clips (CLIPS_S3_ENDPOINT)."
  type        = string
  default     = ""
}

variable "clips_cdn_url" {
  description = "Public CloudFront CDN URL serving clips, without a trailing slash (CLIPS_CDN_URL)."
  type        = string
  default     = ""

  validation {
    condition     = var.clips_cdn_url == "" || !endswith(var.clips_cdn_url, "/")
    error_message = "clips_cdn_url must not end with a slash."
  }
}

###############################################################################
# Postgres (Cloud SQL)
###############################################################################

variable "sql_tier" {
  description = "Cloud SQL machine type (db-f1-micro for test, db-g1-small+ before real traffic)."
  type        = string
  default     = "db-f1-micro"
}

variable "sql_disk_size_gb" {
  description = "Cloud SQL data disk size in GB (10 minimum; Cloud SQL disks can only grow)."
  type        = number
  default     = 10
}

variable "sql_disk_autoresize_limit_gb" {
  description = "Upper cap in GB for Cloud SQL automatic disk growth (0 = unlimited)."
  type        = number
  default     = 50
}

variable "sql_database_name" {
  description = "Postgres database name (PG_DB_NAME)."
  type        = string
  default     = "vgmq"
}

variable "sql_user" {
  description = "Application database user (PG_DB_USER)."
  type        = string
  default     = "vgmq"
}

variable "sql_backup_retained_count" {
  description = "Number of automated backups retained."
  type        = number
  default     = 7
}

variable "sql_max_connections" {
  description = "Postgres max_connections flag (sized for sql_tier RAM)."
  type        = number
  default     = 25
}

###############################################################################
# Alerting (monitoring.tf)
###############################################################################

variable "alert_notification_channels" {
  description = "Pre-created Cloud Monitoring notification channel resource names (projects/<project-id>/notificationChannels/<id>). Channels are created out-of-band so personal emails never enter tfvars, tfstate, or public CI logs."
  type        = list(string)
  default     = []

  validation {
    condition = alltrue([
      for ch in var.alert_notification_channels :
      can(regex("^projects/[^/]+/notificationChannels/[0-9]+$", ch))
    ])
    error_message = "Each alert_notification_channels entry must be a Cloud Monitoring channel resource name (projects/<project-id>/notificationChannels/<id>), not an email address."
  }
}

variable "bucket_size_alert_bytes" {
  description = "GCS bucket size threshold in bytes (default 2.5 TB)."
  type        = number
  default     = 2.5e12
}

variable "bucket_egress_alert_bytes_per_hour" {
  description = "GCS bucket egress threshold in bytes/hour (default 2 GiB/hour)."
  type        = number
  default     = 2147483648
}

###############################################################################
# Redis VM
###############################################################################

variable "redis_machine_type" {
  description = "Compute Engine machine type for the Redis VM."
  type        = string
  default     = "e2-small"
}

variable "redis_data_disk_size_gb" {
  description = "Persistent disk size in GB mounted at /mnt/disks/redis (AOF + RDB)."
  type        = number
  default     = 10
}

variable "redis_maxmemory_mb" {
  description = "Redis maxmemory in MB (leave headroom below VM RAM for OS + AOF rewrites)."
  type        = number
  default     = 768
}

variable "redis_image" {
  description = "Redis image path relative to Docker Hub (pulled through the AR mirror)."
  type        = string
  default     = "library/redis:8-alpine"
}

###############################################################################
# Cloud Run & Public URLs
###############################################################################

variable "image_tag" {
  description = "Initial container tag when creating Cloud Run. Subsequent revisions are deployed by CI."
  type        = string
  default     = "latest"
}

variable "client_url" {
  description = "Public frontend URL without a trailing slash (VGMQ_CLIENT_URL and assets bucket CORS origin)."
  type        = string
  default     = ""

  validation {
    condition     = var.client_url == "" || !endswith(var.client_url, "/")
    error_message = "client_url must not end with a slash."
  }
}

variable "cors_allow_origin" {
  description = "Regex string passed to CORS_ALLOW_ORIGIN in apps/api (falls back to client_url when empty)."
  type        = string
  default     = ""
}

variable "api_public_url" {
  description = "Public API URL without a trailing slash (used for GOOGLE_CALLBACK_URL and Cloud Scheduler OIDC audience)."
  type        = string
  default     = ""

  validation {
    condition     = var.api_public_url == "" || !endswith(var.api_public_url, "/")
    error_message = "api_public_url must not end with a slash."
  }
}

###############################################################################
# Non-secret third-party configuration
###############################################################################

variable "google_client_id" {
  description = "Google OAuth client id (GOOGLE_CLIENT_ID)."
  type        = string
  default     = ""
}

variable "twitch_client_id" {
  description = "Twitch / IGDB client id (TWITCH_CLIENT_ID)."
  type        = string
  default     = ""
}

variable "patreon_client_id" {
  description = "Patreon OAuth client id (PATREON_CLIENT_ID)."
  type        = string
  default     = ""
}

variable "patreon_tier_1_id" {
  description = "Patreon tier 1 id (PATREON_TIER_1_ID)."
  type        = string
  default     = ""
}

variable "patreon_tier_2_id" {
  description = "Patreon tier 2 id (PATREON_TIER_2_ID)."
  type        = string
  default     = ""
}

variable "patreon_tier_1_free_access" {
  description = "Comma-separated user IDs granted free tier-1 Patreon perks (PATREON_TIER_1_FREE_ACCESS)."
  type        = string
  default     = ""
}

variable "discord_mods_channel_id" {
  description = "Discord channel ID for mod/catalog notifications (DISCORD_MODS_CHANNEL_ID)."
  type        = string
  default     = ""
}

variable "discord_gubs_id" {
  description = "Discord user ID mentioned on purge alerts (DISCORD_GUBS_ID)."
  type        = string
  default     = ""
}

###############################################################################
# External Secret Manager bindings
#
# Values are NEVER passed through Terraform or stored in terraform.tfstate.
# Add versions directly in Secret Manager (`gcloud secrets versions add ...`),
# then list the secret names below to wire them into Cloud Run.
###############################################################################

variable "enabled_external_secrets" {
  description = "Names of external Secret Manager secrets whose versions exist and should be mounted into Cloud Run."
  type        = list(string)
  default     = []

  validation {
    condition = alltrue([
      for name in var.enabled_external_secrets : contains([
        "GOOGLE_CLIENT_SECRET",
        "TWITCH_CLIENT_SECRET",
        "IGDB_WEBHOOK_SECRET",
        "PATREON_CLIENT_SECRET",
        "MAILER_DSN",
        "RECAPTCHA_SECRET_KEY",
        "DISCORD_BOT_TOKEN",
        "OPEN_AI_MODERATION_API_KEY",
        "YOUTUBE_API_AUTH",
        "PUBLIC_S3_ID",
        "PUBLIC_S3_SECRET",
        "CLIPS_S3_ID",
        "CLIPS_S3_SECRET",
      ], name)
    ])
    error_message = "enabled_external_secrets contains an unknown secret name."
  }
}

###############################################################################
# GitHub OIDC (Workload Identity Federation)
###############################################################################

variable "manage_github_oidc" {
  description = "Create the GitHub Workload Identity pool/provider and deployer/ops service accounts."
  type        = bool
  default     = false
}

variable "github_repository" {
  description = "owner/repo allowed to impersonate the CI service accounts."
  type        = string
  default     = "littlegubs/vgmq"
}

variable "github_repository_id" {
  description = "Immutable numeric GitHub repository ID for OIDC attribute_condition (recommended for public repos)."
  type        = string
  default     = ""
}

variable "github_environment" {
  description = "GitHub Actions environment name required in OIDC attribute_condition."
  type        = string
  default     = "prod"
}

variable "ops_service_account_email" {
  description = "Existing CI deploy/power SA email (when manage_github_oidc = false)."
  type        = string
  sensitive   = true
  default     = ""
}

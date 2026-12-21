###############################################################################
# Secret Manager
#
# Generated secrets (DB, Redis, JWT) are created by random_password and stored
# in Secret Manager.
#
# External secrets (OAuth, SMTP, S3, Discord, etc.) are created as *containers
# only* (no secret_version in Terraform) so credentials never pass through
# GitHub Actions variables or terraform.tfstate. Populate versions directly via
# `gcloud secrets versions add` and list ready names in enabled_external_secrets.
###############################################################################

resource "random_password" "db" {
  length           = 32
  override_special = "-_.~"
  special          = true
}

resource "random_password" "redis" {
  length  = 48
  special = false # safe to inline in redis.conf without quoting
}

resource "random_password" "jwt" {
  length  = 64
  special = false
}

resource "random_password" "jwt_refresh" {
  length  = 64
  special = false
}

locals {
  generated_secret_names = [
    "PG_DB_PASSWORD",
    "REDIS_PASSWORD",
    "JWT_SECRET",
    "JWT_REFRESH_TOKEN_SECRET",
  ]

  generated_secret_values = {
    PG_DB_PASSWORD           = random_password.db.result
    REDIS_PASSWORD           = random_password.redis.result
    JWT_SECRET               = random_password.jwt.result
    JWT_REFRESH_TOKEN_SECRET = random_password.jwt_refresh.result
  }

  external_secret_names = [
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
  ]

  all_secret_names = concat(local.generated_secret_names, local.external_secret_names)

  # Subset required by vgmq-prod-realtime (excludes HTTP-only auth/mail/OAuth/moderation secrets).
  realtime_generated_secret_names = [
    "PG_DB_PASSWORD",
    "REDIS_PASSWORD",
    "JWT_SECRET",
  ]

  realtime_external_secret_names = [
    "TWITCH_CLIENT_SECRET",
    "DISCORD_BOT_TOKEN",
    "YOUTUBE_API_AUTH",
    "PUBLIC_S3_ID",
    "PUBLIC_S3_SECRET",
    "CLIPS_S3_ID",
    "CLIPS_S3_SECRET",
  ]

  realtime_all_secret_names = concat(
    local.realtime_generated_secret_names,
    local.realtime_external_secret_names,
  )
}

resource "google_secret_manager_secret" "app" {
  for_each = toset(local.all_secret_names)

  secret_id = "${local.prefix}-${lower(replace(each.value, "_", "-"))}"

  labels = {
    key = lower(replace(each.value, "_", "-"))
  }

  # Pinned to var.region so secrets never leave the EU. Replication is immutable.
  replication {
    user_managed {
      replicas {
        location = var.region
      }
    }
  }

  depends_on = [google_project_service.required]
}

resource "google_secret_manager_secret_version" "generated" {
  for_each = toset(local.generated_secret_names)

  secret      = google_secret_manager_secret.app[each.value].id
  secret_data = local.generated_secret_values[each.value]

  deletion_policy = "DISABLE"
}

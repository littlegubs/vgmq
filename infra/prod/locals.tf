locals {
  prefix         = "vgmq-prod"
  container_port = 3000

  artifact_registry_host = "${var.region}-docker.pkg.dev"
  image_repo             = "${local.artifact_registry_host}/${var.project_id}/${var.artifact_registry_repo}"
  dockerhub_mirror_repo  = "${local.prefix}-dockerhub"
  redis_image_url        = "${local.artifact_registry_host}/${var.project_id}/${local.dockerhub_mirror_repo}/${var.redis_image}"

  db_env = {
    PG_DB_HOST     = google_sql_database_instance.postgres.private_ip_address
    PG_DB_PORT     = "5432"
    PG_DB_NAME     = var.sql_database_name
    PG_DB_USER     = var.sql_user
    PG_DB_SSL      = "false"
    PG_DB_POOL_MAX = "8"
  }

  redis_env = {
    REDIS_HOST = google_compute_address.redis_internal.address
    REDIS_PORT = "6379"
  }

  public_s3_ready = var.public_s3_bucket != "" && alltrue([
    for name in ["PUBLIC_S3_ID", "PUBLIC_S3_SECRET"] :
    contains(var.enabled_external_secrets, name)
  ])

  clips_s3_ready = var.clips_s3_bucket != "" && alltrue([
    for name in ["CLIPS_S3_ID", "CLIPS_S3_SECRET"] :
    contains(var.enabled_external_secrets, name)
  ])

  storage_env = merge(
    {
      # Keyless ADC: no PRIVATE_GCS_KEYFILE_PATH needed.
      PRIVATE_STORAGE_PROVIDER = "gcs"
      PRIVATE_GCS_PROJECT_ID   = var.project_id
      PRIVATE_GCS_BUCKET       = google_storage_bucket.assets.name
    },
    local.public_s3_ready ? {
      PUBLIC_STORAGE_PROVIDER = "s3"
      PUBLIC_S3_BUCKET        = var.public_s3_bucket
      PUBLIC_S3_REGION        = var.public_s3_region
      } : {
      # Safe boot fallback until PUBLIC_S3_* secrets are added to Secret Manager.
      PUBLIC_STORAGE_PROVIDER = "gcs"
      PUBLIC_GCS_PROJECT_ID   = var.project_id
      PUBLIC_GCS_BUCKET       = google_storage_bucket.assets.name
    },
    local.clips_s3_ready ? {
      CLIPS_STORAGE_PROVIDER = "s3"
      CLIPS_S3_BUCKET        = var.clips_s3_bucket
      CLIPS_S3_REGION        = var.clips_s3_region
      } : {
      CLIPS_STORAGE_PROVIDER   = "local"
      CLIPS_LOCAL_STORAGE_PATH = "/tmp/vgmq-clips"
    },
  )

  google_callback_url = (
    var.api_public_url != "" &&
    var.google_client_id != "" &&
    contains(var.enabled_external_secrets, "GOOGLE_CLIENT_SECRET")
  ) ? "${var.api_public_url}/oauth/google/callback" : ""

  optional_plain_env = {
    for k, v in {
      CORS_ALLOW_ORIGIN          = var.cors_allow_origin != "" ? var.cors_allow_origin : (var.client_url != "" ? var.client_url : "^$")
      VGMQ_CLIENT_URL            = var.client_url
      CLIPS_S3_ENDPOINT          = local.clips_s3_ready ? var.clips_s3_endpoint : ""
      CLIPS_CDN_URL              = var.clips_cdn_url
      GOOGLE_CLIENT_ID           = var.google_client_id
      GOOGLE_CALLBACK_URL        = local.google_callback_url
      TWITCH_CLIENT_ID           = var.twitch_client_id
      PATREON_CLIENT_ID          = var.patreon_client_id
      PATREON_TIER_1_ID          = var.patreon_tier_1_id
      PATREON_TIER_2_ID          = var.patreon_tier_2_id
      PATREON_TIER_1_FREE_ACCESS = var.patreon_tier_1_free_access
      DISCORD_MODS_CHANNEL_ID    = var.discord_mods_channel_id
      DISCORD_GUBS_ID            = var.discord_gubs_id
    } : k => v if v != ""
  }

  log_env = {
    ENV        = "prod"
    LOG_LEVEL  = "info"
    LOG_PRETTY = "false"
  }
}

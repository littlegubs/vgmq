###############################################################################
# Split Cloud Run services — vgmq-prod-api (HTTP) & vgmq-prod-realtime (WS)
#
# Both services run the same container image built from apps/api/Dockerfile,
# differentiated by APP_MODE:
#   - vgmq-prod-api      (APP_MODE=http,     cpu_idle=true,  1 vCPU / 1 GiB)
#   - vgmq-prod-realtime (APP_MODE=realtime, cpu_idle=false, 1 vCPU / 1 GiB)
#
# HTTP endpoints talk to live sockets via @socket.io/redis-emitter (Redis Pub/Sub).
# Scaling > 1 on realtime is supported via RedisIoAdapter + Redis/BullMQ state.
###############################################################################

locals {
  api_secret_names = concat(local.generated_secret_names, var.enabled_external_secrets)

  api_secret_env = {
    for name in local.api_secret_names :
    name => google_secret_manager_secret.app[name].secret_id
  }

  realtime_secret_names = concat(
    local.realtime_generated_secret_names,
    [
      for name in var.enabled_external_secrets :
      name if contains(local.realtime_external_secret_names, name)
    ],
  )

  realtime_secret_env = {
    for name in local.realtime_secret_names :
    name => google_secret_manager_secret.app[name].secret_id
  }
}

module "api" {
  source = "../modules/cloud-run-service"

  name       = "${local.prefix}-api"
  project_id = var.project_id
  region     = var.region
  image      = "${local.image_repo}/api:${var.image_tag}"

  container_port        = local.container_port
  service_account_email = google_service_account.api.email
  network               = google_compute_network.vpc.id
  subnetwork            = google_compute_subnetwork.main.id

  cpu              = "1"
  memory           = "1Gi"
  min_instances    = 0
  max_instances    = 1
  concurrency      = 80
  timeout_seconds  = 300
  session_affinity = false
  cpu_idle         = true

  env = merge(
    local.log_env,
    local.db_env,
    local.redis_env,
    local.storage_env,
    local.scheduler_env,
    local.optional_plain_env,
    {
      APP_MODE    = "http"
      FFMPEG_PATH = "/usr/bin/ffmpeg"
    },
  )

  secret_env = local.api_secret_env

  allow_public_access = true
  labels              = { app = "vgmq", service = "api" }

  depends_on = [
    google_secret_manager_secret_iam_member.api,
    google_secret_manager_secret_version.generated,
    google_artifact_registry_repository_iam_member.api_pull,
  ]
}

module "realtime" {
  source = "../modules/cloud-run-service"

  name       = "${local.prefix}-realtime"
  project_id = var.project_id
  region     = var.region
  image      = "${local.image_repo}/api:${var.image_tag}"

  container_port        = local.container_port
  service_account_email = google_service_account.realtime.email
  network               = google_compute_network.vpc.id
  subnetwork            = google_compute_subnetwork.main.id

  cpu              = "1"
  memory           = "1Gi"
  min_instances    = 0
  max_instances    = 1
  concurrency      = 250
  timeout_seconds  = 3600
  session_affinity = true
  cpu_idle         = false

  env = merge(
    local.log_env,
    local.db_env,
    local.redis_env,
    local.storage_env,
    local.optional_plain_env,
    {
      APP_MODE    = "realtime"
      FFMPEG_PATH = "/usr/bin/ffmpeg"
    },
  )

  secret_env = local.realtime_secret_env

  allow_public_access = true
  labels              = { app = "vgmq", service = "realtime" }

  depends_on = [
    google_secret_manager_secret_iam_member.realtime,
    google_secret_manager_secret_version.generated,
    google_artifact_registry_repository_iam_member.realtime_pull,
  ]
}

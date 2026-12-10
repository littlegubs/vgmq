###############################################################################
# Unified Cloud Run service — vgmq-prod-api
#
# Runs NestJS HTTP, Socket.IO, and BullMQ workers in a single service.
# cpu_idle = false + session_affinity = true + max_instances = 1 (scaling > 1
# is supported via RedisIoAdapter, keep 1 until needed).
###############################################################################

locals {
  api_secret_names = concat(local.generated_secret_names, var.enabled_external_secrets)

  api_secret_env = {
    for name in local.api_secret_names :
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

  cpu              = "2"
  memory           = "2Gi"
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
    local.scheduler_env,
    local.optional_plain_env,
    {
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

###############################################################################
# Cloud Scheduler — 1 daily OIDC job targeting vgmq-prod-api (cpu_idle = true)
#
# AFK lobby cleanup runs in-process on vgmq-prod-realtime (LobbyAfkService) so
# idle environments never wake up for hourly checks. Skipped until api_public_url
# is set.
###############################################################################

locals {
  schedulers_enabled = var.api_public_url != ""
  cron_daily_url     = "${var.api_public_url}/admin/system/cron/daily"

  scheduler_env = local.schedulers_enabled ? {
    SCHEDULER_AUDIENCE_BASE   = var.api_public_url
    SCHEDULER_SERVICE_ACCOUNT = google_service_account.scheduler.email
  } : {}
}

resource "google_service_account" "scheduler" {
  account_id   = "${local.prefix}-scheduler"
  display_name = "VGMQ prod Cloud Scheduler jobs"

  depends_on = [google_project_service.required]
}

resource "google_cloud_run_v2_service_iam_member" "scheduler_invoker" {
  location = var.region
  project  = var.project_id
  name     = module.api.name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.scheduler.email}"
}

resource "google_cloud_scheduler_job" "daily_maintenance" {
  count = local.schedulers_enabled ? 1 : 0

  name             = "${local.prefix}-daily-maintenance"
  description      = "Runs daily Patreon refresh, 30-day soft-delete cleanup, and 365-day report log purge"
  region           = var.region
  schedule         = "0 18 * * *"
  time_zone        = "Etc/UTC"
  attempt_deadline = "320s"

  retry_config {
    retry_count = 3
  }

  http_target {
    http_method = "POST"
    uri         = local.cron_daily_url

    oidc_token {
      service_account_email = google_service_account.scheduler.email
      audience              = local.cron_daily_url
    }
  }

  depends_on = [google_project_service.required]
}

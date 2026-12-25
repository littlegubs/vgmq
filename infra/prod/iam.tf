###############################################################################
# Runtime service accounts for vgmq-prod-api (HTTP) & vgmq-prod-realtime (WS)
###############################################################################

resource "google_service_account" "api" {
  account_id   = "${local.prefix}-api"
  display_name = "VGMQ prod API"

  depends_on = [google_project_service.required]
}

resource "google_project_iam_member" "api_logging" {
  project = var.project_id
  role    = "roles/logging.logWriter"
  member  = "serviceAccount:${google_service_account.api.email}"
}

resource "google_project_iam_member" "api_metrics" {
  project = var.project_id
  role    = "roles/monitoring.metricWriter"
  member  = "serviceAccount:${google_service_account.api.email}"
}

# Keyless ADC GCS signed URLs (getSignedUrl uses IAM signBlob on itself).
resource "google_service_account_iam_member" "api_sign_blob" {
  service_account_id = google_service_account.api.name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:${google_service_account.api.email}"
}

resource "google_secret_manager_secret_iam_member" "api" {
  for_each = toset(local.all_secret_names)

  secret_id = google_secret_manager_secret.app[each.value].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.api.email}"
}

# Additive only — never switch to _iam_binding or _iam_policy.
resource "google_storage_bucket_iam_member" "api_assets" {
  bucket = google_storage_bucket.assets.name
  role   = "roles/storage.objectAdmin"
  member = "serviceAccount:${google_service_account.api.email}"
}

resource "google_service_account" "realtime" {
  account_id   = "${local.prefix}-realtime"
  display_name = "VGMQ prod Realtime"

  depends_on = [google_project_service.required]
}

resource "google_project_iam_member" "realtime_logging" {
  project = var.project_id
  role    = "roles/logging.logWriter"
  member  = "serviceAccount:${google_service_account.realtime.email}"
}

resource "google_project_iam_member" "realtime_metrics" {
  project = var.project_id
  role    = "roles/monitoring.metricWriter"
  member  = "serviceAccount:${google_service_account.realtime.email}"
}

# Keyless ADC GCS signed URLs for round audio streaming (IAM signBlob on itself).
resource "google_service_account_iam_member" "realtime_sign_blob" {
  service_account_id = google_service_account.realtime.name
  role               = "roles/iam.serviceAccountTokenCreator"
  member             = "serviceAccount:${google_service_account.realtime.email}"
}

resource "google_secret_manager_secret_iam_member" "realtime" {
  for_each = toset(local.realtime_all_secret_names)

  secret_id = google_secret_manager_secret.app[each.value].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.realtime.email}"
}

# Additive only — read-only access to the assets bucket for ffmpeg round cuts.
resource "google_storage_bucket_iam_member" "realtime_assets" {
  bucket = google_storage_bucket.assets.name
  role   = "roles/storage.objectViewer"
  member = "serviceAccount:${google_service_account.realtime.email}"
}

###############################################################################
# External CI ops SA bindings (when manage_github_oidc = false)
###############################################################################

resource "google_project_iam_member" "external_ops_run" {
  count = !var.manage_github_oidc && nonsensitive(var.ops_service_account_email) != "" ? 1 : 0

  project = var.project_id
  role    = "roles/run.developer"
  member  = "serviceAccount:${nonsensitive(var.ops_service_account_email)}"
}

resource "google_project_iam_member" "external_ops_artifacts" {
  count = !var.manage_github_oidc && nonsensitive(var.ops_service_account_email) != "" ? 1 : 0

  project = var.project_id
  role    = "roles/artifactregistry.writer"
  member  = "serviceAccount:${nonsensitive(var.ops_service_account_email)}"
}

resource "google_service_account_iam_member" "external_ops_act_as_api" {
  count = !var.manage_github_oidc && nonsensitive(var.ops_service_account_email) != "" ? 1 : 0

  service_account_id = google_service_account.api.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${nonsensitive(var.ops_service_account_email)}"
}

resource "google_service_account_iam_member" "external_ops_act_as_realtime" {
  count = !var.manage_github_oidc && nonsensitive(var.ops_service_account_email) != "" ? 1 : 0

  service_account_id = google_service_account.realtime.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${nonsensitive(var.ops_service_account_email)}"
}

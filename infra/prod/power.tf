###############################################################################
# Start / stop permissions for infra-power.yml
###############################################################################

resource "google_project_iam_custom_role" "power" {
  role_id     = "vgmqProdPower"
  title       = "VGMQ prod start/stop"
  description = "Read and change the power state of the Redis VM and Cloud SQL instance. No create, no delete."

  permissions = [
    "compute.instances.get",
    "compute.instances.list",
    "compute.instances.start",
    "compute.instances.stop",
    "cloudsql.instances.get",
    "cloudsql.instances.list",
    "cloudsql.instances.update",
    "run.services.get",
    "run.services.list",
  ]
}

resource "google_project_iam_member" "external_ops_power" {
  count = !var.manage_github_oidc && nonsensitive(var.ops_service_account_email) != "" ? 1 : 0

  project = var.project_id
  role    = google_project_iam_custom_role.power.id
  member  = "serviceAccount:${nonsensitive(var.ops_service_account_email)}"
}

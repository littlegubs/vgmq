###############################################################################
# GitHub Actions -> GCP, keyless (Workload Identity Federation)
#
# Hardened for public repositories:
#   - attribute_condition locks tokens to immutable repository_id (when set)
#     AND GitHub environment == var.github_environment ("prod").
#   - Splits Terraform admin ("deployer") from CI deploy/power ("ops").
###############################################################################

locals {
  oidc_repo_condition = var.github_repository_id != "" ? "assertion.repository_id == \"${var.github_repository_id}\"" : "assertion.repository == \"${var.github_repository}\""

  oidc_principal_attribute = var.github_repository_id != "" ? "attribute.repository_id/${var.github_repository_id}" : "attribute.repository/${var.github_repository}"

  act_as_service_account_ids = {
    api       = google_service_account.api.name
    realtime  = google_service_account.realtime.name
    redis-vm  = google_service_account.redis_vm.name
    scheduler = google_service_account.scheduler.name
  }
}

resource "google_iam_workload_identity_pool" "github" {
  count = var.manage_github_oidc ? 1 : 0

  workload_identity_pool_id = "${local.prefix}-github"
  display_name              = "GitHub Actions"
  description               = "OIDC federation for ${var.github_repository}"

  depends_on = [google_project_service.required]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  count = var.manage_github_oidc ? 1 : 0

  workload_identity_pool_id          = google_iam_workload_identity_pool.github[0].workload_identity_pool_id
  workload_identity_pool_provider_id = "github"
  display_name                       = "GitHub"

  attribute_mapping = {
    "google.subject"          = "assertion.sub"
    "attribute.repository"    = "assertion.repository"
    "attribute.repository_id" = "assertion.repository_id"
    "attribute.environment"   = "assertion.environment"
    "attribute.ref"           = "assertion.ref"
  }

  attribute_condition = "${local.oidc_repo_condition} && assertion.environment == \"${var.github_environment}\""

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

# Terraform deployer SA (used only by terraform.yml)
resource "google_service_account" "deployer" {
  count = var.manage_github_oidc ? 1 : 0

  account_id   = "${local.prefix}-deployer"
  display_name = "VGMQ prod Terraform deployer"
}

resource "google_service_account_iam_member" "deployer_oidc" {
  count = var.manage_github_oidc ? 1 : 0

  service_account_id = google_service_account.deployer[0].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github[0].name}/${local.oidc_principal_attribute}"
}

resource "google_project_iam_member" "deployer_roles" {
  for_each = var.manage_github_oidc ? toset([
    "roles/artifactregistry.admin",
    "roles/run.admin",
    "roles/cloudsql.admin",
    "roles/cloudscheduler.admin",
    "roles/monitoring.editor",
    "roles/compute.admin",
    "roles/iam.serviceAccountAdmin",
    "roles/iam.roleAdmin",
    "roles/iam.workloadIdentityPoolAdmin",
    "roles/resourcemanager.projectIamAdmin",
    "roles/secretmanager.admin",
    "roles/storage.admin",
    "roles/servicenetworking.networksAdmin",
    "roles/serviceusage.serviceUsageAdmin",
  ]) : toset([])

  project = var.project_id
  role    = each.value
  member  = "serviceAccount:${google_service_account.deployer[0].email}"
}

resource "google_service_account_iam_member" "deployer_act_as" {
  for_each = var.manage_github_oidc ? local.act_as_service_account_ids : {}

  service_account_id = each.value
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.deployer[0].email}"
}

# Narrow CI deploy + power SA (used by deploy-back.yml & infra-power.yml)
resource "google_service_account" "ops" {
  count = var.manage_github_oidc ? 1 : 0

  account_id   = "${local.prefix}-ops"
  display_name = "VGMQ prod CI ops (deploy & power)"
}

resource "google_service_account_iam_member" "ops_oidc" {
  count = var.manage_github_oidc ? 1 : 0

  service_account_id = google_service_account.ops[0].name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github[0].name}/${local.oidc_principal_attribute}"
}

resource "google_project_iam_member" "ops_run" {
  count = var.manage_github_oidc ? 1 : 0

  project = var.project_id
  role    = "roles/run.developer"
  member  = "serviceAccount:${google_service_account.ops[0].email}"
}

resource "google_project_iam_member" "ops_artifacts" {
  count = var.manage_github_oidc ? 1 : 0

  project = var.project_id
  role    = "roles/artifactregistry.writer"
  member  = "serviceAccount:${google_service_account.ops[0].email}"
}

resource "google_project_iam_member" "ops_power" {
  count = var.manage_github_oidc ? 1 : 0

  project = var.project_id
  role    = google_project_iam_custom_role.power.id
  member  = "serviceAccount:${google_service_account.ops[0].email}"
}

resource "google_service_account_iam_member" "ops_act_as_api" {
  count = var.manage_github_oidc ? 1 : 0

  service_account_id = google_service_account.api.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.ops[0].email}"
}

resource "google_service_account_iam_member" "ops_act_as_realtime" {
  count = var.manage_github_oidc ? 1 : 0

  service_account_id = google_service_account.realtime.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.ops[0].email}"
}

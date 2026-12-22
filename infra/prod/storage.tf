###############################################################################
# Existing assets bucket (musics) — CRITICAL, NEVER RECREATED
#
# Adopted via `terraform import` (see import.sh). Guards:
#   1. prevent_destroy = true
#   2. force_destroy = false
#   3. 7-day soft delete policy
#   4. Additive IAM only (google_storage_bucket_iam_member in iam.tf)
#
# Clips stay on AWS S3 + CloudFront (not managed by Terraform).
###############################################################################

resource "google_storage_bucket" "assets" {
  name     = var.assets_bucket_name
  location = var.assets_bucket_location
  project  = var.project_id

  storage_class               = var.assets_bucket_storage_class
  uniform_bucket_level_access = var.assets_bucket_uniform_access
  public_access_prevention    = "enforced"
  force_destroy               = false

  versioning {
    enabled = var.assets_bucket_versioning
  }

  soft_delete_policy {
    retention_duration_seconds = 7 * 24 * 3600
  }

  # Required for direct browser PUT uploads via signed URLs (bypasses Cloud
  # Run's 32 MB HTTP/1.1 body limit for admin MP3 uploads).
  dynamic "cors" {
    for_each = var.client_url != "" ? [var.client_url] : []

    content {
      origin          = [cors.value]
      method          = ["PUT", "OPTIONS"]
      response_header = ["Content-Type"]
      max_age_seconds = 3600
    }
  }

  lifecycle {
    prevent_destroy = true
  }

  depends_on = [google_project_service.required]
}

provider "google" {
  project = var.project_id
  region  = var.region

  default_labels = {
    app        = "vgmq"
    env        = "prod"
    managed_by = "terraform"
  }
}

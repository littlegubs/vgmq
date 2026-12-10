terraform {
  required_version = ">= 1.10"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 7.0"
    }
    random = {
      source  = "hashicorp/random"
      version = "~> 3.6"
    }
  }

  # The state bucket must exist before `terraform init` (see ../bootstrap/bootstrap.sh).
  backend "gcs" {
    prefix = "prod"
  }
}

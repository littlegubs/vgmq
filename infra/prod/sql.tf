###############################################################################
# Postgres — Cloud SQL, private IP only
###############################################################################

resource "google_sql_database_instance" "postgres" {
  name             = "${local.prefix}-postgres"
  database_version = "POSTGRES_16"
  region           = var.region

  deletion_protection = true

  settings {
    tier                  = var.sql_tier
    edition               = "ENTERPRISE"
    availability_type     = "ZONAL"
    activation_policy     = "ALWAYS"
    disk_type             = "PD_SSD"
    disk_size             = var.sql_disk_size_gb
    disk_autoresize       = true
    disk_autoresize_limit = var.sql_disk_autoresize_limit_gb

    ip_configuration {
      ipv4_enabled    = false
      private_network = google_compute_network.vpc.id

      # Traffic stays inside the VPC (Cloud SQL's per-instance CA is not in
      # system CAs, so PG_DB_SSL=false).
      ssl_mode = "ALLOW_UNENCRYPTED_AND_ENCRYPTED"
    }

    backup_configuration {
      enabled                        = true
      location                       = "eu"
      start_time                     = "03:00"
      point_in_time_recovery_enabled = true
      transaction_log_retention_days = 7

      backup_retention_settings {
        retained_backups = var.sql_backup_retained_count
        retention_unit   = "COUNT"
      }
    }

    maintenance_window {
      day          = 2 # Tuesday
      hour         = 4
      update_track = "stable"
    }

    insights_config {
      query_insights_enabled  = true
      query_string_length     = 1024
      record_application_tags = false
      record_client_address   = false
    }

    database_flags {
      name  = "max_connections"
      value = tostring(var.sql_max_connections)
    }
  }

  depends_on = [
    google_project_service.required,
    google_service_networking_connection.private_service_access,
  ]

  lifecycle {
    prevent_destroy = true
    ignore_changes  = [settings[0].activation_policy]
  }
}

resource "google_sql_database" "app" {
  name     = var.sql_database_name
  instance = google_sql_database_instance.postgres.name

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_sql_user" "app" {
  name     = var.sql_user
  instance = google_sql_database_instance.postgres.name
  password = random_password.db.result
}

# Note: enable pg_trgm and unaccent once after first apply via cloud-sql-proxy / gcloud sql connect:
#   CREATE EXTENSION IF NOT EXISTS pg_trgm;
#   CREATE EXTENSION IF NOT EXISTS unaccent;

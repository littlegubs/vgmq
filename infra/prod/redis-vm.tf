###############################################################################
# Redis — single COS Compute Engine VM, no public IP, persistent AOF disk
###############################################################################

data "google_compute_image" "cos" {
  family  = "cos-stable"
  project = "cos-cloud"
}

resource "google_service_account" "redis_vm" {
  account_id   = "${local.prefix}-redis-vm"
  display_name = "VGMQ prod Redis VM"

  depends_on = [google_project_service.required]
}

resource "google_secret_manager_secret_iam_member" "redis_vm_password" {
  secret_id = google_secret_manager_secret.app["REDIS_PASSWORD"].secret_id
  role      = "roles/secretmanager.secretAccessor"
  member    = "serviceAccount:${google_service_account.redis_vm.email}"
}

resource "google_project_iam_member" "redis_vm_logging" {
  project = var.project_id
  role    = "roles/logging.logWriter"
  member  = "serviceAccount:${google_service_account.redis_vm.email}"
}

resource "google_project_iam_member" "redis_vm_metrics" {
  project = var.project_id
  role    = "roles/monitoring.metricWriter"
  member  = "serviceAccount:${google_service_account.redis_vm.email}"
}

resource "google_compute_address" "redis_internal" {
  name         = "${local.prefix}-redis-ip"
  region       = var.region
  subnetwork   = google_compute_subnetwork.main.id
  address_type = "INTERNAL"
}

resource "google_compute_disk" "redis_data" {
  name = "${local.prefix}-redis-data"
  type = "pd-balanced"
  zone = var.zone
  size = var.redis_data_disk_size_gb

  lifecycle {
    prevent_destroy = true
  }
}

resource "google_compute_resource_policy" "redis_snapshots" {
  name   = "${local.prefix}-redis-snapshots"
  region = var.region

  snapshot_schedule_policy {
    schedule {
      daily_schedule {
        days_in_cycle = 1
        start_time    = "02:00"
      }
    }

    retention_policy {
      max_retention_days    = 7
      on_source_disk_delete = "KEEP_AUTO_SNAPSHOTS"
    }
  }
}

resource "google_compute_disk_resource_policy_attachment" "redis_snapshots" {
  name = google_compute_resource_policy.redis_snapshots.name
  disk = google_compute_disk.redis_data.name
  zone = var.zone
}

resource "google_compute_instance" "redis" {
  name         = "${local.prefix}-redis"
  machine_type = var.redis_machine_type
  zone         = var.zone
  tags         = ["redis"]

  boot_disk {
    initialize_params {
      image = data.google_compute_image.cos.self_link
      size  = 20
      type  = "pd-balanced"
    }
  }

  attached_disk {
    source      = google_compute_disk.redis_data.id
    device_name = "redis-data"
    mode        = "READ_WRITE"
  }

  network_interface {
    network    = google_compute_network.vpc.id
    subnetwork = google_compute_subnetwork.main.id
    network_ip = google_compute_address.redis_internal.address
  }

  service_account {
    email  = google_service_account.redis_vm.email
    scopes = ["cloud-platform"]
  }

  metadata = {
    user-data                 = local.redis_cloud_init
    google-logging-enabled    = "true"
    google-monitoring-enabled = "true"
    block-project-ssh-keys    = "true"
  }

  shielded_instance_config {
    enable_secure_boot          = true
    enable_vtpm                 = true
    enable_integrity_monitoring = true
  }

  allow_stopping_for_update = true
  desired_status            = "RUNNING"
  deletion_protection       = true

  depends_on = [
    google_secret_manager_secret_version.generated,
    google_artifact_registry_repository_iam_member.redis_vm_pull,
  ]

  lifecycle {
    ignore_changes = [
      desired_status,
      boot_disk[0].initialize_params[0].image,
    ]
  }
}

locals {
  redis_cloud_init = templatefile("${path.module}/files/redis-cloud-init.yaml.tftpl", {
    project_id             = var.project_id
    redis_password_secret  = google_secret_manager_secret.app["REDIS_PASSWORD"].secret_id
    redis_image            = local.redis_image_url
    artifact_registry_host = local.artifact_registry_host
    redis_maxmemory_mb     = var.redis_maxmemory_mb
    disk_device_name       = "redis-data"
    subnet_cidr            = google_compute_subnetwork.main.ip_cidr_range
  })
}

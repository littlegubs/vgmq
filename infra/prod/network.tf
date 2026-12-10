###############################################################################
# VPC — Cloud Run reaches Postgres & Redis over private IPs (Direct VPC egress)
###############################################################################

resource "google_compute_network" "vpc" {
  name                    = "${local.prefix}-vpc"
  auto_create_subnetworks = false
  routing_mode            = "REGIONAL"

  depends_on = [google_project_service.required]
}

resource "google_compute_subnetwork" "main" {
  name          = "${local.prefix}-subnet"
  region        = var.region
  network       = google_compute_network.vpc.id
  ip_cidr_range = "10.10.0.0/22"

  # Lets the Redis VM reach *.googleapis.com and *.pkg.dev without Cloud NAT.
  private_ip_google_access = true
}

###############################################################################
# Private Service Access — the /24 that Cloud SQL carves its private IP from.
###############################################################################

resource "google_compute_global_address" "private_service_access" {
  name          = "${local.prefix}-psa"
  purpose       = "VPC_PEERING"
  address_type  = "INTERNAL"
  prefix_length = 24
  address       = "10.10.16.0"
  network       = google_compute_network.vpc.id
}

resource "google_service_networking_connection" "private_service_access" {
  network                 = google_compute_network.vpc.id
  service                 = "servicenetworking.googleapis.com"
  reserved_peering_ranges = [google_compute_global_address.private_service_access.name]

  deletion_policy = "ABANDON"
}

###############################################################################
# Firewall
###############################################################################

resource "google_compute_firewall" "redis_from_vpc" {
  name        = "${local.prefix}-allow-redis-internal"
  network     = google_compute_network.vpc.name
  description = "Redis is reachable only from inside the VPC (Cloud Run Direct VPC egress)."
  direction   = "INGRESS"
  priority    = 1000

  source_ranges = [google_compute_subnetwork.main.ip_cidr_range]
  target_tags   = ["redis"]

  allow {
    protocol = "tcp"
    ports    = ["6379"]
  }
}

resource "google_compute_firewall" "ssh_from_iap" {
  name        = "${local.prefix}-allow-ssh-iap"
  network     = google_compute_network.vpc.name
  description = "SSH to the Redis VM through IAP TCP forwarding only."
  direction   = "INGRESS"
  priority    = 1000

  source_ranges = ["35.235.240.0/20"]
  target_tags   = ["redis"]

  allow {
    protocol = "tcp"
    ports    = ["22"]
  }
}

resource "google_compute_firewall" "deny_all_ingress" {
  name        = "${local.prefix}-deny-all-ingress"
  network     = google_compute_network.vpc.name
  description = "Default-deny below the explicit allows above."
  direction   = "INGRESS"
  priority    = 65000

  source_ranges = ["0.0.0.0/0"]

  deny {
    protocol = "all"
  }
}

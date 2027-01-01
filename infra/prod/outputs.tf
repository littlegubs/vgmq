output "api_url" {
  description = "Cloud Run URL for vgmq-prod-api."
  value       = module.api.uri
}

output "realtime_url" {
  description = "Cloud Run URL for vgmq-prod-realtime."
  value       = module.realtime.uri
}

output "cloud_run_service_name" {
  description = "Cloud Run HTTP API service name for CI deploys."
  value       = module.api.name
}

output "realtime_service_name" {
  description = "Cloud Run WebSocket/BullMQ service name for CI deploys."
  value       = module.realtime.name
}

output "db_migrate_job_name" {
  description = "Cloud Run Job name for database migrations before CI deploys."
  value       = google_cloud_run_v2_job.db_migrate.name
}

output "postgres_instance_connection_name" {
  description = "Cloud SQL connection name for cloud-sql-proxy."
  value       = google_sql_database_instance.postgres.connection_name
}

output "postgres_private_ip" {
  description = "Private IP of Cloud SQL Postgres (PG_DB_HOST)."
  value       = google_sql_database_instance.postgres.private_ip_address
}

output "redis_private_ip" {
  description = "Private IP of the Redis VM (REDIS_HOST)."
  value       = google_compute_address.redis_internal.address
}

output "redis_vm_name" {
  description = "Redis VM name for gcloud compute ssh --tunnel-through-iap."
  value       = google_compute_instance.redis.name
}

output "assets_bucket" {
  description = "Adopted GCS assets bucket name."
  value       = google_storage_bucket.assets.name
}

output "managed_secrets" {
  description = "Secret Manager ids created by Terraform."
  value       = { for name, secret in google_secret_manager_secret.app : name => secret.secret_id }
}

output "enabled_external_secrets" {
  description = "External secrets currently mounted into vgmq-prod-api and vgmq-prod-realtime."
  value       = var.enabled_external_secrets
}

# Sensitive so CI run summaries redact WIF provider / SA identities on a public repo.
output "github_workload_identity_provider" {
  description = "Value for GCP_WORKLOAD_IDENTITY_PROVIDER (when manage_github_oidc = true)."
  value       = var.manage_github_oidc ? google_iam_workload_identity_pool_provider.github[0].name : null
  sensitive   = true
}

output "github_deployer_service_account" {
  description = "Value for GCP_TERRAFORM_SERVICE_ACCOUNT (when manage_github_oidc = true)."
  value       = var.manage_github_oidc ? google_service_account.deployer[0].email : null
  sensitive   = true
}

output "github_ops_service_account" {
  description = "Value for GCP_OPS_SERVICE_ACCOUNT (when manage_github_oidc = true)."
  value       = var.manage_github_oidc ? google_service_account.ops[0].email : null
  sensitive   = true
}

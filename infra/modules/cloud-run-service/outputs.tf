output "name" {
  value = google_cloud_run_v2_service.this.name
}

output "uri" {
  description = "run.app URL of the service."
  value       = google_cloud_run_v2_service.this.uri
}

output "id" {
  value = google_cloud_run_v2_service.this.id
}

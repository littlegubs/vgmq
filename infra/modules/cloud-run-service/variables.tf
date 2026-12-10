variable "name" {
  description = "Cloud Run service name."
  type        = string
}

variable "project_id" {
  type = string
}

variable "region" {
  type = string
}

variable "image" {
  description = "Fully qualified image used for the service's first revision. Later revisions come from CI."
  type        = string
}

variable "container_port" {
  description = "Port the container listens on. Cloud Run passes it as PORT."
  type        = number
  default     = 3000
}

variable "service_account_email" {
  description = "Runtime service account."
  type        = string
}

variable "env" {
  description = "Plain environment variables."
  type        = map(string)
  default     = {}
}

variable "secret_env" {
  description = "Environment variables sourced from Secret Manager: env var name => secret id."
  type        = map(string)
  default     = {}
}

variable "cpu" {
  type    = string
  default = "1"
}

variable "memory" {
  type    = string
  default = "512Mi"
}

variable "min_instances" {
  description = "0 lets the service scale to zero (cold starts); 1 keeps a warm instance."
  type        = number
  default     = 0
}

variable "max_instances" {
  type    = number
  default = 1
}

variable "concurrency" {
  description = "Max simultaneous requests per instance."
  type        = number
  default     = 80
}

variable "timeout_seconds" {
  description = "Request timeout. Websocket connections are capped by this value (3600s max on Cloud Run)."
  type        = number
  default     = 300
}

variable "session_affinity" {
  description = "Sticky sessions — required for socket.io's HTTP long-polling handshake."
  type        = bool
  default     = false
}

variable "cpu_idle" {
  description = "true = CPU throttled between requests. Must be false for open websockets and BullMQ workers."
  type        = bool
  default     = true
}

variable "startup_cpu_boost" {
  type    = bool
  default = true
}

variable "ingress" {
  type    = string
  default = "INGRESS_TRAFFIC_ALL"
}

variable "allow_public_access" {
  description = "Grant roles/run.invoker to allUsers. Auth is handled inside the NestJS app."
  type        = bool
  default     = false
}

variable "network" {
  description = "VPC network for direct VPC egress."
  type        = string
}

variable "subnetwork" {
  description = "Subnetwork for direct VPC egress."
  type        = string
}

variable "deletion_protection" {
  type    = bool
  default = true
}

variable "labels" {
  type    = map(string)
  default = {}
}

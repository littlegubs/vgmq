###############################################################################
# Alerting — free system metrics only (Cloud Monitoring)
###############################################################################

locals {
  alert_channels     = var.alert_notification_channels
  alert_auto_close   = "1800s"
  alert_duration     = "300s"
  has_alert_channels = length(var.alert_notification_channels) > 0
}

###############################################################################
# Cloud SQL
###############################################################################

resource "google_monitoring_alert_policy" "sql_disk" {
  count = local.has_alert_channels ? 1 : 0

  display_name = "Cloud SQL — disk above 80%"
  combiner     = "OR"

  conditions {
    display_name = "Disk utilization > 80%"

    condition_threshold {
      filter = join(" AND ", [
        "metric.type=\"cloudsql.googleapis.com/database/disk/utilization\"",
        "resource.type=\"cloudsql_database\"",
      ])
      comparison      = "COMPARISON_GT"
      threshold_value = 0.8
      duration        = local.alert_duration

      aggregations {
        alignment_period   = "300s"
        per_series_aligner = "ALIGN_MEAN"
      }
    }
  }

  notification_channels = local.alert_channels

  alert_strategy {
    auto_close = local.alert_auto_close
  }

  depends_on = [google_project_service.required]
}

resource "google_monitoring_alert_policy" "sql_memory" {
  count = local.has_alert_channels ? 1 : 0

  display_name = "Cloud SQL — memory above 80%"
  combiner     = "OR"

  conditions {
    display_name = "Memory used, excluding cache, > 80%"

    condition_threshold {
      filter = join(" AND ", [
        "metric.type=\"cloudsql.googleapis.com/database/memory/components\"",
        "resource.type=\"cloudsql_database\"",
        "metric.label.component=\"Usage\"",
      ])
      comparison      = "COMPARISON_GT"
      threshold_value = 80
      duration        = local.alert_duration

      aggregations {
        alignment_period   = "300s"
        per_series_aligner = "ALIGN_MEAN"
      }
    }
  }

  notification_channels = local.alert_channels

  alert_strategy {
    auto_close = local.alert_auto_close
  }

  depends_on = [google_project_service.required]
}

resource "google_monitoring_alert_policy" "sql_cpu" {
  count = local.has_alert_channels ? 1 : 0

  display_name = "Cloud SQL — CPU above 80%"
  combiner     = "OR"

  conditions {
    display_name = "CPU utilization > 80%"

    condition_threshold {
      filter = join(" AND ", [
        "metric.type=\"cloudsql.googleapis.com/database/cpu/utilization\"",
        "resource.type=\"cloudsql_database\"",
      ])
      comparison      = "COMPARISON_GT"
      threshold_value = 0.8
      duration        = local.alert_duration

      aggregations {
        alignment_period   = "300s"
        per_series_aligner = "ALIGN_MEAN"
      }
    }
  }

  notification_channels = local.alert_channels

  alert_strategy {
    auto_close = local.alert_auto_close
  }

  depends_on = [google_project_service.required]
}

resource "google_monitoring_alert_policy" "sql_connections" {
  count = local.has_alert_channels ? 1 : 0

  display_name = "Cloud SQL — connections above 80% of max_connections"
  combiner     = "OR"

  conditions {
    display_name = "Backends > ${floor(var.sql_max_connections * 0.8)}"

    condition_threshold {
      filter = join(" AND ", [
        "metric.type=\"cloudsql.googleapis.com/database/postgresql/num_backends\"",
        "resource.type=\"cloudsql_database\"",
      ])
      comparison      = "COMPARISON_GT"
      threshold_value = floor(var.sql_max_connections * 0.8)
      duration        = local.alert_duration

      aggregations {
        alignment_period   = "300s"
        per_series_aligner = "ALIGN_MEAN"
      }
    }
  }

  notification_channels = local.alert_channels

  alert_strategy {
    auto_close = local.alert_auto_close
  }

  depends_on = [google_project_service.required]
}

###############################################################################
# Redis VM (Compute Engine)
###############################################################################

resource "google_monitoring_alert_policy" "vm_memory" {
  count = local.has_alert_channels ? 1 : 0

  display_name = "Redis VM — memory above 80%"
  combiner     = "OR"

  conditions {
    display_name = "RAM used / RAM size > 80%"

    condition_threshold {
      filter = join(" AND ", [
        "metric.type=\"compute.googleapis.com/instance/memory/balloon/ram_used\"",
        "resource.type=\"gce_instance\"",
      ])
      denominator_filter = join(" AND ", [
        "metric.type=\"compute.googleapis.com/instance/memory/balloon/ram_size\"",
        "resource.type=\"gce_instance\"",
      ])
      comparison      = "COMPARISON_GT"
      threshold_value = 0.8
      duration        = local.alert_duration

      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_MEAN"
        cross_series_reducer = "REDUCE_MEAN"
        group_by_fields      = ["resource.label.instance_id"]
      }

      denominator_aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_MEAN"
        cross_series_reducer = "REDUCE_MEAN"
        group_by_fields      = ["resource.label.instance_id"]
      }
    }
  }

  notification_channels = local.alert_channels

  alert_strategy {
    auto_close = local.alert_auto_close
  }

  depends_on = [google_project_service.required]
}

resource "google_monitoring_alert_policy" "vm_cpu" {
  count = local.has_alert_channels ? 1 : 0

  display_name = "Redis VM — CPU above 80%"
  combiner     = "OR"

  conditions {
    display_name = "CPU utilization > 80%"

    condition_threshold {
      filter = join(" AND ", [
        "metric.type=\"compute.googleapis.com/instance/cpu/utilization\"",
        "resource.type=\"gce_instance\"",
      ])
      comparison      = "COMPARISON_GT"
      threshold_value = 0.8
      duration        = local.alert_duration

      aggregations {
        alignment_period   = "300s"
        per_series_aligner = "ALIGN_MEAN"
      }
    }
  }

  notification_channels = local.alert_channels

  alert_strategy {
    auto_close = local.alert_auto_close
  }

  depends_on = [google_project_service.required]
}

###############################################################################
# Cloud Run
###############################################################################

resource "google_monitoring_alert_policy" "run_memory" {
  count = local.has_alert_channels ? 1 : 0

  display_name = "Cloud Run — memory above 80%"
  combiner     = "OR"

  conditions {
    display_name = "Memory utilization p99 > 80%"

    condition_threshold {
      filter = join(" AND ", [
        "metric.type=\"run.googleapis.com/container/memory/utilizations\"",
        "resource.type=\"cloud_run_revision\"",
      ])
      comparison      = "COMPARISON_GT"
      threshold_value = 0.8
      duration        = local.alert_duration

      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_PERCENTILE_99"
        cross_series_reducer = "REDUCE_MAX"
        group_by_fields      = ["resource.label.service_name"]
      }
    }
  }

  notification_channels = local.alert_channels

  alert_strategy {
    auto_close = local.alert_auto_close
  }

  depends_on = [google_project_service.required]
}

resource "google_monitoring_alert_policy" "run_cpu" {
  count = local.has_alert_channels ? 1 : 0

  display_name = "Cloud Run — CPU above 80%"
  combiner     = "OR"

  conditions {
    display_name = "CPU utilization p99 > 80%"

    condition_threshold {
      filter = join(" AND ", [
        "metric.type=\"run.googleapis.com/container/cpu/utilizations\"",
        "resource.type=\"cloud_run_revision\"",
      ])
      comparison      = "COMPARISON_GT"
      threshold_value = 0.8
      duration        = local.alert_duration

      aggregations {
        alignment_period     = "300s"
        per_series_aligner   = "ALIGN_PERCENTILE_99"
        cross_series_reducer = "REDUCE_MAX"
        group_by_fields      = ["resource.label.service_name"]
      }
    }
  }

  notification_channels = local.alert_channels

  alert_strategy {
    auto_close = local.alert_auto_close
  }

  depends_on = [google_project_service.required]
}

###############################################################################
# Cloud Storage
###############################################################################

resource "google_monitoring_alert_policy" "bucket_size" {
  count = local.has_alert_channels ? 1 : 0

  display_name = "Cloud Storage — bucket larger than expected"
  combiner     = "OR"

  conditions {
    display_name = "Bucket size > ${var.bucket_size_alert_bytes} bytes"

    condition_threshold {
      filter = join(" AND ", [
        "metric.type=\"storage.googleapis.com/storage/total_bytes\"",
        "resource.type=\"gcs_bucket\"",
      ])
      comparison      = "COMPARISON_GT"
      threshold_value = var.bucket_size_alert_bytes
      duration        = "86400s"

      aggregations {
        alignment_period     = "86400s"
        per_series_aligner   = "ALIGN_MEAN"
        cross_series_reducer = "REDUCE_MAX"
        group_by_fields      = ["resource.label.bucket_name"]
      }
    }
  }

  notification_channels = local.alert_channels

  alert_strategy {
    auto_close = local.alert_auto_close
  }

  depends_on = [google_project_service.required]
}

resource "google_monitoring_alert_policy" "bucket_egress" {
  count = local.has_alert_channels ? 1 : 0

  display_name = "Cloud Storage — sustained egress"
  combiner     = "OR"

  conditions {
    display_name = "Egress > ${var.bucket_egress_alert_bytes_per_hour} bytes/hour"

    condition_threshold {
      filter = join(" AND ", [
        "metric.type=\"storage.googleapis.com/network/sent_bytes_count\"",
        "resource.type=\"gcs_bucket\"",
      ])
      comparison      = "COMPARISON_GT"
      threshold_value = var.bucket_egress_alert_bytes_per_hour
      duration        = "0s"

      aggregations {
        alignment_period     = "3600s"
        per_series_aligner   = "ALIGN_DELTA"
        cross_series_reducer = "REDUCE_SUM"
        group_by_fields      = ["resource.label.bucket_name"]
      }
    }
  }

  notification_channels = local.alert_channels

  alert_strategy {
    auto_close = local.alert_auto_close
  }

  depends_on = [google_project_service.required]
}

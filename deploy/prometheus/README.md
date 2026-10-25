# 📡 CloudPulse Prometheus Monitoring & Alerting Configuration

This directory contains the production Prometheus scraping configurations and FinOps/SRE alert evaluation rules for CloudPulse.

---

## 📁 Files

- **`prometheus.yml`**: Scrape jobs for CloudPulse API (`/metrics`), TimescaleDB, and Redis exporters.
- **`alert_rules.yml`**: Pre-configured alert rules covering critical FinOps anomalies, low health scores, unaddressed waste, sustained idle workloads, p95 latency breaches, and database disconnections.

---

## 🚨 Included FinOps & SRE Alert Rules

| Alert Name | Condition | Severity | Description |
| :--- | :--- | :--- | :--- |
| `CriticalCostAnomalyDetected` | `cloudpulse_anomalies_detected{severity="critical"} > 0` | `critical` | Fires when cloud spend exceeds 7-day moving average by >40%. |
| `FinOpsHealthScoreCritical` | `cloudpulse_finops_health_score{pillar="overall"} < 60` | `warning` | Fires when overall cloud health drops below 60/100. |
| `HighPotentialWasteUnaddressed`| `cloudpulse_potential_savings_identified_usd > 1000` | `warning` | Fires when unattached storage or idle resources exceed $1,000/mo. |
| `SustainedIdleWorkloadsDetected`| `cloudpulse_idle_resources_count > 0` | `warning` | Workloads idle for >2 hours (CPU < 5%, Net < 10 KB/s) awaiting grace period. |
| `HighHttpP95Latency` | `histogram_quantile(0.95, rate(cloudpulse_http_request_duration_seconds_bucket[2m])) > 1.5s` | `critical` | Gateway latency regression. |
| `HighHttp5xxErrorRate` | `rate(5xx errors) / total requests > 5%` | `critical` | Elevated application error rate. |
| `TimescaleDBConnectionDown` | `cloudpulse_database_connected == 0` | `critical` | TimescaleDB hypertable persistence connectivity loss. |
| `HighRateLimitingSpike` | `rate(cloudpulse_rate_limited_requests_total[1m]) > 5` | `warning` | Rate limiting saturation or potential DDoS. |

---

## 🔌 Alertmanager Integration Example

To route these alerts directly to Slack or PagerDuty, point Prometheus to your Alertmanager instance in `prometheus.yml`:

```yaml
alerting:
  alertmanagers:
    - static_configs:
        - targets: ['alertmanager:9093']

rule_files:
  - "alert_rules.yml"
```

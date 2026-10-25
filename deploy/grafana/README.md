# 📊 CloudPulse Grafana FinOps & SRE Observability Dashboards

This directory contains pre-configured, production-grade Grafana dashboards and provisioning configs for monitoring multi-cloud cost optimization, inactivity detection, and API SRE telemetry.

---

## 📁 Directory Structure

```
deploy/grafana/
├── dashboards/
│   ├── cloudpulse-finops-overview.json       # Executive FinOps spend, waste & potential savings
│   └── cloudpulse-sre-observability.json     # SRE latency, error rates, throughput & rate limits
├── provisioning/
│   ├── dashboards/
│   │   └── default.yml                       # Auto-discovery provider config for Grafana
│   └── datasources/
│       └── prometheus.yml                    # Auto-provisioned Prometheus data source
└── README.md                                 # This guide
```

---

## 📈 Dashboard Overviews

### 1. CloudPulse FinOps Overview (`cloudpulse-finops-overview.json`)
* **Target Audience:** FinOps Engineers, Engineering Managers, CFO/CTO.
* **Key Visualizations:**
  - **FinOps Health Score Gauge:** Real-time composite health index (0–100) across compute, storage, network, and governance pillars.
  - **Total Monthly Cloud Spend Analyzed (USD):** Aggregated cloud footprint under management across AWS, Azure, and GCP.
  - **Identified Recoverable Waste (USD/mo):** Total savings potential from idle instances, detached EBS volumes, and oversized workloads.
  - **Potential Savings by Pillar (Stacked Bar):** Breakdown across Compute, Storage, Network, and Serverless.
  - **Sustained Idle Workload Watchlist:** Real-time count of instances passing the **2-hour dual-gating rule** (`CPU < 5.0%` AND `Network < 10.0 KB/s`).
  - **Active Remediation Count & Cost Recovery History:** Tracked remediations executed via automated grace period shutdowns or operator 1-click approvals.

### 2. CloudPulse SRE & API Telemetry (`cloudpulse-sre-observability.json`)
* **Target Audience:** DevOps, SREs, Platform Engineers.
* **Key Visualizations:**
  - **Request Rate & Throughput:** HTTP requests per second broken down by route and status code (`2xx`, `4xx`, `5xx`).
  - **p50, p95, p99 Latency Heatmap:** API Gateway and microservice route latency distributions.
  - **Database & Queue Connectivity Status:** Binary status gauges for TimescaleDB and Redis connection health.
  - **Rate Limiting & Token Bucket Saturation:** Real-time tracking of IP / User rate limit hits.
  - **Canary SLA Watchdog Latency Drift:** Monitors latency regression during the 60-minute canary window following live instance resizing or shutdown.

---

## 🚀 Quickstart Deployment

### Option A: Docker Compose (Local & Staging)
Grafana and Prometheus are pre-configured in `docker-compose.yml`:

```bash
# Start Prometheus and Grafana
docker compose up -d prometheus grafana

# Access Grafana
open http://localhost:3001
# Default credentials: admin / admin
```

Dashboards and data sources are automatically mounted and loaded via `./deploy/grafana/provisioning/`.

### Option B: Kubernetes (Helm or Manifest)
Deploy Prometheus and Grafana manifests located in `deploy/k8s/`:

```bash
kubectl apply -f deploy/k8s/prometheus-grafana.yaml
```

---

## 🔔 Prometheus Scrape Configuration

Ensure your `prometheus.yml` points to the CloudPulse API `/metrics` endpoint:

```yaml
scrape_configs:
  - job_name: 'cloudpulse-backend'
    scrape_interval: 15s
    metrics_path: '/metrics'
    static_configs:
      - targets: ['backend:8000']
```

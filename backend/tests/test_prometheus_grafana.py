import os
import json
import pytest
from pathlib import Path
from fastapi.testclient import TestClient

from main import app
from core.metrics import (
    get_prometheus_metrics,
    record_request_metric,
    record_rate_limit_metric,
    record_copilot_query,
    record_remediation_metric,
    sync_domain_gauges,
    FINOPS_HEALTH_SCORE,
    MONTHLY_SPEND_ANALYZED,
    POTENTIAL_SAVINGS_IDENTIFIED,
    POTENTIAL_SAVINGS_BY_PILLAR,
    IDLE_RESOURCES_COUNT,
    ANOMALIES_DETECTED,
    RATE_LIMITED_REQUESTS_TOTAL,
    COPILOT_QUERIES_TOTAL,
    REMEDIATIONS_EXECUTED_TOTAL,
    DATABASE_CONNECTED,
    CONNECTED_ACCOUNTS
)


@pytest.fixture
def client():
    return TestClient(app)


def test_metrics_endpoint_returns_200(client):
    """Validates that /metrics returns 200 OK and Prometheus exposition format."""
    response = client.get("/metrics")
    assert response.status_code == 200
    assert "text/plain" in response.headers.get("content-type", "")
    assert len(response.text) > 0


def test_custom_cloudpulse_metrics_present(client):
    """Validates that all essential CloudPulse FinOps and SRE metric families are present."""
    response = client.get("/metrics")
    text = response.text

    expected_metrics = [
        "cloudpulse_http_requests_total",
        "cloudpulse_http_request_duration_seconds",
        "cloudpulse_active_requests",
        "cloudpulse_monthly_spend_analyzed_usd",
        "cloudpulse_potential_savings_identified_usd",
        "cloudpulse_potential_savings_by_pillar_usd",
        "cloudpulse_finops_health_score",
        "cloudpulse_idle_resources_count",
        "cloudpulse_anomalies_detected",
        "cloudpulse_database_connected",
        "cloudpulse_connected_accounts_count",
    ]

    for metric in expected_metrics:
        assert metric in text, f"Expected metric '{metric}' missing from /metrics output"


def test_record_request_and_rate_limiting_metrics():
    """Validates incrementing request and rate limiting counters."""
    record_request_metric("GET", "/api/v2/test/unit", 200, 0.045)
    record_rate_limit_metric("/api/v2/copilot/chat")

    raw_metrics = get_prometheus_metrics().decode("utf-8")
    assert "cloudpulse_http_requests_total" in raw_metrics
    assert "cloudpulse_rate_limited_requests_total" in raw_metrics


def test_record_copilot_and_remediation_metrics():
    """Validates Copilot LLM queries and remediation action counters."""
    record_copilot_query(provider="groq", status="success", duration_seconds=1.2)
    record_remediation_metric(action_type="upgrade_gp3", environment="staging")

    raw_metrics = get_prometheus_metrics().decode("utf-8")
    assert "cloudpulse_copilot_queries_total" in raw_metrics
    assert "cloudpulse_copilot_query_duration_seconds" in raw_metrics
    assert "cloudpulse_remediations_executed_total" in raw_metrics


def test_sync_domain_gauges():
    """Validates that sync_domain_gauges correctly evaluates FinOps score, spend, and idle resources."""
    mock_inv = {
        "nodes": [
            {"instance_id": "i-test01", "cost": 150.0, "state": "running", "cpu_utilization": 50.0, "network_in_kbs": 200.0},
            {"instance_id": "i-test02", "cost": 75.0, "state": "stopped", "cpu_utilization": 0.0, "network_in_kbs": 0.0}
        ],
        "ebs_volumes": [
            {"volume_id": "vol-01", "size_gb": 100, "status": "available", "is_orphaned": True, "cost": 10.0}
        ],
        "elastic_ips": [
            {"public_ip": "1.2.3.4", "is_unattached": True}
        ],
        "daily_spend": [
            {"day": "2026-10-01", "aws": 20.0},
            {"day": "2026-10-02", "aws": 21.0},
            {"day": "2026-10-03", "aws": 20.5},
            {"day": "2026-10-04", "aws": 85.0}  # Anomaly spike
        ]
    }

    sync_domain_gauges(mock_inv)

    raw_metrics = get_prometheus_metrics().decode("utf-8")
    assert "cloudpulse_finops_health_score{pillar=\"overall\"}" in raw_metrics
    assert "cloudpulse_monthly_spend_analyzed_usd 225.0" in raw_metrics
    assert "cloudpulse_idle_resources_count{resource_type=\"ebs_unattached\"} 1.0" in raw_metrics
    assert "cloudpulse_idle_resources_count{resource_type=\"eip_unassociated\"} 1.0" in raw_metrics
    assert "cloudpulse_idle_resources_count{resource_type=\"ec2_idle\"} 1.0" in raw_metrics


def test_grafana_dashboard_json_integrity():
    """Validates that Grafana dashboard files exist, are syntactically valid JSON, and contain required panel structures."""
    repo_root = Path(__file__).resolve().parent.parent.parent
    dashboards_dir = repo_root / "deploy" / "grafana" / "dashboards"

    assert dashboards_dir.exists(), "deploy/grafana/dashboards directory must exist"

    finops_dashboard_file = dashboards_dir / "cloudpulse-finops-overview.json"
    sre_dashboard_file = dashboards_dir / "cloudpulse-sre-observability.json"

    assert finops_dashboard_file.exists(), "cloudpulse-finops-overview.json must exist"
    assert sre_dashboard_file.exists(), "cloudpulse-sre-observability.json must exist"

    # Test FinOps Dashboard
    with open(finops_dashboard_file, "r") as f:
        finops_data = json.load(f)

    assert finops_data.get("title") == "CloudPulse - Autonomous FinOps & Cost Optimization"
    assert finops_data.get("uid") == "cloudpulse-finops-overview"
    assert len(finops_data.get("panels", [])) >= 10

    # Ensure expressions reference cloudpulse metrics
    exprs = [
        target["expr"]
        for p in finops_data.get("panels", [])
        for target in p.get("targets", [])
        if "expr" in target
    ]
    assert any("cloudpulse_finops_health_score" in e for e in exprs)
    assert any("cloudpulse_monthly_spend_analyzed_usd" in e for e in exprs)

    # Test SRE Dashboard
    with open(sre_dashboard_file, "r") as f:
        sre_data = json.load(f)

    assert sre_data.get("title") == "CloudPulse - SRE Observability & API Performance"
    assert sre_data.get("uid") == "cloudpulse-sre-observability"
    assert len(sre_data.get("panels", [])) >= 6

    sre_exprs = [
        target["expr"]
        for p in sre_data.get("panels", [])
        for target in p.get("targets", [])
        if "expr" in target
    ]
    assert any("cloudpulse_http_requests_total" in e for e in sre_exprs)
    assert any("cloudpulse_http_request_duration_seconds" in e for e in sre_exprs)


def test_prometheus_configuration_and_rules():
    """Validates Prometheus scrape config and alerting rules exist."""
    repo_root = Path(__file__).resolve().parent.parent.parent
    prom_cfg = repo_root / "deploy" / "prometheus" / "prometheus.yml"
    alert_rules = repo_root / "deploy" / "prometheus" / "alert_rules.yml"

    assert prom_cfg.exists(), "deploy/prometheus/prometheus.yml must exist"
    assert alert_rules.exists(), "deploy/prometheus/alert_rules.yml must exist"

    with open(prom_cfg, "r") as f:
        prom_content = f.read()
    assert "/metrics" in prom_content
    assert "cloudpulse-backend" in prom_content

    with open(alert_rules, "r") as f:
        rules_content = f.read()
    assert "CriticalCostAnomalyDetected" in rules_content
    assert "FinOpsHealthScoreCritical" in rules_content
    assert "HighHttpP95Latency" in rules_content

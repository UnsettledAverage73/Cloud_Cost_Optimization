"""
CloudPulse Production Observability & Prometheus Metrics Engine
Standard Google SRE Prometheus counters, gauges, histograms, and OpenTelemetry instrumentation.
"""

import time
import logging
from typing import Dict, Any, Optional
from prometheus_client import (
    Counter,
    Histogram,
    Gauge,
    generate_latest,
    CONTENT_TYPE_LATEST,
    CollectorRegistry,
    REGISTRY
)

logger = logging.getLogger("cloudpulse.sre.metrics")

# Default Prometheus HTTP metrics
HTTP_REQUESTS_TOTAL = Counter(
    "cloudpulse_http_requests_total",
    "Total incoming HTTP requests processed by CloudPulse backend",
    ["method", "endpoint", "status"]
)

HTTP_REQUEST_DURATION_SECONDS = Histogram(
    "cloudpulse_http_request_duration_seconds",
    "Wall-clock HTTP request processing duration in seconds",
    ["method", "endpoint"],
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1.0, 2.5, 5.0, 10.0)
)

ACTIVE_REQUESTS = Gauge(
    "cloudpulse_active_requests",
    "Number of active concurrent requests currently being processed"
)

# FinOps Domain Metrics
MONTHLY_SPEND_ANALYZED = Gauge(
    "cloudpulse_monthly_spend_analyzed_usd",
    "Total annualized/monthly cloud infrastructure spend analyzed by FinOps engine"
)

POTENTIAL_SAVINGS_IDENTIFIED = Gauge(
    "cloudpulse_potential_savings_identified_usd",
    "Total potential monthly waste/idle savings identified across all vectors"
)

POTENTIAL_SAVINGS_BY_PILLAR = Gauge(
    "cloudpulse_potential_savings_by_pillar_usd",
    "Potential monthly savings broken down by FinOps pillar",
    ["pillar"]
)

FINOPS_HEALTH_SCORE = Gauge(
    "cloudpulse_finops_health_score",
    "FinOps 4-pillar health score (0-100 overall, 0-25 per pillar)",
    ["pillar"]
)

IDLE_RESOURCES_COUNT = Gauge(
    "cloudpulse_idle_resources_count",
    "Identified idle and wasted resources count by resource type",
    ["resource_type"]
)

ANOMALIES_DETECTED = Gauge(
    "cloudpulse_anomalies_detected",
    "Active spend spikes and anomalies detected by severity",
    ["severity"]
)

REMEDIATIONS_EXECUTED_TOTAL = Counter(
    "cloudpulse_remediations_executed_total",
    "Total automated or manual FinOps remediations executed",
    ["action_type", "environment"]
)

RATE_LIMITED_REQUESTS_TOTAL = Counter(
    "cloudpulse_rate_limited_requests_total",
    "Total requests rejected by rate limiter (HTTP 429)",
    ["endpoint"]
)

COPILOT_QUERIES_TOTAL = Counter(
    "cloudpulse_copilot_queries_total",
    "Total FinOps AI Copilot queries handled",
    ["provider", "status"]
)

COPILOT_QUERY_DURATION_SECONDS = Histogram(
    "cloudpulse_copilot_query_duration_seconds",
    "FinOps Copilot query processing time in seconds",
    ["provider"],
    buckets=(0.1, 0.25, 0.5, 1.0, 2.0, 5.0, 10.0, 20.0)
)

DATABASE_CONNECTED = Gauge(
    "cloudpulse_database_connected",
    "Database connection status (1 = healthy, 0 = disconnected)"
)

CONNECTED_ACCOUNTS = Gauge(
    "cloudpulse_connected_accounts_count",
    "Total cloud accounts onboarded and monitored"
)

KUBERNETES_WORKLOADS_MONITORED = Gauge(
    "cloudpulse_k8s_workloads_monitored",
    "Count of active Kubernetes pods and containers tracked via CNCF OpenCost"
)

FOCUS_RECORDS_INDEXED = Gauge(
    "cloudpulse_focus_records_indexed",
    "Count of FOCUS 1.0 specification cost records indexed in DuckDB Lakehouse"
)

VECTOR_POLICIES_INDEXED = Gauge(
    "cloudpulse_vector_policies_indexed",
    "Count of Well-Architected and FinOps policies active in semantic vector store"
)

AI_GATEWAY_REQUESTS_TOTAL = Counter(
    "cloudpulse_ai_gateway_requests_total",
    "Total AI Gateway requests by task tier, model, and cache status",
    ["tier", "model", "cache_status"]
)

AI_GATEWAY_TOKENS_TOTAL = Counter(
    "cloudpulse_ai_gateway_tokens_total",
    "Total LLM tokens consumed through AI Gateway",
    ["direction", "model"]
)

AI_GATEWAY_ESTIMATED_COST_USD = Counter(
    "cloudpulse_ai_gateway_estimated_cost_usd_total",
    "Cumulative estimated AI inference spend in USD",
    ["tier", "model"]
)

GPU_EXCEPTIONS_ACTIVE = Gauge(
    "cloudpulse_gpu_exceptions_active",
    "Count of GPU exceptions by approval status",
    ["status"]
)

SCHEDULE_WAVES_EXECUTED_TOTAL = Counter(
    "cloudpulse_schedule_waves_executed_total",
    "Total environment schedule waves executed",
    ["direction", "status"]
)

AUTOSCALING_FLOOR_SAVINGS_USD = Gauge(
    "cloudpulse_autoscaling_floor_savings_usd",
    "Identified monthly savings from trough-aware floor rightsizing and scale-to-zero"
)


def record_ai_gateway_metric(
    tier: str,
    model: str,
    cache_status: str,
    prompt_tokens: int = 0,
    completion_tokens: int = 0,
    estimated_cost_usd: float = 0.0,
):
    AI_GATEWAY_REQUESTS_TOTAL.labels(tier=tier, model=model, cache_status=cache_status).inc()
    if prompt_tokens:
        AI_GATEWAY_TOKENS_TOTAL.labels(direction="prompt", model=model).inc(prompt_tokens)
    if completion_tokens:
        AI_GATEWAY_TOKENS_TOTAL.labels(direction="completion", model=model).inc(completion_tokens)
    if estimated_cost_usd > 0:
        AI_GATEWAY_ESTIMATED_COST_USD.labels(tier=tier, model=model).inc(estimated_cost_usd)


def record_schedule_wave_metric(direction: str, status: str):
    SCHEDULE_WAVES_EXECUTED_TOTAL.labels(direction=direction, status=status).inc()


def get_prometheus_metrics() -> bytes:
    """Serializes all registered metrics into Prometheus exposition text format."""
    return generate_latest(REGISTRY)


def record_request_metric(method: str, endpoint: str, status_code: int, duration_seconds: float):
    """Utility invoked by SRE middleware on each completed request."""
    norm_endpoint = _normalize_endpoint(endpoint)
    HTTP_REQUESTS_TOTAL.labels(method=method, endpoint=norm_endpoint, status=str(status_code)).inc()
    HTTP_REQUEST_DURATION_SECONDS.labels(method=method, endpoint=norm_endpoint).observe(duration_seconds)


def record_rate_limit_metric(endpoint: str):
    """Utility invoked when a request is rate-limited (HTTP 429)."""
    norm_endpoint = _normalize_endpoint(endpoint)
    RATE_LIMITED_REQUESTS_TOTAL.labels(endpoint=norm_endpoint).inc()


def record_copilot_query(provider: str, status: str, duration_seconds: float):
    """Utility invoked when a Copilot query completes."""
    COPILOT_QUERIES_TOTAL.labels(provider=provider, status=status).inc()
    COPILOT_QUERY_DURATION_SECONDS.labels(provider=provider).observe(duration_seconds)


def record_remediation_metric(action_type: str, environment: str = "production"):
    """Utility invoked when a remediation action is executed."""
    REMEDIATIONS_EXECUTED_TOTAL.labels(action_type=action_type, environment=environment).inc()


def sync_domain_gauges(inventory: Optional[Dict[str, Any]] = None):
    """Synchronizes live domain gauges with current system state."""
    # 1. Resolve inventory
    inv = inventory
    if not inv:
        try:
            from core.state import resolve_active_inventory
            inv = resolve_active_inventory()
        except ImportError:
            try:
                from backend.core.state import resolve_active_inventory
                inv = resolve_active_inventory()
            except ImportError:
                inv = {}

    if not inv or not inv.get("nodes"):
        try:
            from mock_database import DB
            inv = DB
        except ImportError:
            try:
                from backend.mock_database import DB
                inv = DB
            except ImportError:
                pass

    # 2. Spend & Nodes
    nodes = inv.get("nodes", []) if isinstance(inv, dict) else []
    spend = sum(float(n.get("cost", 7.60)) for n in nodes)
    if isinstance(inv, dict) and isinstance(inv.get("summary"), dict) and inv["summary"].get("monthly_spend"):
        spend = float(inv["summary"]["monthly_spend"])
    MONTHLY_SPEND_ANALYZED.set(round(spend, 2))

    # 3. FinOps Health Score & Pillar breakdown
    try:
        try:
            from engines.finops_analyzer import FinOpsAnalyzer
        except ImportError:
            from backend.engines.finops_analyzer import FinOpsAnalyzer

        finops_res = FinOpsAnalyzer.evaluate(inv) if inv else {}
        health = finops_res.get("health_breakdown", {})
        overall_score = float(health.get("overall_health_score", health.get("overall_score", 80.0)))
        FINOPS_HEALTH_SCORE.labels(pillar="overall").set(round(overall_score, 1))

        pillars = health.get("pillars", {})
        comp_score = float(pillars.get("compute_efficiency", {}).get("score", 25.0))
        store_score = float(pillars.get("storage_optimization", {}).get("score", 25.0))
        net_score = float(pillars.get("network_cleanliness", {}).get("score", 25.0))
        sec_score = float(pillars.get("security_posture", {}).get("score", 25.0))

        FINOPS_HEALTH_SCORE.labels(pillar="compute").set(round(comp_score, 1))
        FINOPS_HEALTH_SCORE.labels(pillar="storage").set(round(store_score, 1))
        FINOPS_HEALTH_SCORE.labels(pillar="network").set(round(net_score, 1))
        FINOPS_HEALTH_SCORE.labels(pillar="security").set(round(sec_score, 1))

        # Savings by pillar
        findings = finops_res.get("findings", [])
        total_savings = 0.0
        pillar_savings = {"compute": 0.0, "storage": 0.0, "network": 0.0, "security": 0.0}
        for f in findings:
            sav = float(f.get("estimated_monthly_savings", 0.0))
            cat = str(f.get("category", "compute")).lower()
            total_savings += sav
            if "compute" in cat or "instance" in cat:
                pillar_savings["compute"] += sav
            elif "storage" in cat or "ebs" in cat or "s3" in cat:
                pillar_savings["storage"] += sav
            elif "network" in cat or "eip" in cat or "nat" in cat:
                pillar_savings["network"] += sav
            else:
                pillar_savings["security"] += sav

        POTENTIAL_SAVINGS_IDENTIFIED.set(round(total_savings, 2))
        for p, s in pillar_savings.items():
            POTENTIAL_SAVINGS_BY_PILLAR.labels(pillar=p).set(round(s, 2))
    except Exception as e:
        logger.debug(f"Error updating FinOps health metrics: {e}")

    # 4. Idle Resources
    try:
        ebs_vols = inv.get("ebs_volumes", []) if isinstance(inv, dict) else []
        orphaned_ebs = sum(1 for v in ebs_vols if v.get("is_orphaned") or v.get("status") == "available")
        IDLE_RESOURCES_COUNT.labels(resource_type="ebs_unattached").set(orphaned_ebs)

        eips = inv.get("elastic_ips", []) if isinstance(inv, dict) else []
        unattached_eips = sum(1 for e in eips if e.get("is_unattached") or not e.get("instance_id"))
        IDLE_RESOURCES_COUNT.labels(resource_type="eip_unassociated").set(unattached_eips)

        idle_nodes = sum(
            1 for n in nodes
            if n.get("state") == "stopped" or (float(n.get("cpu_utilization", 100.0)) < 5.0 and float(n.get("network_in_kbs", 100.0)) < 10.0)
        )
        IDLE_RESOURCES_COUNT.labels(resource_type="ec2_idle").set(idle_nodes)

        rds = inv.get("rds_instances", []) if isinstance(inv, dict) else []
        idle_rds = sum(1 for r in rds if r.get("status") == "stopped" or r.get("connections", 10) == 0)
        IDLE_RESOURCES_COUNT.labels(resource_type="rds_idle").set(idle_rds)

        nats = inv.get("nat_gateways", []) if isinstance(inv, dict) else []
        idle_nats = sum(1 for ng in nats if ng.get("status") == "idle" or ng.get("active_connections", 1) == 0)
        IDLE_RESOURCES_COUNT.labels(resource_type="nat_idle").set(idle_nats)
    except Exception as e:
        logger.debug(f"Error updating idle resource gauges: {e}")

    # 5. Anomalies
    try:
        try:
            from services.cost_analytics import detect_cost_anomalies
        except ImportError:
            from backend.services.cost_analytics import detect_cost_anomalies

        daily_spend = inv.get("daily_spend", []) if isinstance(inv, dict) else []
        anomalies = detect_cost_anomalies(daily_spend) if daily_spend else []
        crit_count = sum(1 for a in anomalies if a.get("spike_percentage", 0) > 40)
        warn_count = len(anomalies) - crit_count
        ANOMALIES_DETECTED.labels(severity="critical").set(crit_count)
        ANOMALIES_DETECTED.labels(severity="warning").set(warn_count)
        ANOMALIES_DETECTED.labels(severity="info").set(0)
    except Exception:
        ANOMALIES_DETECTED.labels(severity="critical").set(0)
        ANOMALIES_DETECTED.labels(severity="warning").set(0)
        ANOMALIES_DETECTED.labels(severity="info").set(0)

    # 6. Database Connection Status
    try:
        try:
            from database.connection import ping_database
        except ImportError:
            from backend.database.connection import ping_database
        stat = ping_database()
        DATABASE_CONNECTED.set(1.0 if stat.get("status") == "connected" else 0.0)
    except Exception:
        DATABASE_CONNECTED.set(0.0)

    # 7. Connected Accounts
    try:
        try:
            from microservices.shared_state import connected_accounts
            CONNECTED_ACCOUNTS.set(max(1, len(connected_accounts)))
        except ImportError:
            from backend.microservices.shared_state import connected_accounts
            CONNECTED_ACCOUNTS.set(max(1, len(connected_accounts)))
    except Exception:
        CONNECTED_ACCOUNTS.set(1.0)

    # 8. Vector policies
    try:
        try:
            from services.vector_store import vector_knowledge_store
        except ImportError:
            from backend.services.vector_store import vector_knowledge_store
        if vector_knowledge_store:
            VECTOR_POLICIES_INDEXED.set(len(vector_knowledge_store.get_all_documents()))
    except Exception:
        pass

    # 9. OpenCost workloads
    try:
        try:
            from services.opencost_engine import opencost_engine
        except ImportError:
            from backend.services.opencost_engine import opencost_engine
        if opencost_engine:
            KUBERNETES_WORKLOADS_MONITORED.set(len(getattr(opencost_engine, "workloads", [])))
    except Exception:
        pass

    # 10. FOCUS records
    try:
        try:
            from engines.focus_lakehouse import focus_lakehouse
        except ImportError:
            from backend.engines.focus_lakehouse import focus_lakehouse
        if focus_lakehouse and hasattr(focus_lakehouse, "conn") and focus_lakehouse.conn:
            row = focus_lakehouse.conn.execute("SELECT COUNT(*) FROM focus_costs").fetchone()
            if row:
                FOCUS_RECORDS_INDEXED.set(row[0])
    except Exception:
        pass


def _normalize_endpoint(path: str) -> str:
    """Collapses dynamic IDs in URL paths to keep metric cardinality low."""
    if not path:
        return "/"
    parts = path.strip("/").split("/")
    norm_parts = []
    for p in parts:
        if any([
            p.startswith(("i-", "vol-", "snap-", "vpc-", "eipalloc-", "sg-", "watch-")),
            len(p) > 24 and any(c.isdigit() for c in p),
            p.isdigit()
        ]):
            norm_parts.append("{id}")
        else:
            norm_parts.append(p)
    return "/" + "/".join(norm_parts)

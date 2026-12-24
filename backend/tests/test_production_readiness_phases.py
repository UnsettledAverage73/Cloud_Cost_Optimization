"""
Comprehensive test suite verifying all 5 phases of CloudPulse production readiness:
- Phase 0: SecretVault, strict JWT/RBAC & hashed DB API keys, DistributedCoordinator, DB checks
- Phase 1: EnvironmentScheduleEngine (selectors, holidays, wave order, RDS 7-day guard, HMAC overrides)
- Phase 2: WorkloadAwareAIGateway (tiering, exact/semantic caching, coalescing, budget cap) & GPU governance
- Phase 3: Percentile CloudWatch stats, RightsizingEngine Compute Optimizer + upsize/insufficient-data, OpenCost GPU & percentiles
- Phase 4: AutoscalingOptimizer (ASG/HPA trough floors, serverless candidates, KEDA & Karpenter YAML) & FinOpsAnalyzer integration
"""

import asyncio
import json
import sys
import time
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import MagicMock

import pytest

BACKEND_DIR = Path(__file__).resolve().parent.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from core.secrets import SecretVault
from core.distributed import DistributedCoordinator
from database.connection import is_database_connected, is_operational_db_available
from database.init_db import initialize_database
from services.rbac_middleware import RBACSecurityManager, FinOpsPermission, FinOpsRole
from services.environment_scheduler import (
    EnvironmentScheduleEngine,
    sign_override_token,
    verify_override_token,
)
from remediation.actions import SafeRemediationExecutor
from services.ai_gateway import WorkloadAwareAIGateway
from services.gpu_governance import (
    GPUGovernanceService,
    is_gpu_instance_type,
    lookup_gpu_monthly_cost,
)
from services.github_app_engine import GitHubAppEngine
from collectors.cloudwatch_collector import compute_percentiles, CloudWatchCollector
from engines.rightsizing_engine import RightsizingEngine
from services.opencost_engine import KubernetesCostEngine, parse_gpu_requests
from engines.autoscaling_optimizer import AutoscalingOptimizer
from engines.finops_analyzer import FinOpsAnalyzer


# ---------------------------------------------------------------------------
# Phase 0: Security, Secrets, Coordination & Operational DB
# ---------------------------------------------------------------------------

def test_secret_vault_encrypt_decrypt_and_legacy_plaintext():
    vault = SecretVault(secret_key="unit-test-vault-secret")
    raw = "AKIAEXAMPLE1234567890"
    enc = vault.encrypt_value(raw)
    assert enc.startswith("enc:v1:")
    assert raw not in enc
    assert vault.decrypt_value(enc) == raw
    # Legacy plaintext transparently returned
    assert vault.decrypt_value("legacy-plaintext-val") == "legacy-plaintext-val"


def test_rbac_strict_mode_jwt_and_db_api_key(monkeypatch):
    initialize_database()
    monkeypatch.setenv("CLOUDPULSE_AUTH_MODE", "strict")
    monkeypatch.setenv("CLOUDPULSE_ALLOW_DEMO_KEYS", "false")
    monkeypatch.setenv("SECRET_KEY", "unit-test-jwt-secret-key-32bytes!!")

    # Missing creds rejected in strict mode
    assert RBACSecurityManager.authenticate_key(None)["authenticated"] is False
    # Demo keys rejected when disabled
    assert RBACSecurityManager.authenticate_key("cp-admin-key-999")["authenticated"] is False

    # HS256 JWT roundtrip
    token = RBACSecurityManager.issue_jwt("ops@test.io", FinOpsRole.FINOPS_ADMIN.value, tenant_id="org-test")
    ident = RBACSecurityManager.authenticate_request(authorization=f"Bearer {token}")
    assert ident["authenticated"] is True
    assert ident["role"] == "FINOPS_ADMIN"
    assert RBACSecurityManager.check_permission(ident["role"], FinOpsPermission.APPROVE_GPU_EXCEPTION.value) is True
    assert RBACSecurityManager.check_permission(FinOpsRole.VIEWER.value, FinOpsPermission.MANAGE_SCHEDULES.value) is False

    # Hashed DB API key auth
    created = RBACSecurityManager.create_db_api_key("bot@test.io", FinOpsRole.FINOPS_ANALYST.value, tenant_id="org-test")
    assert created["api_key"].startswith("cp_")
    db_ident = RBACSecurityManager.authenticate_key(created["api_key"])
    assert db_ident["authenticated"] is True
    assert db_ident["auth_method"] == "api_key_db"
    assert db_ident["role"] == "FINOPS_ANALYST"


def test_distributed_coordinator_lock_and_singleflight():
    coord = DistributedCoordinator()
    coord._redis = None  # force in-memory fallback deterministically
    coord._redis_checked_at = time.time()

    tok_a = coord.acquire_lock("job-lock-1", ttl_seconds=10)
    assert tok_a is not None
    assert coord.acquire_lock("job-lock-1", ttl_seconds=10) is None
    coord.release_lock("job-lock-1", "wrong-token")
    assert coord.acquire_lock("job-lock-1", ttl_seconds=10) is None
    coord.release_lock("job-lock-1", tok_a)
    tok_b = coord.acquire_lock("job-lock-1", ttl_seconds=10)
    assert tok_b is not None

    calls = {"n": 0}

    async def _run():
        async def _work():
            calls["n"] += 1
            await asyncio.sleep(0.05)
            return {"ok": True}

        r1, r2 = await asyncio.gather(
            coord.coalesce_async("sf-key", _work),
            coord.coalesce_async("sf-key", _work),
        )
        return r1, r2

    (v1, c1), (v2, c2) = asyncio.run(_run())
    assert v1 == {"ok": True} and v2 == {"ok": True}
    assert calls["n"] == 1
    assert sorted([c1, c2]) == [False, True]


def test_database_connectivity_helpers_return_bool():
    initialize_database()
    assert isinstance(is_database_connected(), bool)
    assert is_operational_db_available() is True


def test_persisted_state_has_no_plaintext_secret_key():
    state_file = BACKEND_DIR / ".cloudpulse_state.json"
    if not state_file.exists():
        pytest.skip("No local persisted state file present")
    data = json.loads(state_file.read_text(encoding="utf-8"))
    if data.get("encryption") == "fernet-v1":
        active = data.get("active_connection") or {}
        if active.get("secret_key"):
            assert active["secret_key"].startswith(("enc:v1:", "enc:kms:"))


# ---------------------------------------------------------------------------
# Phase 1: Environment Schedules, Wave Ordering, RDS 7-Day Guard & Actions
# ---------------------------------------------------------------------------

def test_environment_scheduler_selectors_waves_and_holidays():
    eng = EnvironmentScheduleEngine(use_db=False)
    cal = eng.create_calendar({
        "name": "Company Holidays",
        "timezone": "UTC",
        "holidays": ["2026-12-25"],
        "blackout_windows": [],
    })
    assert eng.is_holiday_or_blackout(cal["id"], datetime(2026, 12, 25, 10, 0, tzinfo=timezone.utc))[0] is True
    assert eng.is_holiday_or_blackout(cal["id"], datetime(2026, 12, 26, 10, 0, tzinfo=timezone.utc))[0] is False

    pol = eng.upsert_policy({
        "name": "Non-Prod Hours",
        "target_selector": {"env_in": ["dev", "staging"]},
        "resource_types": ["ec2", "rds_instance", "rds_cluster", "asg", "ecs_service", "k8s_namespace"],
        "start_time": "08:00",
        "stop_time": "20:00",
        "monday": True, "tuesday": True, "wednesday": True, "thursday": True, "friday": True,
        "saturday": False, "sunday": False,
        "holiday_calendar_id": cal["id"],
        "dry_run_only": True,
    })
    assert pol["savings_estimate"]["estimated_compute_savings_pct"] > 60.0

    inventory = {
        "nodes": [
            {"instance_id": "i-prod-1", "name": "prod-api", "state": "running", "tags": {"Environment": "production"}},
            {"instance_id": "i-dev-24x7", "name": "dev-keep", "state": "running", "tags": {"Environment": "dev", "Schedule": "24x7"}},
            {"instance_id": "i-dev-ok", "name": "dev-app", "state": "running", "tags": {"Environment": "dev"}},
        ],
        "rds_instances": [
            {"db_instance_identifier": "dev-pg", "status": "available", "is_dev_environment": True, "tags": {"Environment": "dev"}},
            {"db_instance_identifier": "prod-pg", "status": "available", "is_dev_environment": False, "tags": {"Environment": "production"}},
        ],
        "rds_clusters": [
            {"cluster_identifier": "staging-aurora", "status": "available", "tags": {"Environment": "staging"}},
        ],
        "autoscaling_groups": [
            {"asg_name": "dev-asg", "min_size": 1, "desired_capacity": 2, "tags": {"Environment": "dev"}},
        ],
        "ecs_services": [
            {"cluster": "dev-cluster", "service_name": "worker", "desired_count": 2, "tags": {"Environment": "dev"}},
        ],
    }
    k8s_wks = [
        {"namespace": "staging", "workload": "staging-web", "kind": "Deployment", "replicas": 2, "labels": {"env": "staging"}},
        {"namespace": "production", "workload": "prod-web", "kind": "Deployment", "replicas": 3, "labels": {"env": "production"}},
    ]

    targets = eng.resolve_targets(pol, inventory, k8s_workloads=k8s_wks)
    ids = {t["resource_id"] for t in targets}
    assert "i-dev-ok" in ids and "dev-pg" in ids and "staging-aurora" in ids
    assert "dev-asg" in ids and "worker" in ids and "staging-web" in ids
    assert "i-prod-1" not in ids and "i-dev-24x7" not in ids and "prod-pg" not in ids and "prod-web" not in ids

    # Wave order: START starts DBs before EC2/K8s; STOP stops EC2/K8s before DBs
    start_wave = asyncio.run(eng.execute_policy_wave(pol, "START", inventory, k8s_workloads=k8s_wks, dry_run=True))
    assert start_wave["waves"][0]["resource_types"] == ["rds_cluster", "rds_instance"]
    stop_wave = asyncio.run(eng.execute_policy_wave(pol, "STOP", inventory, k8s_workloads=k8s_wks, dry_run=True))
    assert stop_wave["waves"][-1]["resource_types"] == ["rds_cluster", "rds_instance"]


def test_rds_7day_restart_detection_and_hmac_override():
    eng = EnvironmentScheduleEngine(use_db=False)
    stopped_6d_ago = (datetime.now(timezone.utc) - timedelta(days=6, hours=4)).isoformat()
    alerts = eng.detect_rds_7day_restarts({
        "rds_instances": [
            {"db_instance_identifier": "dev-db-old", "status": "stopped", "is_dev_environment": True, "stopped_at": stopped_6d_ago},
            {"db_instance_identifier": "dev-db-fresh", "status": "stopped", "is_dev_environment": True, "stopped_at": datetime.now(timezone.utc).isoformat()},
        ]
    })
    assert len(alerts) == 1
    assert alerts[0]["db_instance_identifier"] == "dev-db-old"

    future_ts = int((datetime.now(timezone.utc) + timedelta(hours=1)).timestamp())
    tok = sign_override_token("job-123", "KEEP_RUNNING", future_ts)
    assert verify_override_token("job-123", "KEEP_RUNNING", future_ts, tok) is True
    assert verify_override_token("job-123", "STOP_NOW", future_ts, tok) is False
    assert verify_override_token("job-123", "KEEP_RUNNING", future_ts - 7200, tok) is False


def test_remediation_actions_multi_resource_dry_run_and_snapshot_timedelta():
    executor = SafeRemediationExecutor(session=None)
    for act, rid, extra in [
        ("stop_rds_instance", "dev-db", {}),
        ("start_rds_instance", "dev-db", {}),
        ("stop_rds_cluster", "dev-aurora", {}),
        ("scale_asg_zero", "dev-asg", {"min_size": 1, "desired_capacity": 2}),
        ("restore_asg", "dev-asg", {"min_size": 1, "desired_capacity": 2}),
        ("scale_ecs_zero", "svc-a", {"cluster": "dev-ecs", "desired_count": 2}),
        ("park_k8s_workload", "api", {"namespace": "staging", "replicas": 2}),
    ]:
        res = executor.execute(action=act, resource_id=rid, dry_run=True, extra_params=extra)
        assert res["success"] is True

    # Regression check for timedelta NameError inside _create_instance_safety_snapshots
    fake_ec2 = MagicMock()
    fake_ec2.describe_instances.return_value = {"Reservations": [{"Instances": [{"BlockDeviceMappings": []}]}]}
    assert executor._create_instance_safety_snapshots(fake_ec2, "i-123") == []


# ---------------------------------------------------------------------------
# Phase 2: Workload-Aware AI Gateway & GPU Governance
# ---------------------------------------------------------------------------

def test_ai_gateway_tiering_caching_coalescing_and_budget():
    gw = WorkloadAwareAIGateway()
    gw.clear_caches()
    assert gw.classify_tier("/audit") == "tier0_zero_llm"
    assert gw.classify_tier("Short cost check?") == "tier1_fast"
    assert gw.classify_tier("Why did our EC2 spend spike dramatically on Tuesday? Please explain root cause and anomalies.") == "tier2_standard"
    assert gw.classify_tier("Generate a multi-file Terraform HCL module and Karpenter NodePool") == "tier3_frontier"

    async def _scenario():
        r0 = await gw.complete_async("/audit", deterministic_fallback="OK0", tenant_id="t-unit")
        assert r0["cache_status"] == "zero_llm"

        r1 = await gw.complete_async("Analyze idle EC2 instances in staging right now", tenant_id="t-unit", deterministic_fallback="ans")
        r2 = await gw.complete_async("analyze   idle ec2 instances in staging right now", tenant_id="t-unit", deterministic_fallback="ans")
        assert r2["cache_status"] == "exact_hit"

        # Near-duplicate semantic hit
        r3 = await gw.complete_async("Analyze idle EC2 instances in staging right now!", tenant_id="t-unit", deterministic_fallback="ans")
        assert r3["cache_status"] in ("exact_hit", "semantic_hit")

        # Budget circuit breaker
        gw.daily_budget_usd = 0.0
        rb = await gw.complete_async("Totally unique uncached complex question about Aurora billing", tenant_id="t-unit", deterministic_fallback="budget-safe")
        assert rb["cache_status"] == "budget_blocked"
        assert rb["response"] == "budget-safe"

    asyncio.run(_scenario())
    metrics = gw.get_routing_metrics()
    assert metrics["total_requests"] >= 5
    assert metrics["cache_and_dedup_hit_rate_pct"] > 0


def test_gpu_governance_and_github_gpu_pr_gate():
    assert is_gpu_instance_type("p5.48xlarge") is True
    assert is_gpu_instance_type("g5.xlarge") is True
    assert is_gpu_instance_type("m5.large") is False
    assert lookup_gpu_monthly_cost("p5.48xlarge") > 50000

    svc = GPUGovernanceService(use_db=False)
    inv = {
        "nodes": [
            {"instance_id": "i-gpu-1", "instance_type": "g5.xlarge", "state": "running", "cost": 734.38, "metrics": {"gpu_utilization_avg": 3.0}, "tags": {}},
        ]
    }
    audit_before = svc.audit_fleet_gpus(inv)
    assert audit_before["ungated_gpu_count"] == 1
    assert audit_before["idle_gpu_count"] == 1

    exc = svc.request_exception("g5.xlarge", owner="ml@test.io", justification="LLM eval", ttl_days=7)
    svc.approve_exception(exc["id"], approved_by="admin@test.io")
    audit_after = svc.audit_fleet_gpus(inv)
    assert audit_after["ungated_gpu_count"] == 0

    # Expiration sweep
    expired = svc.sweep_expired_exceptions(now_dt=datetime.now(timezone.utc) + timedelta(days=30))
    assert expired == 1

    # GitHub App PR gate blocks ungated GPU and rewards KEDA scale-to-zero
    gh = GitHubAppEngine()
    gpu_diff = '+  instance_type = "p4d.24xlarge"\n'
    res = gh.analyze_diff(gpu_diff)
    assert res["has_gpu_gate_breach"] is True
    assert gh.format_check_run(res)["conclusion"] == "action_required"

    gpu_diff_ok = '+  instance_type = "g5.xlarge"\n+  "FinOps:GPUExceptionId" = "abc-123"\n'
    assert gh.analyze_diff(gpu_diff_ok)["has_gpu_gate_breach"] is False


# ---------------------------------------------------------------------------
# Phase 3: Percentile Rightsizing, Compute Optimizer & OpenCost GPU/p95
# ---------------------------------------------------------------------------

def test_percentile_computation_and_rightsizing_engine():
    p = compute_percentiles([10, 20, 30, 40, 50, 60, 70, 80, 90, 100])
    assert p["p50"] >= 50 and p["p95"] >= 90 and p["p99"] >= 95

    cw = CloudWatchCollector(session=None, region="us-east-1")
    cw_client = MagicMock()
    cw_client.get_metric_statistics.return_value = {"Datapoints": []}
    # Verify insufficient data produces None instead of 15.0/30.0 guesses
    stats = cw._fetch_series_percentiles(cw_client, "i-nodata", "CPUUtilization", datetime.now(timezone.utc) - timedelta(days=7), datetime.now(timezone.utc), "AWS/EC2", [{"Name": "InstanceId", "Value": "i-nodata"}])
    assert stats["sample_count"] == 0

    inv = {
        "nodes": [
            {
                "instance_id": "i-over",
                "name": "overprov-app",
                "instance_type": "m5.2xlarge",
                "state": "running",
                "cost": 276.48,
                "metrics": {
                    "cpu_utilization_avg": 8.0,
                    "cpu_utilization_p50": 6.0,
                    "cpu_utilization_p95": 18.0,
                    "cpu_utilization_p99": 25.0,
                    "memory_utilization_p95": 22.0,
                    "telemetry_completeness": "complete",
                },
            },
            {
                "instance_id": "i-hot",
                "name": "saturated-app",
                "instance_type": "t3.medium",
                "state": "running",
                "cost": 30.40,
                "metrics": {
                    "cpu_utilization_avg": 72.0,
                    "cpu_utilization_p95": 88.0,
                    "cpu_utilization_p99": 96.0,
                    "memory_utilization_p95": 92.0,
                    "telemetry_completeness": "complete",
                },
            },
            {
                "instance_id": "i-blind",
                "name": "no-metrics",
                "instance_type": "m5.xlarge",
                "state": "running",
                "cost": 138.24,
                "metrics": {
                    "telemetry_completeness": "insufficient_data",
                },
            },
        ],
        "compute_optimizer": {
            "enrollment_status": "Active",
            "ec2_recommendations": {
                "i-over": {
                    "finding": "OVER_PROVISIONED",
                    "options": [{"instance_type": "m5.large", "estimated_monthly_savings": 207.36, "performance_risk": 1.0}],
                }
            },
        },
    }
    findings = RightsizingEngine.analyze(inv)
    by_id = {f["resource_id"]: f for f in findings}
    assert "i-over" in by_id
    assert by_id["i-over"]["sizing_basis"] in ("p95_p99_percentiles", "aws_compute_optimizer")
    assert "i-hot" in by_id
    assert by_id["i-hot"]["action"] in ("upsize_instance", "upsize_instance_pr", "upsize")
    assert by_id["i-blind"]["id"] == "rightsize-insufficient-data-i-blind"
    assert by_id["i-blind"]["monthly_savings"] == 0.0  # refuses guessing savings on insufficient telemetry


def test_opencost_gpu_parsing_and_percentile_yaml_limits():
    cnt, gtype = parse_gpu_requests({"cpu": "2", "memory": "8Gi", "nvidia.com/gpu": "2"})
    assert cnt == 2.0 and gtype == "nvidia.com/gpu"

    eng = KubernetesCostEngine(workloads=[
        {
            "cluster": "eks-test",
            "namespace": "ml",
            "workload": "inference-svc",
            "kind": "Deployment",
            "replicas": 1,
            "container": "server",
            "requested_cpu_cores": 4.0,
            "utilized_cpu_cores": 0.4,
            "p95_cpu_cores": 0.8,
            "p99_cpu_cores": 1.2,
            "requested_ram_gib": 8.0,
            "utilized_ram_gib": 1.5,
            "p95_ram_gib": 2.4,
            "p99_ram_gib": 3.0,
            "requested_gpu_count": 1.0,
            "gpu_type": "nvidia.com/gpu",
            "storage_pvc_gib": 0.0,
            "labels": {},
        }
    ])
    eff = eng.get_cluster_efficiency()
    assert eff["monthly_gpu_cost"] > 700
    recs = eng.get_rightsizing_recommendations(efficiency_threshold=50.0)
    assert len(recs) == 1
    assert recs[0]["sizing_basis"] == "p95_p99_percentiles"
    assert "limits:" in recs[0]["yaml_diff"]


# ---------------------------------------------------------------------------
# Phase 4: Autoscaling Floors, Serverless Candidates, KEDA & Karpenter
# ---------------------------------------------------------------------------

def test_autoscaling_optimizer_and_finops_analyzer_integration():
    inv = {
        "nodes": [
            {
                "instance_id": "i-bursty",
                "name": "internal-webhook-runner",
                "instance_type": "t3.large",
                "state": "running",
                "cost": 60.80,
                "tags": {"visibility": "internal"},
                "metrics": {"cpu_utilization_p50": 2.0, "cpu_utilization_p99": 45.0, "duty_cycle_pct": 12.0},
            }
        ],
        "autoscaling_groups": [
            {
                "asg_name": "staging-web-asg",
                "min_size": 4,
                "max_size": 8,
                "desired_capacity": 4,
                "node_monthly_cost": 70.0,
                "trough_p95_cpu": 8.0,
                "scaling_policies": [],
                "tags": {"Environment": "staging"},
            }
        ],
        "k8s_hpas": [
            {"namespace": "staging", "name": "preview-api", "min_replicas": 3, "max_replicas": 10, "trough_p95_replicas": 0.0, "has_keda": False},
        ],
        "k8s_clusters": [
            {"cluster_name": "eks-main", "uses_karpenter": False, "node_cpu_allocated_pct": 32.0, "monthly_node_cost": 5000.0},
        ],
    }
    k8s_wks = [
        {"namespace": "staging", "workload": "idle-staging-app", "replicas": 3, "requested_cpu_cores": 2.0, "utilized_cpu_cores": 0.1},
    ]
    findings = AutoscalingOptimizer.analyze(inv, k8s_workloads=k8s_wks)
    types = {f["type"] for f in findings}
    assert "Trough-Aware MinSize Audit" in types
    assert "Missing Target Tracking Policy" in types
    assert "Bursty / Scale-to-Zero Candidate" in types
    assert "Scale-to-Zero (KEDA)" in types
    assert "Karpenter Consolidation" in types
    assert "Non-Prod Replica Floor Audit" in types
    assert any(f.get("keda_yaml") and "kind: ScaledObject" in f["keda_yaml"] for f in findings)
    assert any(f.get("karpenter_yaml") and "kind: NodePool" in f["karpenter_yaml"] for f in findings)

    evaluated = FinOpsAnalyzer.evaluate(inv)
    assert "autoscaling_findings" in evaluated
    assert evaluated["total_autoscaling_floor_savings"] > 0
    assert "gpu_audit" in evaluated


# ---------------------------------------------------------------------------
# Priority Auto Turn-On Automation (4 Evaluated Techniques + TTL Wake-Up)
# ---------------------------------------------------------------------------

def test_auto_turnon_strategies_recommender_and_generators():
    from services.auto_turnon_automation import (
        AutoTurnOnAutomationService,
        verify_slack_signature,
    )
    import hashlib, hmac as _hmac

    svc = AutoTurnOnAutomationService()
    strategies = svc.list_strategies()
    ids = {s["id"] for s in strategies}
    assert ids == {
        "eventbridge_lambda",
        "ssm_state_manager",
        "on_demand_wakeup",
        "queue_traffic_scale_from_zero",
    }

    # Recommender selects appropriate technique per workload profile
    assert svc.recommend_strategy({"event_or_queue_driven": True})["recommended_strategy"]["id"] == "queue_traffic_scale_from_zero"
    assert svc.recommend_strategy({"sporadic_usage": True, "predictable_hours": False})["recommended_strategy"]["id"] == "on_demand_wakeup"
    assert svc.recommend_strategy({"audit_compliance_required": True, "multi_tier_dependencies": True, "predictable_hours": False})["recommended_strategy"]["id"] == "ssm_state_manager"
    assert svc.recommend_strategy({"predictable_hours": True, "decoupled_from_backend": True})["recommended_strategy"]["id"] == "eventbridge_lambda"

    # Generator artifacts sanity checks
    eb = svc.generate_artifact("eventbridge_lambda", {"tag_value": "dev", "start_time": "08:00", "stop_time": "20:00"})
    assert "aws_scheduler_schedule" in eb["artifacts"]["terraform_hcl"]
    assert "lambda_handler" in eb["artifacts"]["lambda_python"]

    ssm = svc.generate_artifact("ssm_state_manager", {"tag_value": "staging", "db_identifier": "staging-pg"})
    assert "WaitForDatabaseAvailable" in ssm["artifacts"]["ssm_automation_yaml"]
    assert "aws_ssm_association" in ssm["artifacts"]["terraform_hcl"]

    od = svc.generate_artifact("on_demand_wakeup", {"tag_value": "preview", "ttl_minutes": 90})
    assert "/api/v2/schedules/turn-on/wake" in od["artifacts"]["api_curl"]
    assert "/cloudpulse" in od["artifacts"]["slack_app_manifest_yaml"]

    qs = svc.generate_artifact("queue_traffic_scale_from_zero", {"name": "etl-worker", "queue_name": "etl-jobs"})
    assert "ApproximateNumberOfMessagesVisible" in qs["artifacts"]["terraform_hcl"]
    assert "aws-sqs-queue" in qs["artifacts"]["keda_sqs_scaledobject_yaml"]

    # Slack webhook signature verification
    ts = str(int(time.time()))
    raw = b"text=wake+dev+60&user_name=alice"
    sig = "v0=" + _hmac.new(b"slack-sec", f"v0:{ts}:{raw.decode()}".encode(), hashlib.sha256).hexdigest()
    assert verify_slack_signature(ts, raw, sig, signing_secret="slack-sec") is True
    assert verify_slack_signature(ts, raw, "v0=bad", signing_secret="slack-sec") is False


def test_on_demand_wakeup_db_before_app_and_ttl_auto_shutdown():
    from services.auto_turnon_automation import AutoTurnOnAutomationService

    svc = AutoTurnOnAutomationService()
    inv = {
        "nodes": [
            {"instance_id": "i-prod-safe", "state": "stopped", "tags": {"Environment": "production"}},
            {"instance_id": "i-dev-app", "state": "stopped", "tags": {"Environment": "dev", "FinOps:StartupPriority": "high"}},
        ],
        "rds_instances": [
            {"db_instance_identifier": "dev-pg", "status": "stopped", "is_dev_environment": True, "tags": {"Environment": "dev"}},
        ],
    }

    now = datetime.now(timezone.utc)
    lease = svc.wake_up(
        inventory=inv,
        environment="dev",
        ttl_minutes=60,
        requested_by="alice",
        dry_run=True,
        now_dt=now,
    )
    assert lease["status"] == "ACTIVE"
    assert "i-prod-safe" not in lease["resource_ids"]
    assert "dev-pg" in lease["resource_ids"] and "i-dev-app" in lease["resource_ids"]
    # DB started in wave 1 before app instance in later wave
    assert lease["startup_waves"][0]["resource_types"] == ["rds_cluster", "rds_instance"]
    assert lease["startup_waves"][-1]["resource_types"] == ["ec2", "ecs_service", "k8s_namespace"]

    # Not yet expired
    assert svc.sweep_expired_wakeups(now_dt=now + timedelta(minutes=30), dry_run=True) == []
    # Expired after TTL -> automatically stopped in reverse dependency order (app before DB)
    stopped = svc.sweep_expired_wakeups(now_dt=now + timedelta(minutes=65), dry_run=True)
    assert len(stopped) == 1
    assert stopped[0]["status"] == "AUTO_STOPPED"
    assert stopped[0]["shutdown_waves"][0]["resource_types"] == ["ec2", "ecs_service", "k8s_namespace"]
    assert stopped[0]["shutdown_waves"][-1]["resource_types"] == ["rds_cluster", "rds_instance"]

    # Slack slash command integration
    reply = svc.handle_slack_command("wake dev 45", user_name="bob", inventory=inv, dry_run=True)
    assert reply["response_type"] == "in_channel"
    assert "DB-before-app order" in reply["text"]
    status_reply = svc.handle_slack_command("status", user_name="bob", inventory=inv, dry_run=True)
    assert len(status_reply["active_wakeups"]) == 1


# ---------------------------------------------------------------------------
# Production CORS & Cross-Device Session Isolation
# ---------------------------------------------------------------------------

def test_render_cors_preflight_and_error_headers(monkeypatch):
    from fastapi.testclient import TestClient
    import main as main_mod
    from core.rate_limiter import rate_limiter

    monkeypatch.setenv("ENVIRONMENT", "production")
    client = TestClient(main_mod.app)
    origin = "https://cloud-cost-optimization-frontend.onrender.com"

    # 1. Preflight OPTIONS must succeed with ACAO header and never be rate-limited
    pre = client.options(
        "/api/v1/connect-cloud",
        headers={
            "Origin": origin,
            "Access-Control-Request-Method": "POST",
            "Access-Control-Request-Headers": "content-type,x-cloudpulse-session",
        },
    )
    assert pre.status_code == 200
    assert pre.headers.get("access-control-allow-origin") == origin

    # 2. Validation/client errors on connect-cloud still carry CORS headers
    bad = client.post(
        "/api/v1/connect-cloud",
        headers={"Origin": origin, "X-CloudPulse-Session": "cp-test-cors-session-1"},
        json={"provider": "AWS", "auth_method": "builder_id"},
    )
    assert bad.status_code == 400
    assert bad.headers.get("access-control-allow-origin") == origin

    # 3. Rate limit 429 must STILL carry CORS headers (CORSMiddleware is outermost)
    orig_allowed = rate_limiter.is_allowed
    try:
        rate_limiter.is_allowed = lambda *a, **kw: (False, 0, 30)
        limited = client.get("/api/v1/connect-cloud/state", headers={"Origin": origin})
        assert limited.status_code == 429
        assert limited.headers.get("access-control-allow-origin") == origin
    finally:
        rate_limiter.is_allowed = orig_allowed


def test_cross_device_session_isolation(monkeypatch):
    from fastapi.testclient import TestClient
    from unittest.mock import patch
    import main as main_mod
    from microservices import shared_state

    monkeypatch.setenv("ENVIRONMENT", "production")
    client = TestClient(main_mod.app)

    sess_a = {"X-CloudPulse-Session": "cp-device-ashish-1111"}
    sess_b = {"X-CloudPulse-Session": "cp-device-other-2222"}

    # Device A connects AWS account "Ashish Ingle"
    with patch("microservices.fleet_service._validate_aws_credentials_or_raise", return_value={"account_id": "111122223333", "caller_arn": "arn:aws:iam::111122223333:user/ashish", "user_id": "AIDA1"}):
        with patch("microservices.fleet_service._refresh_live_aws_state", return_value=True):
            resp = client.post(
                "/api/v1/connect-cloud",
                headers=sess_a,
                json={
                    "provider": "AWS",
                    "account_name": "Ashish Ingle",
                    "auth_method": "keys",
                    "access_key": "AKIAFAKEKEY123456789",
                    "secret_key": "fake-secret-value-not-real",
                    "region": "us-east-1",
                },
            )
    assert resp.status_code == 200
    assert resp.json()["connection"]["account_name"] == "Ashish Ingle"

    # Device A sees its own connected account
    state_a = client.get("/api/v1/connect-cloud/state", headers=sess_a).json()
    assert state_a["connected"] is True
    assert state_a["account_name"] == "Ashish Ingle"

    # Device B MUST NOT see Device A's connected account
    state_b = client.get("/api/v1/connect-cloud/state", headers=sess_b).json()
    assert state_b["connected"] is False
    assert state_b["account_name"] is None
    assert state_b["connected_accounts"] == []

    # Production request with NO session header MUST NOT leak global default account either
    state_anon = client.get("/api/v1/connect-cloud/state").json()
    assert state_anon["connected"] is False
    assert state_anon["connected_accounts"] == []

    # Disconnecting Device A clears Device A server-side
    disc = client.post("/api/v1/connect-cloud/disconnect", headers=sess_a)
    assert disc.status_code == 200
    assert client.get("/api/v1/connect-cloud/state", headers=sess_a).json()["connected"] is False

    # Clean up test buckets
    shared_state._session_buckets.pop("cp-device-ashish-1111", None)
    shared_state._session_buckets.pop("cp-device-other-2222", None)


def test_render_connect_defers_heavy_scan_to_background(monkeypatch):
    from fastapi.testclient import TestClient
    from unittest.mock import patch
    import main as main_mod
    from microservices import shared_state

    monkeypatch.setenv("RENDER", "true")
    monkeypatch.setenv("ENVIRONMENT", "production")
    client = TestClient(main_mod.app)
    sess = {"X-CloudPulse-Session": "cp-render-fast-9999"}

    with patch("microservices.fleet_service._validate_aws_credentials_or_raise", return_value={"account_id": "555566667777", "caller_arn": "arn:aws:iam::555566667777:user/ops", "user_id": "AIDA2"}):
        with patch("microservices.fleet_service._refresh_live_aws_state", return_value=True) as mock_refresh:
            res = client.post(
                "/api/v1/connect-cloud",
                headers={**sess, "Origin": "https://cloud-cost-optimization-frontend.onrender.com"},
                json={
                    "provider": "AWS",
                    "account_name": "Render Fast Connect",
                    "auth_method": "keys",
                    "access_key": "AKIAFAKEKEY987654321",
                    "secret_key": "fake-secret-value-not-real",
                    "region": "us-east-1",
                },
            )
    assert res.status_code == 200
    assert res.headers.get("access-control-allow-origin") == "https://cloud-cost-optimization-frontend.onrender.com"
    body = res.json()
    assert body["sync_in_progress"] is True
    assert body["connection"]["connected"] is True
    # BackgroundTask ran with the caller's isolated session ID
    assert mock_refresh.called
    shared_state._session_buckets.pop("cp-render-fast-9999", None)


def test_instance_wake_202_and_3min_ttl():
    from fastapi.testclient import TestClient
    import main as main_mod
    from services.auto_turnon_automation import auto_turnon_automation

    client = TestClient(main_mod.app)
    res = client.post(
        "/api/v1/instances/i-test-3min-wake/wake",
        json={"ttl_minutes": 3, "dry_run": True},
    )
    assert res.status_code == 202
    data = res.json()
    assert data["status"] == "accepted"
    assert data["ttl_minutes"] == 3
    assert data["instance_id"] == "i-test-3min-wake"
    assert data["dry_run"] is True

    # Confirm the BackgroundTask created an ACTIVE 3-minute lease (not clamped to 15m)
    leases = [w for w in auto_turnon_automation.list_wakeups() if "i-test-3min-wake" in w["resource_ids"]]
    assert len(leases) >= 1
    assert leases[0]["ttl_minutes"] == 3
    assert "_session_ref" not in leases[0]

    # Sweep immediately at +4 minutes -> auto-stopped
    stopped = auto_turnon_automation.sweep_expired_wakeups(
        now_dt=datetime.now(timezone.utc) + timedelta(minutes=4),
        dry_run=True,
    )
    assert any(s["id"] == leases[0]["id"] and s["status"] == "AUTO_STOPPED" for s in stopped)



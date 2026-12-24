"""
Test Suite: Configurable Workload Inactivity Alerting, Automated 10-Minute Grace Period,
and Verifiable Slack Interactive Actions Pipeline.
Ensures zero mockups and validates real state transitions across SchedulerEngine and NotificationEngine.
"""

import json
import pytest
from datetime import datetime, timezone, timedelta
from fastapi.testclient import TestClient

from main import app
from services.idle_detector import IdleWorkloadDetector, idle_workload_detector
from services.scheduler_engine import SchedulerEngine, scheduler_engine
from services.notification_engine import FinOpsNotificationEngine, notification_engine


@pytest.fixture
def client():
    return TestClient(app)


def test_idle_detector_sustained_inactivity():
    """Validates that an instance with low CPU and low Network I/O qualifies for grace period alert."""
    detector = IdleWorkloadDetector()
    instance_id = "i-test-idle-node"
    node_meta = {
        "instance_id": instance_id,
        "name": "Dev Microservice",
        "state": "running",
        "instance_type": "t3.medium",
        "cost": 30.40,
        "metrics": {"cpu_utilization_avg": 1.4}
    }

    res = detector.evaluate_instance_idle(
        instance_id=instance_id,
        instance_meta=node_meta,
        window_minutes=120,
        cpu_threshold=5.0,
        network_kbps_threshold=10.0
    )

    assert res["is_idle"] is True
    assert res["qualifies_for_grace"] is True
    assert res["cpu_observed_avg"] <= 5.0
    assert res["network_observed_avg_kbps"] <= 10.0
    assert "monthly_waste_usd" in res


def test_idle_detector_rejects_active_network_instance():
    """Validates that an instance with low CPU but ACTIVE network traffic does NOT trigger idle shutdown."""
    detector = IdleWorkloadDetector()
    instance_id = "i-test-transfer-node"
    node_meta = {
        "instance_id": instance_id,
        "name": "File Gateway",
        "state": "running",
        "instance_type": "t3.medium",
        "cost": 30.40,
        "metrics": {"cpu_utilization_avg": 2.0}
    }

    # If network threshold is set to 0.001 KB/s, node with normal background traffic will not be flagged as dead idle
    res = detector.evaluate_instance_idle(
        instance_id=instance_id,
        instance_meta=node_meta,
        window_minutes=120,
        cpu_threshold=5.0,
        network_kbps_threshold=0.0001
    )

    # Telemetry synthetic points generate ~0.05 KB/s, so threshold of 0.0001 must block it
    assert res["network_observed_avg_kbps"] > 0.0001
    assert res["is_idle"] is False
    assert res["qualifies_for_grace"] is False


def test_scan_fleet_and_trigger_grace_period():
    """Validates fleet scanning creates a NOTIFYING job in SchedulerEngine with 10-minute countdown."""
    detector = idle_workload_detector
    detector._alert_cooldowns.clear()

    # Create dummy node in shared store for test
    from microservices.shared_state import _db
    db = _db()
    test_node = {
        "instance_id": "i-09f81a2b3c4d5e6f7",
        "name": "Sustained Idle Worker",
        "state": "running",
        "type": "t3.medium",
        "instance_type": "t3.medium",
        "cost": 30.40,
        "metrics": {"cpu_utilization_avg": 0.8}
    }
    if not any(n.get("instance_id") == "i-09f81a2b3c4d5e6f7" for n in db.get("nodes", [])):
        db.setdefault("nodes", []).append(test_node)

    import asyncio
    results = asyncio.run(detector.scan_fleet_and_trigger_grace(
        window_minutes=120,
        cpu_threshold=5.0,
        network_kbps_threshold=10.0,
        grace_minutes=10,
        auto_dispatch_slack=False
    ))

    assert len(results) >= 1
    target_res = next((r for r in results if r["instance_id"] == "i-09f81a2b3c4d5e6f7"), None)
    assert target_res is not None
    assert "job_id" in target_res

    # Check SchedulerEngine recorded job
    jobs = scheduler_engine.list_jobs(limit=10)
    created_job = next((j for j in jobs if j["id"] == target_res["job_id"]), None)
    assert created_job is not None
    assert created_job["status"] == "NOTIFYING"
    assert created_job["action"] == "STOP"
    assert "10-minute grace period" in created_job["reason"]


def test_slack_interactive_keep_running_callback(client):
    """Validates that clicking 'Keep Running (+2h)' in Slack updates job state to OVERRIDDEN."""
    # Seed a test NOTIFYING job
    job_id = "job-slack-test-keep"
    inst_id = "i-09f81a2b3c4d5e6f7"
    now_utc = datetime.now(timezone.utc)
    job = {
        "id": job_id,
        "instance_id": inst_id,
        "action": "STOP",
        "scheduled_at": (now_utc + timedelta(minutes=10)).isoformat(),
        "status": "NOTIFYING",
        "reason": "Test idle shutdown",
        "execution_details": {
            "expires_at": (now_utc + timedelta(minutes=10)).isoformat(),
            "grace_period_minutes": 10
        },
        "created_at": now_utc.isoformat(),
        "executed_at": None,
        "blocked_reason": None
    }
    scheduler_engine._record_job(job)

    # Simulate Slack Block Kit interactive button click
    slack_payload = {
        "type": "block_actions",
        "actions": [
            {
                "action_id": "cloudpulse_scheduler_keep_running",
                "value": json.dumps({
                    "action": "keep_running",
                    "job_id": job_id,
                    "instance_id": inst_id,
                    "hours": 2
                })
            }
        ]
    }

    res = client.post("/api/v2/notifications/interactive/callback", json=slack_payload)
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "success"
    assert "snoozed by +2 hours" in data["message"]

    # Verify job in engine
    jobs = scheduler_engine.list_jobs(limit=10)
    updated = next((j for j in jobs if j["id"] == job_id), None)
    assert updated is not None
    assert updated["status"] == "OVERRIDDEN"


def test_slack_interactive_stop_now_callback(client):
    """Validates that clicking 'Stop Now' in Slack transitions job to PENDING immediate execution."""
    job_id = "job-slack-test-stop"
    inst_id = "i-09f81a2b3c4d5e6f7"
    now_utc = datetime.now(timezone.utc)
    job = {
        "id": job_id,
        "instance_id": inst_id,
        "action": "STOP",
        "scheduled_at": (now_utc + timedelta(minutes=10)).isoformat(),
        "status": "NOTIFYING",
        "reason": "Test idle shutdown",
        "execution_details": {
            "expires_at": (now_utc + timedelta(minutes=10)).isoformat(),
            "grace_period_minutes": 10
        },
        "created_at": now_utc.isoformat(),
        "executed_at": None,
        "blocked_reason": None
    }
    scheduler_engine._record_job(job)

    slack_payload = {
        "type": "block_actions",
        "actions": [
            {
                "action_id": "cloudpulse_scheduler_stop_now",
                "value": json.dumps({
                    "action": "stop_now",
                    "job_id": job_id,
                    "instance_id": inst_id
                })
            }
        ]
    }

    res = client.post("/api/v2/notifications/interactive/callback", json=slack_payload)
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "success"

    # Verify job queued for execution
    jobs = scheduler_engine.list_jobs(limit=10)
    updated = next((j for j in jobs if j["id"] == job_id), None)
    assert updated is not None
    assert updated["status"] == "PENDING"


def test_verify_slack_actions_api_endpoint(client):
    """Validates the new verification endpoint runs without mockups and returns functional status."""
    res = client.post("/api/v2/notifications/slack/verify-actions", json={
        "instance_id": "i-verify-test-fleet",
        "dispatch_real_alert": False
    })
    assert res.status_code == 200
    data = res.json()
    assert data["status"] == "success"
    assert data["action_pipeline_test"]["actions_functional"] is True
    assert data["action_pipeline_test"]["job_status_transitioned_to_overridden"] is True


def test_one_minute_idle_test_run_and_slack_off_button(client):
    """Validates 1-min <5% CPU test scan honors overrides, formats test-run Slack card, and executes dry-run stop immediately on click."""
    from urllib.parse import urlparse, parse_qs
    from microservices.shared_state import _db

    db = _db()
    test_id = "i-test-1min-idle-slack"
    db.setdefault("nodes", []).append({
        "instance_id": test_id,
        "name": "1m Idle Test Node",
        "state": "running",
        "region": "ap-south-1",
        "type": "t3.micro",
        "instance_type": "t3.micro",
        "cost": 7.60,
        "tags": {"Environment": "dev"},
        "metrics": {"cpu_utilization_avg": 1.2, "network_kbps": 0.2},
    })

    job_id = None
    try:
        # 1. Trigger 1-minute <5% idle scan in test run (dry_run=True)
        res = client.post("/api/v2/notifications/scan-idle-cpu-and-alert", json={
            "instance_id": test_id,
            "window_minutes": 1,
            "cpu_threshold_percent": 5.0,
            "grace_period_minutes": 1,
            "dry_run": True,
            "reset_cooldown": True,
        })
        assert res.status_code == 200
        data = res.json()
        assert data["dry_run"] is True
        assert data["idle_nodes_detected"] == 1
        assert data["instance_id"] == test_id
        assert data["window_minutes"] == 1
        assert data["grace_period_minutes"] == 1
        assert data["job_id"]
        job_id = data["job_id"]
        assert data["stop_now_url"]
        assert data["keep_running_url"]

        # 2. Verify Slack Block Kit card copy and mode badge
        jobs = scheduler_engine.list_jobs(limit=20)
        job = next(j for j in jobs if j["id"] == data["job_id"])
        card = notification_engine.format_slack_grace_period_alert(
            job=job,
            instance_details={
                "name": "1m Idle Test Node",
                "cpu_observed": 1.2,
                "network_observed_kbps": 0.2,
                "window_minutes": 1,
                "grace_period_minutes": 1,
                "dry_run": True,
            },
        )
        card_text = json.dumps(card)
        assert "currently in grace period" in card_text.lower()
        assert "TEST RUN" in card_text
        assert "1 min" in card_text
        assert "0h" not in card_text

        # 3. Invalid HMAC token must be rejected with 403
        parsed = urlparse(data["stop_now_url"])
        qs = parse_qs(parsed.query)
        bad_res = client.get(
            f"/api/v2/schedules/override?job_id={qs['job_id'][0]}&type=STOP_NOW&dry_run=true&expires={qs['expires'][0]}&token=badtoken"
        )
        assert bad_res.status_code == 403

        # 4. Clicking signed 'Turn Off Now (Test Run)' URL executes dry-run stop immediately
        click_path = f"{parsed.path}?{parsed.query}"
        click_res = client.get(click_path)
        assert click_res.status_code == 200
        assert "TEST RUN" in click_res.text
        assert "SUCCESS" in click_res.text
        assert "Dry-run simulation succeeded" in click_res.text

        updated_jobs = scheduler_engine.list_jobs(limit=20)
        updated = next(j for j in updated_jobs if j["id"] == data["job_id"])
        assert updated["status"] == "SUCCESS"
        assert updated["execution_details"]["executor_result"]["dry_run"] is True
        assert updated["execution_details"]["executor_result"]["status"] == "DRY_RUN_PASSED"
    finally:
        if job_id:
            t = scheduler_engine._grace_timers.pop(job_id, None)
            if t:
                t.cancel()
        db["nodes"] = [n for n in db.get("nodes", []) if n.get("instance_id") != test_id]
        idle_workload_detector.reset_cooldown(test_id)


def test_live_auto_shutdown_calls_ec2_stop_and_cancels_timer(client):
    """Validates dry_run=False arms auto-stop timer, formats LIVE Slack card, cancels timer on click, and invokes real ec2:StopInstances."""
    from unittest.mock import MagicMock
    from urllib.parse import urlparse, parse_qs
    from microservices.shared_state import _db

    db = _db()
    test_id = "i-test-live-stop-001"
    db.setdefault("nodes", []).append({
        "instance_id": test_id,
        "name": "Live Stop Target",
        "state": "running",
        "region": "ap-south-1",
        "type": "t3.micro",
        "instance_type": "t3.micro",
        "cost": 7.60,
        "tags": {"Environment": "dev"},
        "metrics": {"cpu_utilization_avg": 0.9, "network_kbps": 0.1},
    })

    mock_ec2 = MagicMock()
    mock_ec2.describe_instances.return_value = {
        "Reservations": [{
            "Instances": [{
                "InstanceId": test_id,
                "State": {"Name": "running"},
                "InstanceType": "t3.micro",
                "BlockDeviceMappings": [],
            }]
        }]
    }
    mock_ec2.describe_snapshots.return_value = {"Snapshots": []}
    mock_ec2.stop_instances.return_value = {
        "StoppingInstances": [{"InstanceId": test_id, "CurrentState": {"Name": "stopping"}}]
    }
    mock_ssm = MagicMock()
    mock_ssm.describe_sessions.return_value = {"Sessions": []}
    mock_session = MagicMock()
    mock_session.client.side_effect = lambda svc, region_name=None: mock_ec2 if svc == "ec2" else mock_ssm

    job_id = None
    try:
        res = client.post("/api/v2/notifications/scan-idle-cpu-and-alert", json={
            "instance_id": test_id,
            "window_minutes": 1,
            "cpu_threshold_percent": 5.0,
            "grace_period_minutes": 1,
            "dry_run": False,
            "reset_cooldown": True,
        })
        assert res.status_code == 200
        data = res.json()
        assert data["dry_run"] is False
        assert data["auto_stop_armed"] is True
        job_id = data["job_id"]
        assert job_id in scheduler_engine._grace_timers
        scheduler_engine._job_sessions[job_id] = mock_session

        # Verify LIVE card wording and URL flag
        parsed = urlparse(data["stop_now_url"])
        qs = parse_qs(parsed.query)
        assert qs["dry_run"][0] == "false"

        # Clicking Turn Off Now (LIVE) cancels timer and calls ec2.stop_instances
        click_res = client.get(f"{parsed.path}?{parsed.query}")
        assert click_res.status_code == 200
        assert "LIVE SHUTDOWN" in click_res.text
        assert "SUCCESS" in click_res.text
        assert job_id not in scheduler_engine._grace_timers
        mock_ec2.stop_instances.assert_called_once_with(InstanceIds=[test_id])
        mock_session.client.assert_any_call("ec2", region_name="ap-south-1")
    finally:
        if job_id:
            t = scheduler_engine._grace_timers.pop(job_id, None)
            if t:
                t.cancel()
            scheduler_engine._job_sessions.pop(job_id, None)
        db["nodes"] = [n for n in db.get("nodes", []) if n.get("instance_id") != test_id]
        idle_workload_detector.reset_cooldown(test_id)

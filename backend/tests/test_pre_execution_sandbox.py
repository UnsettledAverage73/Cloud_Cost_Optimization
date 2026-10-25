import pytest
from fastapi.testclient import TestClient

from main import app
from remediation.sandbox_engine import sandbox_engine, ACTIVE_SIMULATIONS


@pytest.fixture
def client():
    return TestClient(app)


def test_sandbox_simulation_idle_nonprod_passes(client):
    """Verifies that an idle non-production instance passes all 5 sandbox layers with low risk."""
    payload = {
        "resource_id": "i-09f81a2b3c4d5e6f7",
        "action": "stop_instance",
        "allow_force": False,
        "tags": {"Environment": "development"}
    }
    resp = client.post("/api/v2/remediation/sandbox-simulate", json=payload)
    assert resp.status_code == 200
    data = resp.json()

    assert data["status"] == "APPROVED_FOR_EXECUTION"
    assert data["can_execute"] is True
    assert data["risk_assessment"]["risk_score"] < 25
    assert data["risk_assessment"]["risk_level"] == "LOW"
    assert data["financial_impact"]["net_monthly_savings_usd"] > 0
    assert "simulation_id" in data
    assert len(data["execution_recipe"]) >= 4

    # Verify safety verifications
    verifs = data["safety_verifications"]
    assert verifs["active_sessions"]["status"] == "PASSED"
    assert verifs["backup_operations"]["status"] == "PASSED"
    assert verifs["environment_guard"]["status"] == "PASSED"


def test_sandbox_simulation_production_blocks_without_force(client):
    """Verifies that production instances are blocked from shutdown without explicit override."""
    payload = {
        "resource_id": "i-09f81a2b3c4d5e6f7",
        "action": "stop_instance",
        "allow_force": False,
        "tags": {"Environment": "production"}
    }
    resp = client.post("/api/v2/remediation/sandbox-simulate", json=payload)
    assert resp.status_code == 200
    data = resp.json()

    assert data["status"] == "BLOCKED_BY_SAFETY_GUARDRAILS"
    assert data["can_execute"] is False
    assert data["risk_assessment"]["risk_score"] >= 50
    assert data["risk_assessment"]["risk_level"] in ["HIGH", "CRITICAL"]
    assert any("Production" in rf for rf in data["risk_assessment"]["risk_factors"])


def test_sandbox_simulation_production_allows_with_force(client):
    """Verifies that production instances can be approved when allow_force=True is supplied."""
    payload = {
        "resource_id": "i-09f81a2b3c4d5e6f7",
        "action": "stop_instance",
        "allow_force": True,
        "tags": {"Environment": "production"}
    }
    resp = client.post("/api/v2/remediation/sandbox-simulate", json=payload)
    assert resp.status_code == 200
    data = resp.json()

    assert data["status"] == "APPROVED_FOR_EXECUTION"
    assert data["can_execute"] is True


def test_sandbox_simulation_active_ssh_blocks(client):
    """Verifies that active developer terminal sessions trigger an immediate pre-flight block."""
    payload = {
        "resource_id": "i-09f81a2b3c4d5e6f7",
        "action": "stop_instance",
        "allow_force": False,
        "tags": {"active_ssh": "true", "Environment": "dev"}
    }
    resp = client.post("/api/v2/remediation/sandbox-simulate", json=payload)
    assert resp.status_code == 200
    data = resp.json()

    assert data["can_execute"] is False
    assert data["safety_verifications"]["active_sessions"]["status"] == "BLOCKED"
    assert any("SSH" in rf or "terminal" in rf for rf in data["risk_assessment"]["risk_factors"])


def test_sandbox_simulation_backup_running_blocks(client):
    """Verifies that in-flight EBS snapshots/backups prevent power-state shutdown."""
    payload = {
        "resource_id": "i-09f81a2b3c4d5e6f7",
        "action": "stop_instance",
        "allow_force": False,
        "tags": {"backup_running": "true", "Environment": "dev"}
    }
    resp = client.post("/api/v2/remediation/sandbox-simulate", json=payload)
    assert resp.status_code == 200
    data = resp.json()

    assert data["can_execute"] is False
    assert data["safety_verifications"]["backup_operations"]["status"] == "BLOCKED"
    assert any("backup" in rf.lower() or "snapshot" in rf.lower() for rf in data["risk_assessment"]["risk_factors"])


def test_direct_execution_with_canary_watchdog(client):
    """Verifies two-phase execution: sandbox simulation followed by live atomic stop with SLA canary."""
    target_id = "i-09f81a2b3c4d5e6f7"

    # Step 1: Simulate
    sim_resp = client.post("/api/v2/remediation/sandbox-simulate", json={
        "resource_id": target_id,
        "action": "stop_instance",
        "allow_force": True
    })
    assert sim_resp.status_code == 200
    sim_id = sim_resp.json()["simulation_id"]

    # Step 2: Execute
    exec_resp = client.post("/api/v2/remediation/execute-action", json={
        "resource_id": target_id,
        "action": "stop_instance",
        "simulation_id": sim_id,
        "allow_force": True,
        "initiator": "finops-lead@enterprise.com"
    })
    assert exec_resp.status_code == 200
    exec_data = exec_resp.json()

    assert exec_data["status"] == "EXECUTED"
    assert exec_data["new_state"] == "stopped"
    assert exec_data["watch_id"] is not None
    assert exec_data["watchdog_duration_minutes"] == 60
    assert exec_data["rollback_ready"] is True

    # Step 3: Check Canary Status
    canary_resp = client.get(f"/api/v2/remediation/canary-status/{target_id}")
    assert canary_resp.status_code == 200
    canary_data = canary_resp.json()

    assert canary_data["is_monitoring"] is True
    assert canary_data["remaining_minutes"] >= 58
    assert canary_data["rollback_ready"] is True


def test_rollback_action_restores_running_state(client):
    """Verifies that rollback triggers instant recovery to running state and cancels watchdog."""
    target_id = "i-09f81a2b3c4d5e6f7"

    rollback_resp = client.post("/api/v2/remediation/rollback", json={
        "resource_id": target_id,
        "reason": "Developer request for testing recovery"
    })
    assert rollback_resp.status_code == 200
    rb_data = rollback_resp.json()

    assert rb_data["status"] == "ROLLED_BACK"
    assert rb_data["current_state"] == "running"


def test_get_simulation_receipt_by_id(client):
    """Verifies that cached simulation receipts can be looked up by simulation_id."""
    sim_resp = client.post("/api/v2/remediation/sandbox-simulate", json={
        "resource_id": "i-09f81a2b3c4d5e6f7",
        "action": "stop_instance",
        "allow_force": False
    })
    assert sim_resp.status_code == 200
    sim_id = sim_resp.json()["simulation_id"]

    get_resp = client.get(f"/api/v2/remediation/simulations/{sim_id}")
    assert get_resp.status_code == 200
    assert get_resp.json()["simulation_id"] == sim_id


def test_assume_role_with_retry_transient_recovery(monkeypatch):
    """Verifies that transient STS Throttling errors trigger backoff retry and recover."""
    from unittest.mock import MagicMock
    from botocore.exceptions import ClientError
    from remediation.sandbox_engine import assume_role_with_retry

    mock_sts = MagicMock()
    call_count = 0

    def mock_assume_role(**kwargs):
        nonlocal call_count
        call_count += 1
        if call_count < 3:
            raise ClientError(
                {"Error": {"Code": "ThrottlingException", "Message": "Rate exceeded"}},
                "AssumeRole"
            )
        return {
            "Credentials": {
                "AccessKeyId": "ASIA_MOCK_KEY",
                "SecretAccessKey": "MOCK_SECRET",
                "SessionToken": "MOCK_TOKEN",
                "Expiration": "2026-10-26T00:00:00Z"
            }
        }

    mock_sts.assume_role = mock_assume_role

    mock_session = MagicMock()
    mock_session.client.return_value = mock_sts

    result_session = assume_role_with_retry(
        role_arn="arn:aws:iam::123456789012:role/FinOpsCrossAccountRole",
        role_session_name="TestRetrySession",
        region_name="us-west-2",
        base_session=mock_session,
        max_retries=3,
        base_backoff_sec=0.01
    )

    assert result_session is not None
    assert call_count == 3


def test_assume_role_non_retryable_error_stops_immediately():
    """Verifies that non-retryable IAM AccessDenied errors fail fast without retry loops."""
    from unittest.mock import MagicMock
    from botocore.exceptions import ClientError
    from remediation.sandbox_engine import assume_role_with_retry

    mock_sts = MagicMock()
    call_count = 0

    def mock_assume_role(**kwargs):
        nonlocal call_count
        call_count += 1
        raise ClientError(
            {"Error": {"Code": "AccessDenied", "Message": "User is not authorized"}},
            "AssumeRole"
        )

    mock_sts.assume_role = mock_assume_role
    mock_session = MagicMock()
    mock_session.client.return_value = mock_sts

    result_session = assume_role_with_retry(
        role_arn="arn:aws:iam::123456789012:role/UnauthorizedRole",
        base_session=mock_session,
        max_retries=3,
        base_backoff_sec=0.01
    )

    assert result_session is None
    assert call_count == 1

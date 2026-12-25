"""Tests for Backend Architect hardening controls:
- FOCUS lakehouse SQL injection/SSRF/comment/multi-statement/row-cap enforcement
- Security headers (HSTS on HTTPS, CSP on API responses, omitted on /docs)
- Rate limiter bounded memory eviction & X-Forwarded-For sanitization
- Global unhandled exception redaction + X-Request-ID envelope + CORS headers
- Settings webhook SSRF validation & JWT expiry bounds
- /readyz SLI telemetry & ORM composite index definitions
"""

import pytest
from fastapi.testclient import TestClient

from main import app
from core.rate_limiter import SlidingWindowRateLimiter
from database.models import (
    CloudResource,
    GitOpsPullRequestRecord,
    OptimizationFinding,
    RemediationAuditLedger,
    SLAWatchRecord,
    ScheduleWaveExecution,
)
from engines.focus_lakehouse import FOCUSLakehouse, MAX_QUERY_ROWS, validate_readonly_sql


@pytest.mark.parametrize(
    "bad_sql",
    [
        "",
        "   ",
        "DROP TABLE focus_costs",
        "DELETE FROM focus_costs",
        "SELECT 1; DROP TABLE focus_costs",
        "SELECT 1 -- trailing comment",
        "SELECT /* hidden */ 1 FROM focus_costs",
        "SELECT * FROM read_text('/etc/passwd')",
        "SELECT * FROM read_csv_auto('http://169.254.169.254/latest/meta-data/')",
        "SELECT * FROM read_parquet('/tmp/secret.parquet')",
        "SELECT getenv('AWS_SECRET_ACCESS_KEY')",
        "SELECT * FROM duckdb_secrets()",
        "WITH x AS (SELECT 1) COPY x TO '/tmp/out.csv'",
        "SELECT * FROM focus_costs WHERE ResourceID = 'a' ; SELECT 2",
        "SELECT " + "1+" * 6000 + "1",
    ],
)
def test_focus_lakehouse_blocks_unsafe_sql(bad_sql):
    with pytest.raises(ValueError):
        validate_readonly_sql(bad_sql)


def test_focus_lakehouse_allows_safe_sql_with_keywords_in_literals():
    cleaned = validate_readonly_sql(
        "SELECT ServiceName FROM focus_costs WHERE ServiceName = 'drop -- copy delete';"
    )
    assert cleaned.startswith("SELECT ServiceName")
    assert not cleaned.endswith(";")


def test_focus_lakehouse_row_cap_and_limit_bounds():
    lh = FOCUSLakehouse()
    assert len(lh.get_top_cost_drivers(limit=0)) == 0
    assert MAX_QUERY_ROWS == 5000


def test_rate_limiter_bounds_memory_and_returns_stats():
    limiter = SlidingWindowRateLimiter(window_seconds=60, use_redis=False, max_clients=100)
    for i in range(150):
        allowed, _, _ = limiter.is_allowed(f"ip-{i}:default", max_requests=10)
        assert allowed is True
    stats = limiter.get_stats()
    assert stats["tracked_clients"] <= stats["max_tracked_clients"]
    assert stats["window_seconds"] == 60


def test_security_headers_csp_and_hsts():
    client = TestClient(app)
    res = client.get(
        "/healthz",
        headers={"X-Forwarded-Proto": "https", "Origin": "http://localhost:3000"},
    )
    assert res.status_code == 200
    assert res.headers.get("X-Content-Type-Options") == "nosniff"
    assert res.headers.get("X-Permitted-Cross-Domain-Policies") == "none"
    assert res.headers.get("Strict-Transport-Security") == "max-age=31536000; includeSubDomains"
    assert "default-src 'none'" in (res.headers.get("Content-Security-Policy") or "")
    assert res.headers.get("X-Request-ID")

    docs_res = client.get("/docs")
    assert docs_res.status_code == 200
    assert "Content-Security-Policy" not in docs_res.headers


def test_settings_webhook_ssrf_validation():
    client = TestClient(app)
    for bad_url in [
        "http://169.254.169.254/latest/meta-data/",
        "file:///etc/passwd",
        "javascript:alert(1)",
        "https://",
    ]:
        res = client.put("/api/settings", json={"slackWebhookUrl": bad_url})
        assert res.status_code == 400
        res2 = client.put("/api/settings", json={"teamsWebhookUrl": bad_url})
        assert res2.status_code == 400

    ok_res = client.put("/api/settings", json={"slackWebhookUrl": ""})
    assert ok_res.status_code == 200


def test_auth_token_expiry_bounds():
    client = TestClient(app)
    assert client.post("/api/v2/auth/token", json={"expires_minutes": 0}).status_code == 400
    assert client.post("/api/v2/auth/token", json={"expires_minutes": 999999}).status_code == 400
    assert client.post("/api/v2/auth/token", json={"expires_minutes": "abc"}).status_code == 400


def test_unhandled_exception_handler_redacts_details_and_attaches_request_id():
    from fastapi import APIRouter

    temp_router = APIRouter()

    @temp_router.get("/__test_boom_500")
    async def boom():
        raise RuntimeError("secret-db-password-leak")

    app.include_router(temp_router)
    client = TestClient(app, raise_server_exceptions=False)
    res = client.get(
        "/__test_boom_500",
        headers={"Origin": "http://localhost:3000", "X-Request-ID": "req-test-500"},
    )
    assert res.status_code == 500
    body = res.json()
    assert body["error"] == "internal_server_error"
    assert body["request_id"] == "req-test-500"
    assert "secret-db-password-leak" not in body["detail"]
    assert res.headers.get("X-Request-ID") == "req-test-500"
    assert res.headers.get("Access-Control-Allow-Origin") == "http://localhost:3000"


def test_readyz_reports_operational_backend_and_rate_limiter_stats():
    client = TestClient(app)
    res = client.get("/readyz")
    assert res.status_code in (200, 503)
    checks = res.json()["checks"]
    assert "operational_backend" in checks
    assert "db_latency_ms" in checks
    assert "rate_limiter" in checks


def test_hot_path_orm_composite_indexes_declared():
    def idx_names(model):
        return {idx.name for idx in model.__table__.indexes}

    assert "idx_res_account_state" in idx_names(CloudResource)
    assert {"idx_findings_org_status", "idx_findings_acct_status", "idx_findings_resource"} <= idx_names(OptimizationFinding)
    assert {"idx_audit_org_time", "idx_audit_resource_time"} <= idx_names(RemediationAuditLedger)
    assert "idx_wave_policy_started" in idx_names(ScheduleWaveExecution)
    assert {"idx_sla_status_breached", "idx_sla_resource"} <= idx_names(SLAWatchRecord)
    assert {"idx_gitops_pr_created", "idx_gitops_pr_status_rollback"} <= idx_names(GitOpsPullRequestRecord)


def test_browser_session_bucket_persists_across_memory_eviction_and_stays_isolated():
    try:
        from core.session_ctx import current_session_id
        from database.init_db import initialize_database
        from microservices import shared_state
        from schemas import CloudConnectRequest
    except ImportError:
        from backend.core.session_ctx import current_session_id
        from backend.database.init_db import initialize_database
        from backend.microservices import shared_state
        from backend.schemas import CloudConnectRequest

    initialize_database()
    sid_a = "test-browser-session-persist-a"
    sid_b = "test-browser-session-persist-b"

    tok_a = current_session_id.set(sid_a)
    try:
        shared_state.clear_session_credentials()
        shared_state._save_active_credentials(
            CloudConnectRequest(
                provider="AWS",
                account_name="PersistTestAcct",
                region="us-east-1",
                auth_method="iam_role",
                role_arn="arn:aws:iam::123456789012:role/CloudPulsePersistTest",
                external_id="ext-secret-123",
            )
        )
        assert shared_state._connection_state()["connected"] is True

        # Simulate server restart / worker switch by wiping in-memory session buckets
        shared_state._session_buckets.clear()

        hydrated = shared_state._connection_state()
        assert hydrated["connected"] is True
        assert hydrated["account_name"] == "PersistTestAcct"
        assert hydrated["role_arn"] == "arn:aws:iam::123456789012:role/CloudPulsePersistTest"
    finally:
        current_session_id.reset(tok_a)

    # Another browser session must remain completely isolated
    tok_b = current_session_id.set(sid_b)
    try:
        assert shared_state._connection_state()["connected"] is False
    finally:
        current_session_id.reset(tok_b)

    # Explicit disconnect removes DB persistence as well
    tok_a2 = current_session_id.set(sid_a)
    try:
        shared_state.clear_session_credentials()
        shared_state._session_buckets.clear()
        assert shared_state._connection_state()["connected"] is False
    finally:
        current_session_id.reset(tok_a2)


def test_direct_and_ttl_instance_turn_on_endpoint():
    client = TestClient(app)

    res_direct = client.post(
        "/api/v1/instances/i-0abc123456789def0/start",
        json={"dry_run": True, "region": "us-east-1"},
    )
    assert res_direct.status_code == 200
    body_direct = res_direct.json()
    assert body_direct["instance_id"] == "i-0abc123456789def0"
    assert body_direct["dry_run"] is True
    assert "auto_shutdown_at" not in body_direct

    res_ttl = client.post(
        "/api/v1/instances/i-0abc123456789def0/start",
        json={"dry_run": True, "ttl_minutes": 45, "region": "us-east-1"},
    )
    assert res_ttl.status_code == 200
    body_ttl = res_ttl.json()
    assert body_ttl["status"] == "accepted"
    assert body_ttl["ttl_minutes"] == 45
    assert "auto_shutdown_at" in body_ttl


def test_telemetry_hub_session_isolation_diagnostics_and_eviction():
    import asyncio
    try:
        from services.telemetry_streamer import TelemetryHub
    except ImportError:
        from backend.services.telemetry_streamer import TelemetryHub

    class _DummyWS:
        def __init__(self):
            self.sent = []
        async def accept(self):
            return None
        async def send_json(self, payload):
            self.sent.append(payload)

    hub = TelemetryHub()
    ws_a = _DummyWS()
    ws_b = _DummyWS()

    asyncio.run(hub.register_listener("i-session-test-1", ws_a, session_id="sid-alpha", instance_state="stopped"))
    asyncio.run(hub.register_listener("i-session-test-1", ws_b, session_id="sid-beta", instance_state="stopped"))

    diag_a = hub.get_session_diagnostics("sid-alpha")
    diag_b = hub.get_session_diagnostics("sid-beta")
    assert diag_a["session_scoped"] is True
    assert diag_a["active_stream_count"] == 1
    assert diag_a["total_subscribers"] == 1
    assert diag_b["active_stream_count"] == 1

    # Evicting sid-alpha must NOT affect sid-beta
    assert hub.evict_session("sid-alpha") == 1
    assert hub.get_session_diagnostics("sid-alpha")["active_stream_count"] == 0
    assert hub.get_session_diagnostics("sid-beta")["active_stream_count"] == 1

    client = TestClient(app)
    res = client.get("/api/v2/telemetry/sessions")
    assert res.status_code == 200
    body = res.json()
    assert "active_stream_count" in body
    assert "streams" in body

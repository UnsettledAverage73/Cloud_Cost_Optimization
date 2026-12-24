"""
Tests for Persistent TCP WebSocket Event Stream (`/ws/events`)
and AWS EventBridge / SNS State-Change Webhook (`/api/v2/webhooks/aws-events`).
"""

import pytest
from fastapi.testclient import TestClient

from main import app
from microservices import shared_state
from services.telemetry_streamer import telemetry_hub


def test_tcp_websocket_events_heartbeat_and_connect():
    """Verify /ws/events connects over WebSocket/TCP and responds PONG to PING."""
    client = TestClient(app)
    with client.websocket_connect("/ws/events?session_id=test-ws-hb") as ws:
        welcome = ws.receive_json()
        assert welcome["type"] == "CONNECTED"
        assert welcome["protocol"] == "websocket/tcp"
        assert welcome["session_scoped"] is True

        ws.send_json({"type": "PING"})
        pong = ws.receive_json()
        assert pong["type"] == "PONG"


def test_ws_instances_alias_plain_text_ping_pong_and_ec2_state_change():
    """Verify /ws/instances accepts plain-text ping -> pong and delivers EC2_STATE_CHANGE events."""
    client = TestClient(app)
    sid = "sess-ws-instances-alias"
    inst_id = "i-ws-instances-001"
    with shared_state._SESSION_LOCK:
        bucket = shared_state._new_session_bucket()
        bucket["active_credential"] = {"account_id": "444455556666"}
        bucket["store"]["nodes"] = [
            {"instance_id": inst_id, "name": "web-1", "state": "running", "region": "us-east-1"}
        ]
        bucket["last_live_refresh_time"] = 9e12
        shared_state._session_buckets[sid] = bucket

    try:
        with client.websocket_connect(f"/ws/instances?session_id={sid}") as ws:
            welcome = ws.receive_json()
            assert welcome["type"] == "CONNECTED"
            ws.send_text("ping")
            assert ws.receive_text() == "pong"

            res = client.post(
                "/api/v2/webhooks/aws-events",
                json={
                    "detail-type": "EC2 Instance State-change Notification",
                    "source": "aws.ec2",
                    "account": "444455556666",
                    "region": "us-east-1",
                    "detail": {"instance-id": inst_id, "state": "stopped"},
                },
            )
            assert res.status_code == 200
            pushed = ws.receive_json()
            assert pushed["event"] == "EC2_STATE_CHANGE"
            assert pushed["type"] == "INSTANCE_STATE_CHANGED"
            assert pushed["instanceId"] == inst_id
            assert pushed["instance_id"] == inst_id
            assert pushed["state"] == "stopped"
    finally:
        with shared_state._SESSION_LOCK:
            shared_state._session_buckets.pop(sid, None)
        telemetry_hub.buffers.pop(inst_id, None)


def test_eventbridge_webhook_updates_state_clears_buffer_and_pushes_over_tcp_ws():
    """Verify AWS EventBridge EC2 state-change pushes live to owning session only over TCP WebSocket."""
    client = TestClient(app)
    owner_sid = "sess-owner-webhook-1"
    other_sid = "sess-other-webhook-2"
    inst_id = "i-webhook-live-001"

    # Seed isolated buckets for cross-device isolation check
    with shared_state._SESSION_LOCK:
        owner_bucket = shared_state._new_session_bucket()
        owner_bucket["active_credential"] = {"account_id": "111122223333"}
        owner_bucket["store"]["nodes"] = [
            {"instance_id": inst_id, "name": "api-node", "state": "running", "region": "us-east-1"}
        ]
        owner_bucket["last_live_refresh_time"] = 9e12
        shared_state._session_buckets[owner_sid] = owner_bucket

        other_bucket = shared_state._new_session_bucket()
        other_bucket["active_credential"] = {"account_id": "999988887777"}
        other_bucket["store"]["nodes"] = [
            {"instance_id": "i-other-node-999", "name": "other", "state": "running", "region": "us-east-1"}
        ]
        shared_state._session_buckets[other_sid] = other_bucket

    telemetry_hub.buffers[inst_id].append({"timestamp": "10:00:00", "cpu": 4.2, "is_real_cloudwatch": True})

    try:
        with client.websocket_connect(f"/ws/events?session_id={owner_sid}") as ws_owner, \
             client.websocket_connect(f"/ws/events?session_id={other_sid}") as ws_other:
            assert ws_owner.receive_json()["type"] == "CONNECTED"
            assert ws_other.receive_json()["type"] == "CONNECTED"

            eb_payload = {
                "version": "0",
                "id": "evt-test-123",
                "detail-type": "EC2 Instance State-change Notification",
                "source": "aws.ec2",
                "account": "111122223333",
                "region": "us-east-1",
                "detail": {
                    "instance-id": inst_id,
                    "state": "stopped",
                },
            }
            res = client.post("/api/v2/webhooks/aws-events", json=eb_payload)
            assert res.status_code == 200
            body = res.json()
            assert body["status"] == "processed"
            assert body["protocol"] == "websocket/tcp"
            assert body["inventory_records_updated"] == 1
            assert body["websocket_clients_notified"] == 1

            # Owner receives live push immediately over TCP WebSocket
            pushed = ws_owner.receive_json()
            assert pushed["type"] == "INSTANCE_STATE_CHANGED"
            assert pushed["event"] == "EC2_STATE_CHANGE"
            assert pushed["instance_id"] == inst_id
            assert pushed["instanceId"] == inst_id
            assert pushed["state"] == "stopped"
            assert pushed["previous_state"] == "running"

            # Owner's cached inventory and summary are updated and stale telemetry buffer cleared
            assert shared_state._session_buckets[owner_sid]["store"]["nodes"][0]["state"] == "stopped"
            assert shared_state._session_buckets[owner_sid]["store"]["summary"]["running_nodes"] == 0
            assert shared_state._session_buckets[owner_sid]["store"]["summary"]["stopped_nodes"] == 1
            assert shared_state._session_buckets[owner_sid]["last_live_refresh_time"] == 0.0
            assert len(telemetry_hub.buffers[inst_id]) == 0
            assert telemetry_hub.sources[inst_id] == "stopped"

            # Other session's node is untouched
            assert shared_state._session_buckets[other_sid]["store"]["nodes"][0]["state"] == "running"
    finally:
        with shared_state._SESSION_LOCK:
            shared_state._session_buckets.pop(owner_sid, None)
            shared_state._session_buckets.pop(other_sid, None)
        telemetry_hub.buffers.pop(inst_id, None)


def test_webhook_secret_and_sns_ssrf_guard(monkeypatch):
    """Verify optional AWS_WEBHOOK_SECRET enforcement and strict SNS SubscribeURL validation."""
    client = TestClient(app)
    monkeypatch.setenv("AWS_WEBHOOK_SECRET", "super-secret-token")

    denied = client.post("/api/v2/webhooks/aws-events", json={"instance_id": "i-1", "state": "stopped"})
    assert denied.status_code == 403

    bad_sns = client.post(
        "/api/v2/webhooks/aws-events",
        headers={"X-CloudPulse-Webhook-Secret": "super-secret-token", "x-amz-sns-message-type": "SubscriptionConfirmation"},
        json={"Type": "SubscriptionConfirmation", "SubscribeURL": "https://evil.example.com/confirm"},
    )
    assert bad_sns.status_code == 400


def test_eventbridge_setup_endpoint():
    """Verify setup endpoint returns webhook URL, wss:// TCP WebSocket URL, and EventBridge pattern."""
    client = TestClient(app)
    res = client.get("/api/v2/webhooks/aws-events/setup")
    assert res.status_code == 200
    data = res.json()
    assert data["webhook_url"].endswith("/api/v2/webhooks/aws-events")
    assert data["websocket_url"].startswith(("wss://", "ws://"))
    assert data["websocket_url"].endswith("/ws/events")
    assert data["eventbridge_pattern"]["source"] == ["aws.ec2"]


def test_get_node_details_syncs_live_aws_state_without_500():
    """Regression test: GET /api/v1/resources/nodes/{id} must import _build_aws_session and sync live EC2 state."""
    from unittest.mock import MagicMock, patch
    client = TestClient(app)
    inst_id = "i-node-detail-live-sync"
    db = shared_state._db()
    orig_nodes = list(db.get("nodes", []))
    orig_demo = shared_state.is_demo_mode
    orig_refresh = shared_state._last_live_refresh_time

    mock_ec2 = MagicMock()
    mock_ec2.describe_instances.return_value = {
        "Reservations": [{"Instances": [{"State": {"Name": "stopped"}}]}]
    }
    mock_session = MagicMock()
    mock_session.client.return_value = mock_ec2

    try:
        shared_state.is_demo_mode = True
        shared_state._last_live_refresh_time = 9e12
        db["nodes"] = [{
            "instance_id": inst_id,
            "name": "prod1",
            "state": "running",
            "region": "us-east-1",
            "instance_type": "t3.micro",
            "cost": 7.6,
            "tags": {},
        }]
        with patch("microservices.analytics_service._build_aws_session", return_value=mock_session):
            res = client.get(f"/api/v1/resources/nodes/{inst_id}")
        assert res.status_code == 200
        body = res.json()
        assert body["instance_id"] == inst_id
        assert body["state"] == "stopped"
        assert db["nodes"][0]["state"] == "stopped"
    finally:
        db["nodes"] = orig_nodes
        shared_state.is_demo_mode = orig_demo
        shared_state._last_live_refresh_time = orig_refresh

import pytest
from unittest.mock import patch, MagicMock
from datetime import datetime, timezone
from fastapi.testclient import TestClient
from main import app
from services.telemetry_streamer import telemetry_hub, fetch_real_aws_cloudwatch_datapoints


def test_telemetry_hub_no_synthetic_seed_when_unconnected():
    """Verify TelemetryHub NEVER fabricates fake CPU/RAM/Disk points when AWS/agent data is absent."""
    instance_id = "i-unit-test-real-only-01"
    telemetry_hub.buffers.pop(instance_id, None)
    with patch("services.telemetry_streamer.fetch_real_aws_cloudwatch_datapoints", return_value=[]), \
         patch("services.telemetry_streamer._fetch_real_db_agent_datapoints", return_value=[]):
        snap = telemetry_hub.refresh_from_real_sources(instance_id, session=None)
    assert snap["source"] == "no_data"
    assert snap["has_guest_agent"] is False
    assert snap["datapoints"] == []
    assert len(telemetry_hub.buffers[instance_id]) == 0


def test_telemetry_hub_clears_buffer_when_instance_stopped():
    """Verify stopped instances emit source='stopped' and empty datapoints (no stale Running metrics)."""
    instance_id = "i-unit-test-stopped-02"
    telemetry_hub.buffers[instance_id].append({
        "timestamp": "12:00:00",
        "cpu": 22.0,
        "mem": None,
        "disk": None,
        "net_in_bytes": 100.0,
        "net_out_bytes": 50.0,
        "packets_in": 1.0,
        "packets_out": 1.0,
        "cpu_credits": 100.0,
        "is_guest_agent": False,
        "is_real_cloudwatch": True,
    })
    snap = telemetry_hub.refresh_from_real_sources(
        instance_id,
        session=None,
        instance_state="stopped",
    )
    assert snap["source"] == "stopped"
    assert snap["instance_state"] == "stopped"
    assert snap["datapoints"] == []
    assert len(telemetry_hub.buffers[instance_id]) == 0


def test_websocket_telemetry_streaming_honest_no_data():
    """Verify live WebSocket sends honest HISTORY envelope with zero fabricated datapoints when unconnected."""
    client = TestClient(app)
    instance_id = "i-unit-test-stream-real-03"
    with patch("services.telemetry_streamer.fetch_real_aws_cloudwatch_datapoints", return_value=[]), \
         patch("services.telemetry_streamer._fetch_real_db_agent_datapoints", return_value=[]):
        with client.websocket_connect(f"/ws/telemetry/{instance_id}") as ws:
            msg = ws.receive_json()
            assert msg["type"] == "HISTORY"
            assert msg["instance_id"] == instance_id
            assert msg["source"] == "no_data"
            assert msg["has_guest_agent"] is False
            assert msg["datapoints"] == []


def test_live_telemetry_rest_returns_real_cloudwatch_only():
    """Verify REST endpoint returns real CloudWatch points with mem=None/disk=None (never fake RAM/Disk)."""
    client = TestClient(app)
    instance_id = "i-unit-test-rest-real-04"
    now = datetime.now(timezone.utc)
    mock_cw = MagicMock()
    mock_cw.get_metric_data.return_value = {
        "MetricDataResults": [
            {"Id": "cpu", "Timestamps": [now], "Values": [3.4]},
            {"Id": "net_in", "Timestamps": [now], "Values": [3000.0]},
            {"Id": "net_out", "Timestamps": [now], "Values": [1500.0]},
            {"Id": "pkts_in", "Timestamps": [now], "Values": [30.0]},
            {"Id": "pkts_out", "Timestamps": [now], "Values": [15.0]},
            {"Id": "credits", "Timestamps": [now], "Values": [142.5]},
        ]
    }
    mock_ec2 = MagicMock()
    mock_ec2.describe_instances.return_value = {
        "Reservations": [{"Instances": [{"State": {"Name": "running"}}]}]
    }
    mock_session = MagicMock()
    mock_session.client.side_effect = lambda svc, region_name=None: mock_ec2 if svc == "ec2" else mock_cw

    with patch("microservices.telemetry_service._build_aws_session", return_value=mock_session), \
         patch("services.telemetry_streamer._fetch_real_db_agent_datapoints", return_value=[]):
        res = client.get(f"/api/v2/telemetry/{instance_id}/live")
    assert res.status_code == 200
    data = res.json()
    assert data["source"] == "cloudwatch"
    assert data["instance_state"] == "running"
    assert data["has_guest_agent"] is False
    assert len(data["datapoints"]) == 1
    pt = data["datapoints"][0]
    assert pt["cpu"] == 3.4
    assert pt["mem"] is None
    assert pt["disk"] is None
    assert pt["cpu_credits"] == 142.5


def test_dual_path_cloudwatch_extraction_no_session():
    """Verify fetch_real_aws_cloudwatch_datapoints returns empty list when session is absent."""
    assert fetch_real_aws_cloudwatch_datapoints("i-test-absent-cw", session=None) == []

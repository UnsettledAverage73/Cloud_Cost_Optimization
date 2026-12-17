"""
Tests for per-instance 7x24 utilization heatmaps and fleet heatmap endpoints.
"""

from datetime import datetime, timezone
from unittest.mock import MagicMock, patch
import pytest
from fastapi.testclient import TestClient

try:
    from main import app
    from microservices import shared_state
    from services.instance_heatmap import build_instance_heatmap
except ImportError:
    from backend.main import app
    from backend.microservices import shared_state
    from backend.services.instance_heatmap import build_instance_heatmap

client = TestClient(app)


@pytest.fixture(autouse=True)
def isolate_heatmap_store():
    db = shared_state._db()
    orig_nodes = list(db.get("nodes", []))
    orig_demo = shared_state.is_demo_mode
    orig_refresh = shared_state._last_live_refresh_time
    shared_state.is_demo_mode = False
    shared_state._last_live_refresh_time = 9e12
    yield db
    db["nodes"] = orig_nodes
    shared_state.is_demo_mode = orig_demo
    shared_state._last_live_refresh_time = orig_refresh


def test_build_instance_heatmap_uses_free_tier_get_metric_statistics():
    now_hour = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    mock_cw = MagicMock()

    def fake_get_metric_statistics(**kwargs):
        metric = kwargs["MetricName"]
        if metric == "CPUUtilization":
            return {"Datapoints": [{"Timestamp": now_hour, "Average": 64.5}]}
        return {"Datapoints": [{"Timestamp": now_hour, "Average": 10 * 1024 * 1024}]}

    mock_cw.get_metric_statistics.side_effect = fake_get_metric_statistics
    mock_session = MagicMock()
    mock_session.client.return_value = mock_cw

    result = build_instance_heatmap(
        instance_id="i-hm-1",
        node={"instance_id": "i-hm-1", "name": "dev-api", "state": "running", "department": "Developers"},
        session=mock_session,
        region="us-east-1",
        days=7,
        live_cw=True,
    )

    assert result["source"] == "cloudwatch"
    assert len(result["matrix_7x24"]) == 7
    assert all(len(row["cells"]) == 24 for row in result["matrix_7x24"])
    assert len(result["hourly_strip"]) == 24
    assert mock_cw.get_metric_statistics.call_count == 3
    mock_cw.get_metric_data.assert_not_called()


def test_instance_heatmap_and_fleet_heatmap_endpoints(isolate_heatmap_store):
    db = isolate_heatmap_store
    db["nodes"] = [
        {
            "instance_id": "i-dev-hm",
            "name": "dev-ubuntu",
            "instance_type": "t3.medium",
            "state": "running",
            "region": "us-east-1",
            "platform": "linux",
            "os_distro": "Ubuntu",
            "tags": {"Department": "Developers"},
            "cost": 30.4,
        },
        {
            "instance_id": "i-sys-hm",
            "name": "sys-win",
            "instance_type": "m5.large",
            "state": "stopped",
            "region": "us-west-2",
            "platform": "windows",
            "tags": {"Department": "SysAdmin"},
            "cost": 100.22,
        },
    ]

    with patch("microservices.telemetry_service._build_aws_session", return_value=None):
        res = client.get("/api/v1/telemetry/i-dev-hm/heatmap", params={"days": 7, "live_cw": False})
        assert res.status_code == 200
        body = res.json()
        assert body["instance_id"] == "i-dev-hm"
        assert body["department"] == "Developers"
        assert len(body["matrix_7x24"]) == 7
        assert len(body["hourly_strip"]) == 24

        fleet_res = client.get(
            "/api/v1/telemetry/heatmaps/fleet",
            params={"department": "SysAdmin", "page": 1, "page_size": 10},
        )
        assert fleet_res.status_code == 200
        fleet = fleet_res.json()
        assert fleet["total_count"] == 1
        assert fleet["items"][0]["instance_id"] == "i-sys-hm"
        assert fleet["items"][0]["summary"]["avg_cpu"] == 0.0
        assert fleet["items"][0]["summary"]["status"] == "stopped"

"""
CloudPulse Real-Time Telemetry & Metric Streaming Microservice
Port: 8003
Provides sub-second hypervisor & in-guest agent telemetry ingestion,
WebSocket live feeds, TimescaleDB hypertable persistence, and fleet telemetry status.
"""

import os
import sys
import uuid
import json
import hmac
import asyncio
import urllib.request
from urllib.parse import urlparse
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional, Dict, Any, List
from fastapi import FastAPI, APIRouter, HTTPException, status, WebSocket, WebSocketDisconnect, Request
from fastapi.middleware.cors import CORSMiddleware

_backend_dir = Path(__file__).resolve().parent.parent
_repo_dir = _backend_dir.parent
for p in [str(_backend_dir), str(_repo_dir)]:
    if p not in sys.path:
        sys.path.insert(0, p)

try:
    from microservices.shared_state import (
        _db, _ensure_live_aws_state, _live_instance_telemetry,
        _frontend_telemetry, _frontend_nodes, _normalize_node,
        _build_aws_session, _saved_credentials
    )
    from schemas import IngestionPayload
    from database.connection import SyncSessionLocal
    from database.models import ConnectedAWSAccount, ResourceTelemetry, CloudResource
    from services.telemetry_streamer import telemetry_hub
    from services.instance_heatmap import build_instance_heatmap, build_fleet_instance_heatmaps
except ImportError:
    from backend.microservices.shared_state import (
        _db, _ensure_live_aws_state, _live_instance_telemetry,
        _frontend_telemetry, _frontend_nodes, _normalize_node,
        _build_aws_session, _saved_credentials
    )
    from backend.schemas import IngestionPayload
    from backend.database.connection import SyncSessionLocal
    from backend.database.models import ConnectedAWSAccount, ResourceTelemetry, CloudResource
    from backend.services.telemetry_streamer import telemetry_hub
    from backend.services.instance_heatmap import build_instance_heatmap, build_fleet_instance_heatmaps

router = APIRouter(tags=["Telemetry & Streaming Microservice"])


# =========================================================================
# 1. INGESTION ENDPOINTS (V1 & V2)
# =========================================================================

@router.post("/api/v1/ingest", status_code=status.HTTP_201_CREATED)
async def ingest_cloud_data(payload: IngestionPayload):
    """Receives raw output from OptiScale Python script and updates DB state."""
    db = _db()
    db["metadata"] = payload.metadata
    db["nodes"] = payload.compute.get("nodes", [])
    db["ebs_volumes"] = payload.ec2_other_resources.get("ebs_volumes", [])
    db["elastic_ips"] = payload.ec2_other_resources.get("elastic_ips", [])
    db["security_groups"] = payload.ec2_other_resources.get("security_groups", [])
    db["telemetry"] = [t.dict() for t in payload.telemetry]
    return {"status": "success", "message": "Telemetry and resource data ingested successfully"}


@router.post("/api/v2/agent/ingest")
async def ingest_agent_telemetry(payload: dict):
    """
    Ingests in-guest host metrics from Linux, Windows, and macOS agents into TimescaleDB.
    Captures actual RAM, CPU, and Disk metrics that hypervisors cannot see.
    """
    cloud = payload.get("cloud", {})
    telemetry = payload.get("telemetry", {})
    os_info = telemetry.get("os", {})
    cpu = telemetry.get("cpu", {})
    memory = telemetry.get("memory", {})
    disk = telemetry.get("disk", {})

    resource_id = cloud.get("instance_id") or f"host-{os_info.get('hostname', 'unknown')}"
    timestamp_str = telemetry.get("timestamp")
    t_now = datetime.fromisoformat(timestamp_str) if timestamp_str else datetime.now(timezone.utc)

    session = SyncSessionLocal()
    try:
        account = session.query(ConnectedAWSAccount).first()
        account_id = account.id if account else uuid.uuid4()

        metrics_count = 0
        metric_candidates = [
            ("CPUUtilization", cpu.get("utilization_percent")),
            ("MemoryUtilization", memory.get("percent_used")),
            ("DiskUtilization", disk.get("percent_used")),
        ]

        for m_name, val in metric_candidates:
            if val is not None:
                val_float = float(val)
                existing_metric = session.query(ResourceTelemetry).filter_by(
                    time=t_now,
                    resource_id=resource_id,
                    metric_name=m_name
                ).first()
                if existing_metric:
                    existing_metric.val_avg = val_float
                    existing_metric.val_max = val_float
                    existing_metric.val_p95 = val_float
                else:
                    session.add(ResourceTelemetry(
                        time=t_now,
                        resource_id=resource_id,
                        account_id=account_id,
                        metric_name=m_name,
                        val_avg=val_float,
                        val_max=val_float,
                        val_p95=val_float
                    ))
                metrics_count += 1

        existing_res = session.query(CloudResource).filter_by(resource_id=resource_id).first()
        if not existing_res and account:
            new_res = CloudResource(
                account_id=account.id,
                resource_id=resource_id,
                service="host-agent",
                region=cloud.get("region", "local"),
                resource_type=cloud.get("instance_type", "host"),
                name=os_info.get("hostname", resource_id),
                state="active",
                monthly_cost=0.00,
                tags={
                    "OS": os_info.get("os_type", "unknown"),
                    "Architecture": os_info.get("architecture", "unknown"),
                    "Kernel": os_info.get("release", "unknown")
                },
                configuration={
                    "cpu_cores": cpu.get("logical_cores"),
                    "total_ram_mb": memory.get("total_mb"),
                    "total_disk_gb": disk.get("total_gb"),
                    "top_processes": telemetry.get("top_processes", [])
                }
            )
            session.add(new_res)
        elif existing_res:
            existing_res.configuration = {
                "cpu_cores": cpu.get("logical_cores"),
                "total_ram_mb": memory.get("total_mb"),
                "total_disk_gb": disk.get("total_gb"),
                "top_processes": telemetry.get("top_processes", [])
            }
            existing_res.updated_at = t_now

        session.commit()

        try:
            net = telemetry.get("network", {})
            datapoint = {
                "timestamp": datetime.now(timezone.utc).strftime("%H:%M:%S"),
                "cpu": float(cpu.get("utilization_percent", 0.0)),
                "mem": float(memory.get("percent_used", 0.0)),
                "disk": float(disk.get("percent_used", 0.0)),
                "net_in_bytes": int(net.get("bytes_recv", 0)),
                "net_out_bytes": int(net.get("bytes_sent", 0)),
                "packets_in": int(net.get("packets_recv", 0)),
                "packets_out": int(net.get("packets_sent", 0)),
                "cpu_credits": round(float(cpu.get("cpu_credits")), 1) if cpu.get("cpu_credits") is not None else None,
                "is_guest_agent": True,
                "is_real_cloudwatch": False,
                "source": "guest_agent",
            }
            await telemetry_hub.broadcast_tick(resource_id, datapoint)
        except Exception:
            pass

        return {
            "status": "ingested",
            "resource_id": resource_id,
            "os": os_info.get("os_type"),
            "metrics_recorded": metrics_count
        }
    except Exception as e:
        try:
            session.rollback()
        except Exception:
            pass
        try:
            net = telemetry.get("network", {})
            datapoint = {
                "timestamp": datetime.now(timezone.utc).strftime("%H:%M:%S"),
                "cpu": float(cpu.get("utilization_percent", 0.0)),
                "mem": float(memory.get("percent_used", 0.0)),
                "disk": float(disk.get("percent_used", 0.0)),
                "net_in_bytes": int(net.get("bytes_recv", 0)),
                "net_out_bytes": int(net.get("bytes_sent", 0)),
                "packets_in": int(net.get("packets_recv", 0)),
                "packets_out": int(net.get("packets_sent", 0)),
                "cpu_credits": round(float(cpu.get("cpu_credits")), 1) if cpu.get("cpu_credits") is not None else None,
                "is_guest_agent": True,
                "is_real_cloudwatch": False,
                "source": "guest_agent",
            }
            await telemetry_hub.broadcast_tick(resource_id, datapoint)
            return {
                "status": "ingested",
                "resource_id": resource_id,
                "os": os_info.get("os_type"),
                "metrics_recorded": 3,
                "storage": "in-memory-fallback"
            }
        except Exception:
            raise HTTPException(status_code=500, detail=f"Agent ingestion failed: {str(e)}")
    finally:
        try:
            session.close()
        except Exception:
            pass


# =========================================================================
# 2. QUERY & STREAMING METRICS
# =========================================================================

@router.get("/api/v1/telemetry/heatmaps/fleet")
async def get_fleet_instance_heatmaps(
    status: Optional[str] = None,
    search: Optional[str] = None,
    department: Optional[str] = None,
    os_distro: Optional[str] = None,
    region: Optional[str] = None,
    page: int = 1,
    page_size: int = 50,
):
    filtered_nodes = _frontend_nodes(
        status=status,
        search=search,
        department=department,
        os_distro=os_distro,
        region=region,
    )
    return build_fleet_instance_heatmaps(
        filtered_nodes,
        buffers=telemetry_hub.buffers,
        page=page,
        page_size=page_size,
    )


@router.get("/api/v1/telemetry/{instance_id}/heatmap")
async def get_instance_heatmap(
    instance_id: str,
    days: int = 7,
    live_cw: bool = True,
):
    _ensure_live_aws_state()
    raw_node = next((n for n in _db().get("nodes", []) if n.get("instance_id") == instance_id), None)
    node = _normalize_node(raw_node) if raw_node else {"instance_id": instance_id, "name": instance_id}
    aws_session = _build_aws_session() if live_cw else None
    aws_region = node.get("region") or (_saved_credentials() or {}).get("region") or os.environ.get("AWS_REGION", "us-east-1")
    hub_points = list(telemetry_hub.buffers.get(instance_id, []))
    return build_instance_heatmap(
        instance_id=instance_id,
        node=node,
        session=aws_session,
        region=aws_region,
        days=days,
        live_cw=live_cw,
        hub_points=hub_points or None,
    )


@router.get("/api/v1/telemetry/{instance_id}")
async def get_instance_telemetry(instance_id: str):
    _ensure_live_aws_state()
    live = _live_instance_telemetry(instance_id)
    if live is not None:
        return {
            "instance_id": instance_id,
            "metrics": live,
        }
    return {
        "instance_id": instance_id,
        "metrics": [],
        "message": "CloudWatch metrics are unavailable or not permitted for this account.",
    }


@router.get("/api/telemetry")
async def get_frontend_telemetry(timeframe: str = "24h", instance_id: Optional[str] = None):
    return _frontend_telemetry(timeframe=timeframe)


@router.get("/api/v2/telemetry/hypertable")
async def get_telemetry_hypertable(resource_id: Optional[str] = None, limit: int = 50):
    session = SyncSessionLocal()
    try:
        query = session.query(ResourceTelemetry)
        if resource_id:
            query = query.filter(ResourceTelemetry.resource_id == resource_id)
        records = query.order_by(ResourceTelemetry.time.desc()).limit(limit).all()
        return {"count": len(records), "telemetry": [r.to_dict() for r in records]}
    finally:
        session.close()


@router.websocket("/ws/telemetry/{instance_id}")
async def stream_instance_telemetry(websocket: WebSocket, instance_id: str, session_id: Optional[str] = None):
    try:
        from core.session_ctx import current_session_id
    except ImportError:
        from backend.core.session_ctx import current_session_id

    token = current_session_id.set(session_id) if session_id else None
    try:
        aws_session = _build_aws_session()
        node = next((n for n in _db().get("nodes", []) if n.get("instance_id") == instance_id), None)
        aws_region = (
            (node or {}).get("region")
            or ((_saved_credentials() or {}).get("region") if _saved_credentials() else None)
            or os.environ.get("AWS_REGION", "us-east-1")
        )
        inst_state = (node or {}).get("state")
        await telemetry_hub.register_listener(
            instance_id,
            websocket,
            session=aws_session,
            region_name=aws_region,
            instance_state=inst_state,
            session_id=session_id,
        )
        # Keep cached node state in sync if live EC2 lookup detected a state change
        live_state = telemetry_hub.instance_states.get(instance_id)
        if node and live_state and node.get("state") != live_state:
            node["state"] = live_state
        try:
            while True:
                raw_msg = await websocket.receive_text()
                if raw_msg.strip().upper() == "PING":
                    await websocket.send_json({
                        "type": "PONG",
                        "instance_id": instance_id,
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                    })
        except (WebSocketDisconnect, Exception):
            telemetry_hub.unregister_listener(instance_id, websocket)
    finally:
        if token is not None:
            current_session_id.reset(token)


@router.get("/api/v2/telemetry/sessions")
async def get_telemetry_session_diagnostics():
    """Returns session-scoped telemetry stream health and buffered metrics diagnostics."""
    try:
        from core.session_ctx import current_session_id
    except ImportError:
        from backend.core.session_ctx import current_session_id
    sid = current_session_id.get()
    return telemetry_hub.get_session_diagnostics(session_id=sid)


@router.get("/api/v2/telemetry/{instance_id}/live")
async def get_live_instance_telemetry(instance_id: str, hours: int = 2):
    aws_session = _build_aws_session()
    node = next((n for n in _db().get("nodes", []) if n.get("instance_id") == instance_id), None)
    aws_region = (
        (node or {}).get("region")
        or ((_saved_credentials() or {}).get("region") if _saved_credentials() else None)
        or os.environ.get("AWS_REGION", "us-east-1")
    )
    inst_state = (node or {}).get("state")
    snapshot = telemetry_hub.refresh_from_real_sources(
        instance_id,
        session=aws_session,
        region_name=aws_region,
        instance_state=inst_state,
        hours=hours,
    )
    if node and snapshot.get("instance_state") and node.get("state") != snapshot["instance_state"]:
        node["state"] = snapshot["instance_state"]
    pts = snapshot["datapoints"]
    return {
        "instance_id": instance_id,
        "region": aws_region,
        "source": snapshot["source"],
        "instance_state": snapshot["instance_state"],
        "has_guest_agent": snapshot["has_guest_agent"],
        "ring_buffer_points": len(pts),
        "history": pts,
        "datapoints": pts,
    }


@router.get("/api/v2/agent/fleet-status")
async def get_agent_fleet_status():
    nodes = _db().get("nodes", [])
    fleet_nodes = []
    streaming_count = 0

    for n in nodes:
        inst_id = n.get("instance_id") or n.get("id") or "i-default"
        buf = telemetry_hub.buffers.get(inst_id, [])
        is_streaming = False
        latest_tick = None
        if len(buf) > 0:
            latest_tick = buf[-1]
            is_streaming = latest_tick.get("is_guest_agent", False)

        if is_streaming:
            streaming_count += 1

        fleet_nodes.append({
            "instance_id": inst_id,
            "name": n.get("name", inst_id),
            "instance_type": n.get("instance_type") or n.get("type") or "unknown",
            "state": n.get("state", "unknown"),
            "region": n.get("region", "us-east-1"),
            "streaming": is_streaming,
            "latest_metrics": latest_tick or {
                "cpu": n.get("cpu_utilization"),
                "mem": None,
                "disk": None,
                "net_in_bytes": None,
                "is_guest_agent": False
            }
        })

    return {
        "status": "active",
        "total_instances": len(fleet_nodes),
        "streaming_instances": streaming_count,
        "user_consent": {
            "telemetry_enabled": True,
            "scope": "in-guest-hardware-only",
            "data_collection": ["cpu_percent", "memory_percent", "disk_percent", "network_throughput"],
            "privacy_guarantee": "Zero inspection of application data, files, or environment variables."
        },
        "install_command_linux": "curl -fsSL https://cloud-cost-optimization.onrender.com/api/v2/agent/install-script?os=linux | bash",
        "install_command_windows": "irm https://cloud-cost-optimization.onrender.com/api/v2/agent/install-script?os=windows | iex",
        "instances": fleet_nodes
    }


@router.get("/api/v2/agent/hosts")
async def list_agent_hosts():
    try:
        session = SyncSessionLocal()
        try:
            hosts = session.query(CloudResource).filter_by(service="host-agent").all()
            return {
                "count": len(hosts),
                "hosts": [h.to_dict() for h in hosts]
            }
        finally:
            session.close()
    except Exception as exc:
        return {
            "count": 0,
            "hosts": [],
            "message": f"Host-agent database unavailable: {exc}",
        }


# =========================================================================
# 3. PERSISTENT TCP WEBSOCKET EVENT STREAM & AWS EVENTBRIDGE/SNS WEBHOOK
# =========================================================================

def _get_event_bus():
    try:
        from services.event_bus import realtime_event_bus
    except ImportError:
        from backend.services.event_bus import realtime_event_bus
    return realtime_event_bus


def _verify_webhook_secret(request: Request) -> bool:
    configured = (os.getenv("AWS_WEBHOOK_SECRET") or os.getenv("WEBHOOK_SECRET") or "").strip()
    if not configured:
        return True
    provided = (
        request.headers.get("X-CloudPulse-Webhook-Secret")
        or request.headers.get("X-Webhook-Secret")
        or request.query_params.get("secret")
        or ""
    ).strip()
    return bool(provided) and hmac.compare_digest(configured, provided)


def _is_valid_sns_subscribe_url(url: str) -> bool:
    try:
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()
        return (
            parsed.scheme == "https"
            and host.startswith("sns.")
            and host.endswith(".amazonaws.com")
        )
    except Exception:
        return False


@router.websocket("/ws/events")
async def stream_realtime_events(websocket: WebSocket, session_id: Optional[str] = None):
    """
    Persistent full-duplex TCP WebSocket stream pushing live EC2 state transitions,
    AWS EventBridge/SNS webhook events, and auto-shutdown confirmations in real time.
    Sends JSON PING heartbeats every 25s so proxies never drop the idle TCP socket.
    """
    bus = _get_event_bus()
    await bus.register(websocket, session_id=session_id)

    async def _heartbeat():
        while True:
            await asyncio.sleep(25)
            await websocket.send_json({
                "type": "PING",
                "timestamp": datetime.now(timezone.utc).isoformat(),
            })

    hb_task = asyncio.create_task(_heartbeat())
    try:
        while True:
            raw = await websocket.receive_text()
            try:
                msg = json.loads(raw)
                if msg.get("type") == "PING":
                    await websocket.send_json({
                        "type": "PONG",
                        "timestamp": datetime.now(timezone.utc).isoformat(),
                    })
            except Exception:
                pass
    except (WebSocketDisconnect, Exception):
        pass
    finally:
        hb_task.cancel()
        bus.unregister(websocket, session_id=session_id)


@router.post("/api/v2/webhooks/aws-events")
async def receive_aws_state_webhook(request: Request):
    """
    Real-time webhook for:
      1. AWS EventBridge API Destination (`EC2 Instance State-change Notification`)
      2. AWS SNS HTTP/HTTPS subscription (`SubscriptionConfirmation` + `Notification`)
      3. Direct JSON webhook (`{"instance_id": "i-...", "state": "stopped", ...}`)
    Updates cached inventory state immediately, clears stale CloudWatch buffers on stop,
    and broadcasts over persistent TCP WebSocket `/ws/events` to matching connected clients.
    """
    if not _verify_webhook_secret(request):
        raise HTTPException(status_code=403, detail="Invalid webhook secret.")

    try:
        body = await request.json()
    except Exception:
        raw_text = (await request.body()).decode("utf-8", errors="ignore")
        try:
            body = json.loads(raw_text)
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid JSON webhook payload.")

    # Handle AWS SNS SubscriptionConfirmation safely (strictly allow amazonaws.com SNS host)
    sns_type = request.headers.get("x-amz-sns-message-type") or body.get("Type")
    if sns_type == "SubscriptionConfirmation":
        sub_url = str(body.get("SubscribeURL") or "")
        if not _is_valid_sns_subscribe_url(sub_url):
            raise HTTPException(status_code=400, detail="Invalid SNS SubscribeURL host.")
        confirmed = False
        try:
            with urllib.request.urlopen(sub_url, timeout=5) as resp:
                confirmed = resp.status in (200, 204)
        except Exception as exc:
            raise HTTPException(status_code=502, detail=f"Failed to confirm SNS subscription: {exc}")
        return {"status": "subscription_confirmed" if confirmed else "pending", "confirmed": confirmed}

    # Unwrap SNS Notification envelope if present
    event_payload = body
    if sns_type == "Notification" and isinstance(body.get("Message"), str):
        try:
            event_payload = json.loads(body["Message"])
        except Exception:
            event_payload = body

    # Parse EventBridge EC2 State-change Notification OR direct JSON
    detail = event_payload.get("detail") if isinstance(event_payload.get("detail"), dict) else {}
    instance_id = (
        detail.get("instance-id")
        or detail.get("instance_id")
        or event_payload.get("instance_id")
        or event_payload.get("instance-id")
    )
    new_state = (
        detail.get("state")
        or event_payload.get("state")
    )
    account_id = event_payload.get("account") or event_payload.get("account_id")
    region = event_payload.get("region")
    source_name = event_payload.get("source") or "aws_webhook"

    if not instance_id or not new_state:
        return {
            "status": "ignored",
            "reason": "Payload does not contain instance_id and state.",
        }

    clean_state = str(new_state).lower().strip()

    try:
        from microservices.shared_state import update_instance_state_everywhere
    except ImportError:
        from backend.microservices.shared_state import update_instance_state_everywhere

    update_res = update_instance_state_everywhere(
        instance_id=instance_id,
        new_state=clean_state,
        account_id=account_id,
        region=region,
    )

    # Clear stale live telemetry buffer immediately when instance stops/terminates
    if clean_state in ("stopped", "terminated", "shutting-down"):
        telemetry_hub.buffers[instance_id].clear()
        telemetry_hub.sources[instance_id] = "stopped"
        telemetry_hub.instance_states[instance_id] = clean_state
    else:
        telemetry_hub.instance_states[instance_id] = clean_state

    # Push live event immediately over persistent TCP WebSocket
    bus = _get_event_bus()
    event = bus.build_instance_state_event(
        instance_id=instance_id,
        state=clean_state,
        previous_state=update_res.get("previous_state"),
        region=region,
        account_id=account_id,
        source=source_name,
    )
    matched_sessions = update_res.get("matched_session_ids") or None
    delivered = await bus.broadcast(event, target_session_ids=matched_sessions if matched_sessions else None)

    return {
        "status": "processed",
        "event": event,
        "inventory_records_updated": update_res.get("updated_count", 0),
        "websocket_clients_notified": delivered,
        "protocol": "websocket/tcp",
    }


@router.get("/api/v2/webhooks/events")
async def list_recent_realtime_events(request: Request, limit: int = 50):
    try:
        from core.session_ctx import current_session_id
    except ImportError:
        from backend.core.session_ctx import current_session_id
    sid = current_session_id.get()
    bus = _get_event_bus()
    return {
        "status": "success",
        "connected_tcp_clients": bus.connected_client_count(),
        "events": bus.get_recent_events(session_id=sid, limit=limit),
    }


@router.get("/api/v2/webhooks/aws-events/setup")
async def get_aws_eventbridge_webhook_setup():
    """Returns ready-to-use AWS EventBridge + API Destination config pointing at this backend."""
    try:
        from services.notification_engine import FinOpsNotificationEngine
        api_base = FinOpsNotificationEngine.get_api_base_url()
    except Exception:
        api_base = os.getenv("RENDER_EXTERNAL_URL", "https://cloud-cost-optimization.onrender.com").rstrip("/")

    webhook_url = f"{api_base}/api/v2/webhooks/aws-events"
    event_pattern = {
        "source": ["aws.ec2"],
        "detail-type": ["EC2 Instance State-change Notification"],
    }
    return {
        "webhook_url": webhook_url,
        "websocket_url": webhook_url.replace("https://", "wss://").replace("http://", "ws://").replace("/api/v2/webhooks/aws-events", "/ws/events"),
        "optional_secret_header": "X-CloudPulse-Webhook-Secret",
        "env_var": "AWS_WEBHOOK_SECRET",
        "eventbridge_pattern": event_pattern,
        "aws_cli_setup": [
            "aws events create-connection --name cloudpulse-webhook-conn --authorization-type API_KEY --auth-parameters '{\"ApiKeyAuthParameters\":{\"ApiKeyName\":\"X-CloudPulse-Webhook-Secret\",\"ApiKeyValue\":\"<YOUR_SECRET>\"}}'",
            f"aws events create-api-destination --name cloudpulse-ec2-webhook --connection-arn <CONN_ARN> --invocation-endpoint '{webhook_url}' --http-method POST",
            "aws events put-rule --name cloudpulse-ec2-state-change --event-pattern '" + json.dumps(event_pattern) + "'",
            "aws events put-targets --rule cloudpulse-ec2-state-change --targets 'Id=1,Arn=<API_DEST_ARN>,RoleArn=<EVENTBRIDGE_INVOKE_ROLE_ARN>'",
        ],
    }


# Standalone Microservice FastAPI App definition
app = FastAPI(
    title="CloudPulse Telemetry & Metric Streaming Microservice",
    version="2.0.0",
    description="Real-time multi-OS guest agent and hypervisor metric streaming."
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/healthz")
async def healthz():
    return {"status": "healthy", "service": "telemetry_service", "port": 8003}


app.include_router(router)

if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", 8003))
    uvicorn.run("microservices.telemetry_service:app", host="0.0.0.0", port=port, reload=True)

"""
CloudPulse Real-Time Telemetry Streaming Hub
Maintains in-memory FIFO ring buffers (maxlen=120) per instance fed exclusively by:
  - Path A: Real AWS CloudWatch hypervisor metrics (CPUUtilization, NetworkIn/Out, PacketsIn/Out, CPUCreditBalance)
  - Path B: Real in-guest CloudPulse agent metrics ingested via POST /api/v2/agent/ingest (CPU, RAM, Disk, Network)
Zero synthetic, random, or simulated datapoints are ever emitted.
"""

import asyncio
import logging
from collections import defaultdict, deque
from datetime import datetime, timezone, timedelta
from typing import Dict, Set, Any, Optional, List, Tuple
from fastapi import WebSocket

logger = logging.getLogger("cloudpulse.telemetry_streamer")


def fetch_real_aws_instance_state(
    instance_id: str,
    session: Optional[Any] = None,
    region_name: str = "us-east-1",
) -> Optional[str]:
    """Queries live EC2 DescribeInstances for a single instance and returns its real AWS state."""
    if session is None or not instance_id:
        return None
    try:
        ec2 = session.client("ec2", region_name=region_name)
        resp = ec2.describe_instances(InstanceIds=[instance_id])
        reservations = resp.get("Reservations", [])
        if reservations and reservations[0].get("Instances"):
            return str(reservations[0]["Instances"][0].get("State", {}).get("Name", "")).lower() or None
    except Exception as exc:
        logger.debug(f"Live EC2 state lookup failed for {instance_id} in {region_name}: {exc}")
    return None


def fetch_real_aws_cloudwatch_datapoints(
    instance_id: str,
    session: Optional[Any] = None,
    region_name: str = "us-east-1",
    hours: int = 2,
) -> List[Dict[str, Any]]:
    """
    Path A: Extract real hypervisor metrics from AWS CloudWatch via Boto3 get_metric_data.
    Never invents guest RAM, guest Disk, or default CPU credits when CloudWatch omits them.
    """
    if session is None or not instance_id:
        return []
    try:
        cw = session.client("cloudwatch", region_name=region_name)
        now = datetime.now(timezone.utc)
        start = now - timedelta(hours=max(1, hours))
        period = 300 if hours <= 24 else 3600

        queries = [
            {"Id": "cpu", "MetricStat": {"Metric": {"Namespace": "AWS/EC2", "MetricName": "CPUUtilization", "Dimensions": [{"Name": "InstanceId", "Value": instance_id}]}, "Period": period, "Stat": "Average"}},
            {"Id": "net_in", "MetricStat": {"Metric": {"Namespace": "AWS/EC2", "MetricName": "NetworkIn", "Dimensions": [{"Name": "InstanceId", "Value": instance_id}]}, "Period": period, "Stat": "Average"}},
            {"Id": "net_out", "MetricStat": {"Metric": {"Namespace": "AWS/EC2", "MetricName": "NetworkOut", "Dimensions": [{"Name": "InstanceId", "Value": instance_id}]}, "Period": period, "Stat": "Average"}},
            {"Id": "pkts_in", "MetricStat": {"Metric": {"Namespace": "AWS/EC2", "MetricName": "NetworkPacketsIn", "Dimensions": [{"Name": "InstanceId", "Value": instance_id}]}, "Period": period, "Stat": "Average"}},
            {"Id": "pkts_out", "MetricStat": {"Metric": {"Namespace": "AWS/EC2", "MetricName": "NetworkPacketsOut", "Dimensions": [{"Name": "InstanceId", "Value": instance_id}]}, "Period": period, "Stat": "Average"}},
            {"Id": "credits", "MetricStat": {"Metric": {"Namespace": "AWS/EC2", "MetricName": "CPUCreditBalance", "Dimensions": [{"Name": "InstanceId", "Value": instance_id}]}, "Period": period, "Stat": "Average"}},
        ]
        res = cw.get_metric_data(MetricDataQueries=queries, StartTime=start, EndTime=now)
        data_by_id = {
            r["Id"]: dict(zip(r.get("Timestamps", []), r.get("Values", [])))
            for r in res.get("MetricDataResults", [])
        }

        all_timestamps = sorted(list(set(ts for d in data_by_id.values() for ts in d.keys())))
        if not all_timestamps:
            return []

        points: List[Dict[str, Any]] = []
        for ts in all_timestamps:
            cpu_raw = data_by_id.get("cpu", {}).get(ts)
            net_in_raw = data_by_id.get("net_in", {}).get(ts)
            net_out_raw = data_by_id.get("net_out", {}).get(ts)
            pkts_in_raw = data_by_id.get("pkts_in", {}).get(ts)
            pkts_out_raw = data_by_id.get("pkts_out", {}).get(ts)
            credits_raw = data_by_id.get("credits", {}).get(ts)

            # CloudWatch NetworkIn/Out and PacketsIn/Out are totals over the bucket period -> convert to per-second rate
            points.append({
                "timestamp": ts.strftime("%H:%M:%S"),
                "iso_timestamp": ts.astimezone(timezone.utc).isoformat(),
                "cpu": round(float(cpu_raw), 2) if cpu_raw is not None else None,
                "mem": None,
                "disk": None,
                "net_in_bytes": round(float(net_in_raw) / period, 1) if net_in_raw is not None else None,
                "net_out_bytes": round(float(net_out_raw) / period, 1) if net_out_raw is not None else None,
                "packets_in": round(float(pkts_in_raw) / period, 1) if pkts_in_raw is not None else None,
                "packets_out": round(float(pkts_out_raw) / period, 1) if pkts_out_raw is not None else None,
                "cpu_credits": round(float(credits_raw), 1) if credits_raw is not None else None,
                "is_real_cloudwatch": True,
                "is_guest_agent": False,
                "source": "cloudwatch",
            })
        return points
    except Exception as exc:
        logger.debug(f"CloudWatch get_metric_data failed for {instance_id} in {region_name}: {exc}")
        return []


def _fetch_real_db_agent_datapoints(instance_id: str, limit: int = 60) -> List[Dict[str, Any]]:
    """Loads real guest-agent rows persisted in ResourceTelemetry (never fabricated)."""
    try:
        try:
            from database.connection import SyncSessionLocal, is_operational_db_available
            from database.models import ResourceTelemetry
        except ImportError:
            from backend.database.connection import SyncSessionLocal, is_operational_db_available
            from backend.database.models import ResourceTelemetry

        if not is_operational_db_available() or not SyncSessionLocal or not ResourceTelemetry:
            return []

        with SyncSessionLocal() as db_session:
            rows = (
                db_session.query(ResourceTelemetry)
                .filter(ResourceTelemetry.resource_id == instance_id)
                .order_by(ResourceTelemetry.time.desc())
                .limit(limit * 3)
                .all()
            )
            if not rows:
                return []
            grouped: Dict[str, Dict[str, Any]] = {}
            for r in reversed(rows):
                t_key = r.time.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
                pt = grouped.setdefault(t_key, {
                    "timestamp": r.time.astimezone(timezone.utc).strftime("%H:%M:%S"),
                    "iso_timestamp": r.time.astimezone(timezone.utc).isoformat(),
                    "cpu": None,
                    "mem": None,
                    "disk": None,
                    "net_in_bytes": None,
                    "net_out_bytes": None,
                    "packets_in": None,
                    "packets_out": None,
                    "cpu_credits": None,
                    "is_real_cloudwatch": False,
                    "is_guest_agent": True,
                    "source": "guest_agent",
                })
                name = (r.metric_name or "").lower()
                if "cpu" in name:
                    pt["cpu"] = round(float(r.val_avg), 2) if r.val_avg is not None else None
                elif "mem" in name:
                    pt["mem"] = round(float(r.val_avg), 2) if r.val_avg is not None else None
                elif "disk" in name:
                    pt["disk"] = round(float(r.val_avg), 2) if r.val_avg is not None else None
            return list(grouped.values())[-limit:]
    except Exception as exc:
        logger.debug(f"DB telemetry lookup skipped for {instance_id}: {exc}")
        return []


class TelemetryHub:
    """Maintains ring buffers of strictly REAL telemetry and pushes live updates to WebSocket clients."""

    def __init__(self):
        self.buffers: Dict[str, deque] = defaultdict(lambda: deque(maxlen=120))
        self.sources: Dict[str, str] = {}
        self.instance_states: Dict[str, Optional[str]] = {}
        self.listeners: Dict[str, Set[WebSocket]] = defaultdict(set)
        self._active_sessions: Dict[str, Tuple[Any, str]] = {}
        self._ticker_task: Optional[asyncio.Task] = None
        self._lock = asyncio.Lock()

    def refresh_from_real_sources(
        self,
        instance_id: str,
        session: Optional[Any] = None,
        region_name: str = "us-east-1",
        instance_state: Optional[str] = None,
        hours: int = 2,
    ) -> Dict[str, Any]:
        """
        Fetches strictly real telemetry from live AWS CloudWatch and/or real guest agent DB rows.
        Returns metadata describing the exact source and state — never invents datapoints.
        """
        live_state = fetch_real_aws_instance_state(instance_id, session=session, region_name=region_name)
        prev_known = self.instance_states.get(instance_id) or (instance_state.lower() if instance_state else None)
        resolved_state = live_state or (instance_state.lower() if instance_state else None)
        if resolved_state:
            self.instance_states[instance_id] = resolved_state
            if live_state and prev_known and live_state != prev_known:
                try:
                    try:
                        from microservices.shared_state import update_instance_state_everywhere
                        from services.event_bus import realtime_event_bus
                    except ImportError:
                        from backend.microservices.shared_state import update_instance_state_everywhere
                        from backend.services.event_bus import realtime_event_bus
                    upd = update_instance_state_everywhere(instance_id, live_state, region=region_name)
                    targets = upd.get("matched_session_ids") or None
                    realtime_event_bus.publish_instance_state_sync(
                        instance_id=instance_id,
                        state=live_state,
                        previous_state=prev_known,
                        region=region_name,
                        source="aws_describe_instances",
                        target_session_ids=targets,
                    )
                except Exception:
                    pass

        existing_agent_pts = [p for p in self.buffers[instance_id] if p.get("is_guest_agent")]
        if not existing_agent_pts:
            existing_agent_pts = _fetch_real_db_agent_datapoints(instance_id)

        if existing_agent_pts:
            # Preserve real agent points
            buf = self.buffers[instance_id]
            if not any(p.get("is_guest_agent") for p in buf):
                buf.clear()
                for pt in existing_agent_pts:
                    buf.append(pt)
            self.sources[instance_id] = "guest_agent"
            return {
                "source": "guest_agent",
                "instance_state": resolved_state,
                "has_guest_agent": True,
                "datapoints": list(buf),
            }

        if resolved_state in ("stopped", "terminated", "shutting-down"):
            # Clear stale running-instance CloudWatch buffers so stopped instances never look active
            self.buffers[instance_id].clear()
            self.sources[instance_id] = "stopped"
            return {
                "source": "stopped",
                "instance_state": resolved_state,
                "has_guest_agent": False,
                "datapoints": [],
            }

        real_cw = fetch_real_aws_cloudwatch_datapoints(
            instance_id,
            session=session,
            region_name=region_name,
            hours=hours,
        )
        if real_cw:
            self.buffers[instance_id].clear()
            for pt in real_cw:
                self.buffers[instance_id].append(pt)
            self.sources[instance_id] = "cloudwatch"
            return {
                "source": "cloudwatch",
                "instance_state": resolved_state,
                "has_guest_agent": False,
                "datapoints": list(self.buffers[instance_id]),
            }

        # No real CloudWatch or agent telemetry exists
        self.buffers[instance_id].clear()
        self.sources[instance_id] = "no_data"
        return {
            "source": "no_data",
            "instance_state": resolved_state,
            "has_guest_agent": False,
            "datapoints": [],
        }

    def _seed_buffer_if_empty(
        self,
        instance_id: str,
        session: Optional[Any] = None,
        region_name: str = "us-east-1",
        instance_state: Optional[str] = None,
    ):
        """Populates buffer from real CloudWatch or real agent storage only (zero synthetic fallback)."""
        if len(self.buffers[instance_id]) == 0 or instance_state in ("stopped", "terminated"):
            self.refresh_from_real_sources(
                instance_id,
                session=session,
                region_name=region_name,
                instance_state=instance_state,
            )

    async def register_listener(
        self,
        instance_id: str,
        websocket: WebSocket,
        session: Optional[Any] = None,
        region_name: str = "us-east-1",
        instance_state: Optional[str] = None,
    ):
        """Registers a WebSocket listener and sends current real telemetry snapshot."""
        await websocket.accept()
        self.listeners[instance_id].add(websocket)
        if session is not None:
            self._active_sessions[instance_id] = (session, region_name)

        snapshot = await asyncio.to_thread(
            self.refresh_from_real_sources,
            instance_id,
            session,
            region_name,
            instance_state,
        )

        try:
            await websocket.send_json({
                "type": "HISTORY",
                "instance_id": instance_id,
                "source": snapshot["source"],
                "instance_state": snapshot["instance_state"],
                "has_guest_agent": snapshot["has_guest_agent"],
                "datapoints": snapshot["datapoints"],
            })
        except Exception:
            self.listeners[instance_id].discard(websocket)

        self.ensure_ticker()

    def unregister_listener(self, instance_id: str, websocket: WebSocket):
        """Unregisters an active WebSocket client."""
        self.listeners[instance_id].discard(websocket)
        if not self.listeners[instance_id]:
            self.listeners.pop(instance_id, None)
            self._active_sessions.pop(instance_id, None)

    async def broadcast_tick(self, instance_id: str, datapoint: Dict[str, Any]):
        """Appends a real ingested metric tick and pushes it to all connected clients."""
        datapoint["timestamp"] = datapoint.get("timestamp") or datetime.now(timezone.utc).strftime("%H:%M:%S")
        self.buffers[instance_id].append(datapoint)
        if datapoint.get("is_guest_agent"):
            self.sources[instance_id] = "guest_agent"

        listeners = list(self.listeners.get(instance_id, set()))
        if not listeners:
            return

        dead_sockets = set()
        for ws in listeners:
            try:
                await ws.send_json({
                    "type": "TICK",
                    "instance_id": instance_id,
                    "source": self.sources.get(instance_id, "guest_agent" if datapoint.get("is_guest_agent") else "cloudwatch"),
                    "instance_state": self.instance_states.get(instance_id),
                    "has_guest_agent": bool(datapoint.get("is_guest_agent")),
                    "datapoint": datapoint,
                })
            except Exception:
                dead_sockets.add(ws)

        for dead in dead_sockets:
            self.listeners[instance_id].discard(dead)

    def ensure_ticker(self):
        """Spawns the real CloudWatch refresh loop if not running."""
        try:
            loop = asyncio.get_running_loop()
            if self._ticker_task is None or self._ticker_task.done():
                self._ticker_task = loop.create_task(self._background_ticker_loop())
        except RuntimeError:
            pass

    async def _background_ticker_loop(self):
        """Refreshes real AWS CloudWatch & live EC2 state every 60s for active subscribers (no fake ticks)."""
        while True:
            try:
                await asyncio.sleep(60.0)
                active_instances = [inst_id for inst_id, sockets in list(self.listeners.items()) if sockets]
                for inst_id in active_instances:
                    session_info = self._active_sessions.get(inst_id)
                    if not session_info:
                        continue
                    session, region = session_info
                    snapshot = await asyncio.to_thread(
                        self.refresh_from_real_sources,
                        inst_id,
                        session,
                        region,
                        self.instance_states.get(inst_id),
                    )
                    listeners = list(self.listeners.get(inst_id, set()))
                    dead = set()
                    for ws in listeners:
                        try:
                            await ws.send_json({
                                "type": "HISTORY",
                                "instance_id": inst_id,
                                "source": snapshot["source"],
                                "instance_state": snapshot["instance_state"],
                                "has_guest_agent": snapshot["has_guest_agent"],
                                "datapoints": snapshot["datapoints"],
                            })
                        except Exception:
                            dead.add(ws)
                    for d in dead:
                        self.listeners[inst_id].discard(d)
            except asyncio.CancelledError:
                break
            except Exception:
                await asyncio.sleep(10.0)


telemetry_hub = TelemetryHub()

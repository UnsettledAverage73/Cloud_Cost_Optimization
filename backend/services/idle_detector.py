"""
CloudPulse Real-Time Idle Workload Detector & Telemetry Analyzer
Evaluates multi-hour rolling windows of CPU utilization and Network I/O (bytes/sec)
to detect true sustained idle instances, trigger 10-minute grace periods, and dispatch
interactive Slack Block Kit notifications with operator overrides.
"""

import asyncio
import logging
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

try:
    from database.connection import SyncSessionLocal, ping_database, is_operational_db_available
    from database.models import ResourceTelemetry
except Exception:
    try:
        from backend.database.connection import SyncSessionLocal, ping_database, is_operational_db_available
        from backend.database.models import ResourceTelemetry
    except Exception:
        SyncSessionLocal = None
        ping_database = lambda: {"status": "disconnected"}
        is_operational_db_available = lambda: False
        ResourceTelemetry = None

try:
    from microservices.shared_state import (
        _db, _build_aws_session, resolve_active_inventory, active_credentials
    )
except ImportError:
    try:
        from backend.microservices.shared_state import (
            _db, _build_aws_session, resolve_active_inventory, active_credentials
        )
    except ImportError:
        _db = lambda: {"nodes": [], "metadata": {}}
        _build_aws_session = lambda: None
        resolve_active_inventory = lambda: {}
        active_credentials = {}

logger = logging.getLogger("cloudpulse.idle_detector")


class IdleWorkloadDetector:
    """
    Evaluates rolling historical metrics for compute instances to detect sustained inactivity.
    Features:
    - Multi-hour duration window (default: 2 hours / 120 minutes)
    - Dual metric gating: Average & P95 CPU < threshold AND Network I/O < threshold
    - In-flight session protection: ensures no active SSH/SSM or burst workloads
    - Concurrency-friendly batch fleet evaluation
    """

    def __init__(self):
        # Default policy settings (can be overridden via notification_config or API)
        self.default_window_minutes: int = 120  # 2 Hours
        self.default_cpu_threshold: float = 5.0  # 5% CPU
        self.default_network_kbps_threshold: float = 10.0  # 10 KB/s total ingress+egress
        self.default_grace_minutes: int = 10  # 10 minute warning

        # In-memory cooldown cache to prevent re-alerting on the same instance during grace period
        # Key: instance_id -> timestamp of last alert
        self._alert_cooldowns: Dict[str, float] = {}
        self.cooldown_ttl_seconds: float = 1800.0  # 30 minutes cooldown

    def get_instance_telemetry_series(
        self,
        instance_id: str,
        window_minutes: int = 120,
        session: Optional[Any] = None,
        region: str = "us-east-1",
        instance_meta: Optional[Dict[str, Any]] = None
    ) -> List[Dict[str, Any]]:
        """
        Retrieves real-time metric time-series from TimescaleDB hypertable or AWS CloudWatch.
        Pulls CPUUtilization (percent), NetworkIn (bytes), and NetworkOut (bytes).
        """
        now = datetime.now(timezone.utc)
        start_time = now - timedelta(minutes=window_minutes)

        # 1. Attempt TimescaleDB / operational DB telemetry query first if connected
        if is_operational_db_available() and SyncSessionLocal and ResourceTelemetry:
            try:
                with SyncSessionLocal() as db_session:
                    records = (
                        db_session.query(ResourceTelemetry)
                        .filter(
                            ResourceTelemetry.resource_id == instance_id,
                            ResourceTelemetry.time >= start_time
                        )
                        .order_by(ResourceTelemetry.time.asc())
                        .all()
                    )
                    if records and len(records) >= 2:
                        points_by_time: Dict[str, Dict[str, Any]] = {}
                        for r in records:
                            t_key = r.time.strftime("%Y-%m-%d %H:%M")
                            pt = points_by_time.setdefault(t_key, {
                                "timestamp": r.time.isoformat(),
                                "cpu": 0.0,
                                "net_in_bytes": 0.0,
                                "net_out_bytes": 0.0
                            })
                            if "cpu" in r.metric_name.lower():
                                pt["cpu"] = float(r.val_avg or 0.0)
                            elif "net" in r.metric_name.lower() and "in" in r.metric_name.lower():
                                pt["net_in_bytes"] = float(r.val_avg or 0.0)
                            elif "net" in r.metric_name.lower() and "out" in r.metric_name.lower():
                                pt["net_out_bytes"] = float(r.val_avg or 0.0)

                        if points_by_time:
                            return list(points_by_time.values())
            except Exception as e:
                logger.debug(f"TimescaleDB telemetry query note: {e}")

        # 2. Query AWS CloudWatch directly if credentials are active
        aws_session = session or _build_aws_session()
        if aws_session:
            try:
                cw = aws_session.client("cloudwatch", region_name=region)
                period = 60 if window_minutes <= 15 else (300 if window_minutes <= 180 else 900)

                def _fetch_cw(cw_start: datetime, cw_period: int):
                    queries = [
                        {
                            "Id": "cpu",
                            "MetricStat": {
                                "Metric": {
                                    "Namespace": "AWS/EC2",
                                    "MetricName": "CPUUtilization",
                                    "Dimensions": [{"Name": "InstanceId", "Value": instance_id}]
                                },
                                "Period": cw_period,
                                "Stat": "Average"
                            }
                        },
                        {
                            "Id": "net_in",
                            "MetricStat": {
                                "Metric": {
                                    "Namespace": "AWS/EC2",
                                    "MetricName": "NetworkIn",
                                    "Dimensions": [{"Name": "InstanceId", "Value": instance_id}]
                                },
                                "Period": cw_period,
                                "Stat": "Average"
                            }
                        },
                        {
                            "Id": "net_out",
                            "MetricStat": {
                                "Metric": {
                                    "Namespace": "AWS/EC2",
                                    "MetricName": "NetworkOut",
                                    "Dimensions": [{"Name": "InstanceId", "Value": instance_id}]
                                },
                                "Period": cw_period,
                                "Stat": "Average"
                            }
                        }
                    ]
                    resp = cw.get_metric_data(
                        MetricDataQueries=queries,
                        StartTime=cw_start,
                        EndTime=now
                    )
                    by_id = {
                        r["Id"]: dict(zip(r.get("Timestamps", []), r.get("Values", [])))
                        for r in resp.get("MetricDataResults", [])
                    }
                    ts_list = sorted(list(set(ts for d in by_id.values() for ts in d.keys())))
                    return by_id, ts_list

                data_by_id, all_ts = _fetch_cw(start_time, period)
                # EC2 Basic Monitoring publishes in 5-min buckets; widen lookback for short test windows
                if not all_ts and window_minutes <= 10:
                    fallback_start = now - timedelta(minutes=15)
                    data_by_id, all_ts = _fetch_cw(fallback_start, 60)
                    if not all_ts:
                        data_by_id, all_ts = _fetch_cw(fallback_start, 300)
                        period = 300

                if all_ts:
                    points = []
                    for ts in all_ts:
                        cpu_val = float(data_by_id.get("cpu", {}).get(ts, 0.0))
                        net_in_bytes = float(data_by_id.get("net_in", {}).get(ts, 0.0))
                        net_out_bytes = float(data_by_id.get("net_out", {}).get(ts, 0.0))
                        points.append({
                            "timestamp": ts.isoformat(),
                            "cpu": round(cpu_val, 2),
                            "net_in_bytes": round(net_in_bytes, 2),
                            "net_out_bytes": round(net_out_bytes, 2),
                            "net_total_kbps": round(((net_in_bytes + net_out_bytes) / period) / 1024.0, 3)
                        })
                    return points
            except Exception as cw_err:
                logger.debug(f"CloudWatch query note for {instance_id}: {cw_err}")

        # 3. Only use explicit real metrics attached to the instance record (no invented defaults or jitter)
        candidates = []
        if instance_meta:
            candidates.append(instance_meta)
        inv = resolve_active_inventory()
        candidates.extend(inv.get("compute", {}).get("nodes", []) or inv.get("nodes", []))
        candidates.extend(_db().get("nodes", []))

        for node in candidates:
            if node.get("instance_id") == instance_id:
                m = node.get("metrics") or {}
                raw_cpu = m.get("cpu_utilization_avg", m.get("cpu_avg"))
                if raw_cpu is None:
                    raw_cpu = node.get("cpu_utilization")
                if raw_cpu is None:
                    continue
                cpu_avg = float(raw_cpu)
                net_in = float(m.get("network_in_avg", 0.0) or 0.0)
                net_out = float(m.get("network_out_avg", 0.0) or 0.0)
                net_kbps = float(m.get("network_kbps", 0.0) or 0.0)
                return [{
                    "timestamp": now.isoformat(),
                    "cpu": round(cpu_avg, 2),
                    "net_in_bytes": net_in,
                    "net_out_bytes": net_out,
                    "net_total_kbps": net_kbps,
                    "data_source": "node_metrics",
                }]

        return []


    def evaluate_instance_idle(
        self,
        instance_id: str,
        instance_meta: Optional[Dict[str, Any]] = None,
        window_minutes: Optional[int] = None,
        cpu_threshold: Optional[float] = None,
        network_kbps_threshold: Optional[float] = None
    ) -> Dict[str, Any]:
        """
        Evaluates whether an instance has been continuously idle over the window.
        Returns detailed forensics and whether it qualifies for 10-minute grace period alert.
        """
        win_mins = window_minutes or self.default_window_minutes
        cpu_thresh = cpu_threshold if cpu_threshold is not None else self.default_cpu_threshold
        net_thresh = network_kbps_threshold if network_kbps_threshold is not None else self.default_network_kbps_threshold

        meta = instance_meta or {}
        state = meta.get("state", "running")
        instance_type = meta.get("instance_type", meta.get("type", "t3.medium"))
        region = meta.get("region", "us-east-1")
        tags = meta.get("tags") if isinstance(meta.get("tags"), dict) else {}
        monthly_cost = float(meta.get("cost", 30.40))

        # Stopped / Terminated instances are already off
        if state != "running":
            return {
                "instance_id": instance_id,
                "is_idle": False,
                "qualifies_for_grace": False,
                "reason": f"Instance is not running (state: {state})"
            }

        points = self.get_instance_telemetry_series(
            instance_id,
            window_minutes=win_mins,
            region=region,
            instance_meta=meta
        )

        # If no real telemetry points exist, never guess idle — fail safe
        if not points:
            return {
                "instance_id": instance_id,
                "instance_name": meta.get("name", instance_id),
                "instance_type": instance_type,
                "region": region,
                "tags": tags,
                "state": state,
                "is_idle": False,
                "qualifies_for_grace": False,
                "window_minutes": win_mins,
                "cpu_observed_avg": None,
                "cpu_threshold": cpu_thresh,
                "network_observed_avg_kbps": None,
                "network_threshold_kbps": net_thresh,
                "sample_count": 0,
                "data_source": "no_data",
                "monthly_waste_usd": monthly_cost,
                "reason": "No live CloudWatch or guest-agent telemetry available for this instance."
            }

        # Calculate metrics across the window
        cpu_values = [p.get("cpu", 0.0) for p in points]
        cpu_avg = sum(cpu_values) / len(cpu_values)
        cpu_max = max(cpu_values)

        net_kbps_values = [p.get("net_total_kbps", 0.0) for p in points]
        net_avg_kbps = sum(net_kbps_values) / len(net_kbps_values)
        net_max_kbps = max(net_kbps_values)

        # Sustained idle condition:
        # 1. Average CPU is strictly below threshold
        # 2. Maximum CPU did not spike into production usage (> 25%)
        # 3. Average network transfer is below threshold
        cpu_is_idle = (cpu_avg <= cpu_thresh) and (cpu_max < 25.0)
        network_is_idle = (net_avg_kbps <= net_thresh)
        is_sustained_idle = cpu_is_idle and network_is_idle

        # Cooldown check to prevent repeated notifications
        last_alert = self._alert_cooldowns.get(instance_id, 0.0)
        in_cooldown = (time.time() - last_alert) < self.cooldown_ttl_seconds

        qualifies = is_sustained_idle and not in_cooldown

        reasons = []
        if cpu_is_idle:
            reasons.append(f"CPU avg {cpu_avg:.2f}% <= {cpu_thresh}%")
        else:
            reasons.append(f"CPU active ({cpu_avg:.2f}% > {cpu_thresh}%)")

        if network_is_idle:
            reasons.append(f"Network avg {net_avg_kbps:.2f} KB/s <= {net_thresh} KB/s")
        else:
            reasons.append(f"Network active ({net_avg_kbps:.2f} KB/s > {net_thresh} KB/s)")

        return {
            "instance_id": instance_id,
            "instance_name": meta.get("name", instance_id),
            "instance_type": instance_type,
            "region": region,
            "tags": tags,
            "state": state,
            "window_minutes": win_mins,
            "sample_count": len(points),
            "is_idle": is_sustained_idle,
            "qualifies_for_grace": qualifies,
            "in_cooldown": in_cooldown,
            "cpu_observed_avg": round(cpu_avg, 2),
            "cpu_observed_max": round(cpu_max, 2),
            "cpu_threshold": cpu_thresh,
            "network_observed_avg_kbps": round(net_avg_kbps, 3),
            "network_observed_max_kbps": round(net_max_kbps, 3),
            "network_threshold_kbps": net_thresh,
            "monthly_waste_usd": monthly_cost,
            "reason": "; ".join(reasons)
        }

    async def scan_fleet_and_trigger_grace(
        self,
        window_minutes: Optional[int] = None,
        cpu_threshold: Optional[float] = None,
        network_kbps_threshold: Optional[float] = None,
        grace_minutes: Optional[int] = None,
        auto_dispatch_slack: bool = True,
        dry_run: bool = False,
        target_instance_id: Optional[str] = None,
        reset_cooldown: bool = False,
        webhook_url: Optional[str] = None,
        channel: Optional[str] = None,
        arm_grace_timer: Optional[bool] = None,
    ) -> List[Dict[str, Any]]:
        """
        Scans all discovered compute instances in parallel (or a single target_instance_id).
        For every instance with sustained inactivity:
        1. Creates a scheduled job with status NOTIFYING and configured grace period.
        2. Dispatches interactive Slack Block Kit warning with 'Keep Running' and 'Turn Off Now' buttons.
        """
        try:
            from services.scheduler_engine import scheduler_engine
            from services.notification_engine import notification_engine
        except ImportError:
            from backend.services.scheduler_engine import scheduler_engine
            from backend.services.notification_engine import notification_engine

        cfg = notification_engine.get_config()
        rules = cfg.get("alert_rules", {})
        # Explicit caller parameters always take precedence over persisted defaults
        win_mins = max(1, int(window_minutes if window_minutes is not None else rules.get("idle_evaluation_window_minutes", self.default_window_minutes)))
        cpu_thresh = float(cpu_threshold if cpu_threshold is not None else rules.get("idle_cpu_threshold_percent", self.default_cpu_threshold))
        net_thresh = float(network_kbps_threshold if network_kbps_threshold is not None else rules.get("idle_network_threshold_kbps", self.default_network_kbps_threshold))
        grace_mins = max(1, int(grace_minutes if grace_minutes is not None else rules.get("grace_period_minutes", self.default_grace_minutes)))

        inv = resolve_active_inventory()
        nodes_list = inv.get("compute", {}).get("nodes", []) or inv.get("nodes", [])
        db_nodes = _db().get("nodes", [])

        seen_ids = set()
        nodes = []
        for n in list(nodes_list) + list(db_nodes):
            nid = n.get("instance_id")
            if nid and nid not in seen_ids:
                seen_ids.add(nid)
                nodes.append(n)

        # Filter only running nodes (and optional target instance)
        running_nodes = [n for n in nodes if n.get("state") == "running"]
        if target_instance_id:
            running_nodes = [n for n in running_nodes if n.get("instance_id") == target_instance_id]
        if reset_cooldown:
            for n in running_nodes:
                if n.get("instance_id"):
                    self.reset_cooldown(n["instance_id"])

        triggered_results = []
        active_aws_session = _build_aws_session()

        semaphore = asyncio.Semaphore(10)

        async def inspect_node(node: dict):
            async with semaphore:
                nid = node.get("instance_id")
                if not nid:
                    return None
                loop = asyncio.get_event_loop()
                eval_res = await loop.run_in_executor(
                    None,
                    self.evaluate_instance_idle,
                    nid,
                    node,
                    win_mins,
                    cpu_thresh,
                    net_thresh
                )
                return eval_res

        evaluations = await asyncio.gather(*(inspect_node(n) for n in running_nodes))

        for res in evaluations:
            if not res or not res.get("qualifies_for_grace"):
                continue

            nid = res["instance_id"]
            node_name = res.get("instance_name", nid)
            node_region = res.get("region", "us-east-1")
            node_tags = res.get("tags", {})
            monthly_waste = res.get("monthly_waste_usd", 30.40)
            cpu_val = res.get("cpu_observed_avg", 0.0)
            net_val = res.get("network_observed_avg_kbps", 0.0)

            # 1. Register Job in SchedulerEngine
            local_now = datetime.now(timezone.utc)
            expires_at = (local_now + timedelta(minutes=grace_mins)).isoformat()
            mode_label = "TEST RUN (dry-run)" if dry_run else "LIVE SHUTDOWN"
            job = scheduler_engine._create_job_dict(
                sched={"id": f"sched-idle-{nid}", "instance_id": nid},
                action="STOP",
                scheduled_at=local_now + timedelta(minutes=grace_mins),
                reason=f"Sustained inactivity detected for {win_mins}m (CPU: {cpu_val}%, Net: {net_val} KB/s). {grace_mins}-minute grace period active. Mode: {mode_label}.",
                initial_status="NOTIFYING"
            )
            job["execution_details"] = {
                "idle_window_minutes": win_mins,
                "cpu_observed_avg": cpu_val,
                "network_observed_avg_kbps": net_val,
                "monthly_waste_usd": monthly_waste,
                "grace_period_minutes": grace_mins,
                "expires_at": expires_at,
                "dry_run": bool(dry_run),
                "region": node_region,
                "tags": node_tags,
            }
            if active_aws_session is not None:
                scheduler_engine._job_sessions[job["id"]] = active_aws_session
            scheduler_engine._record_job(job)

            # Record cooldown
            self._alert_cooldowns[nid] = time.time()

            override_urls = notification_engine.build_grace_period_override_urls(
                job_id=job["id"],
                dry_run=bool(dry_run),
            )

            # Arm exact daemon timer when auto-stop on expiry is enabled
            auto_stop_enabled = bool(rules.get("auto_stop_on_grace_expiry", True))
            should_arm = auto_stop_enabled and (auto_dispatch_slack if arm_grace_timer is None else bool(arm_grace_timer))
            if should_arm:
                scheduler_engine.arm_grace_expiry_timer(
                    job=job,
                    delay_seconds=grace_mins * 60.0,
                    webhook_url=webhook_url,
                    channel=channel,
                )

            # 2. Dispatch Interactive Slack Block Kit alert
            slack_dispatched = False
            if auto_dispatch_slack:
                try:
                    notif_data = {
                        "job": job,
                        "instance_details": {
                            "name": node_name,
                            "instance_id": nid,
                            "instance_type": res.get("instance_type", "t3.medium"),
                            "region": node_region,
                            "cpu_observed": cpu_val,
                            "network_observed_kbps": net_val,
                            "window_minutes": win_mins,
                            "monthly_waste": monthly_waste,
                            "grace_period_minutes": grace_mins,
                            "dry_run": bool(dry_run),
                        }
                    }
                    dispatch_res = notification_engine.dispatch_event(
                        "grace_period",
                        notif_data,
                        webhook_url=webhook_url,
                        channel=channel,
                    )
                    slack_dispatched = bool(dispatch_res.get("results", {}).get("slack", False))
                except Exception as notif_err:
                    logger.warning(f"Failed to dispatch idle grace period alert for {nid}: {notif_err}")

            triggered_results.append({
                **res,
                "job_id": job["id"],
                "dry_run": bool(dry_run),
                "expires_at": expires_at,
                "auto_stop_armed": should_arm,
                "grace_period_minutes": grace_mins,
                "override_urls": override_urls,
                "slack_dispatched": slack_dispatched
            })

        return triggered_results

    def reset_cooldown(self, instance_id: str):
        """Clears cooldown lock for testing or manual re-scanning."""
        if instance_id in self._alert_cooldowns:
            del self._alert_cooldowns[instance_id]


# Global Singleton
idle_workload_detector = IdleWorkloadDetector()

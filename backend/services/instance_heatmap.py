"""
Per-Instance Multi-Metric Thermal Heatmap Engine.
Builds 7-day x 24-hour CPU, Memory, Disk, and Network utilization heatmaps
strictly from real AWS CloudWatch `get_metric_statistics` and/or real in-guest
agent points in `telemetry_hub`. Never fabricates synthetic waves or jitter.
"""

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from botocore.config import Config
from botocore.exceptions import BotoCoreError, ClientError

_CW_CONFIG = Config(connect_timeout=3, read_timeout=6, retries={"max_attempts": 1, "mode": "standard"})


def _thermal_level(value: Optional[float]) -> str:
    if value is None:
        return "no_data"
    if value < 10.0:
        return "idle"
    if value < 40.0:
        return "cool"
    if value < 70.0:
        return "optimal"
    if value < 85.0:
        return "warm"
    return "hot"


def _fetch_cloudwatch_hourly(
    session: Any,
    instance_id: str,
    region: str,
    hours: int = 168,
) -> Dict[str, Dict[str, float]]:
    """
    Fetches hourly CPU and Network datapoints via CloudWatch `get_metric_statistics`
    (covered by the 1M/month AWS CloudWatch Free Tier).
    Returns map: ISO hour key 'YYYY-MM-DDTHH' -> {cpu, net_mb}.
    """
    if session is None:
        return {}

    try:
        cw = session.client("cloudwatch", region_name=region, config=_CW_CONFIG)
        end_time = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0) + timedelta(hours=1)
        start_time = end_time - timedelta(hours=max(24, min(hours, 168)))

        def _query(metric_name: str) -> Dict[str, float]:
            resp = cw.get_metric_statistics(
                Namespace="AWS/EC2",
                MetricName=metric_name,
                Dimensions=[{"Name": "InstanceId", "Value": instance_id}],
                StartTime=start_time,
                EndTime=end_time,
                Period=3600,
                Statistics=["Average"],
            )
            out: Dict[str, float] = {}
            for dp in resp.get("Datapoints", []):
                ts = dp.get("Timestamp")
                if ts:
                    key = ts.astimezone(timezone.utc).strftime("%Y-%m-%dT%H")
                    out[key] = float(dp.get("Average", 0.0))
            return out

        cpu_map = _query("CPUUtilization")
        net_in_map = _query("NetworkIn")
        net_out_map = _query("NetworkOut")

        combined: Dict[str, Dict[str, float]] = {}
        for key in set(cpu_map) | set(net_in_map) | set(net_out_map):
            net_bytes = net_in_map.get(key, 0.0) + net_out_map.get(key, 0.0)
            combined[key] = {
                "cpu": round(cpu_map[key], 2) if key in cpu_map else None,
                "net_mb": round(net_bytes / (1024.0 * 1024.0), 2),
            }
        return combined
    except (ClientError, BotoCoreError, Exception):
        return {}


def build_instance_heatmap(
    instance_id: str,
    node: Optional[Dict[str, Any]] = None,
    session: Optional[Any] = None,
    region: Optional[str] = None,
    days: int = 7,
    live_cw: bool = True,
    hub_points: Optional[List[Dict[str, Any]]] = None,
) -> Dict[str, Any]:
    """
    Constructs a 7-day x 24-hour utilization heatmap strictly from real telemetry.
    Missing hours and unavailable in-guest metrics (RAM/Disk without agent) are returned as None.
    """
    node_data = node or {}
    safe_days = max(1, min(int(days or 7), 14))
    state = str(node_data.get("state") or "unknown").lower()
    target_region = region or node_data.get("region") or "us-east-1"
    department = node_data.get("department") or "Unassigned"
    os_distro = node_data.get("os_distro") or node_data.get("platform") or "Linux/UNIX"

    cw_hourly = (
        _fetch_cloudwatch_hourly(session, instance_id, target_region, hours=safe_days * 24)
        if (live_cw and session is not None and state not in ("stopped", "terminated"))
        else {}
    )

    real_agent_pts = [p for p in (hub_points or []) if p.get("is_guest_agent")]
    hub_avg_mem = None
    hub_avg_disk = None
    if real_agent_pts:
        mems = [float(p["mem"]) for p in real_agent_pts if p.get("mem") is not None]
        disks = [float(p["disk"]) for p in real_agent_pts if p.get("disk") is not None]
        if mems:
            hub_avg_mem = round(sum(mems) / len(mems), 1)
        if disks:
            hub_avg_disk = round(sum(disks) / len(disks), 1)

    if state in ("stopped", "terminated"):
        source = "stopped"
    elif cw_hourly and real_agent_pts:
        source = "cloudwatch+guest_agent"
    elif cw_hourly:
        source = "cloudwatch"
    elif real_agent_pts:
        source = "guest_agent"
    else:
        source = "no_data"

    now = datetime.now(timezone.utc).replace(minute=0, second=0, microsecond=0)
    start_day = (now - timedelta(days=safe_days - 1)).date()

    matrix: List[Dict[str, Any]] = []
    all_cpus: List[float] = []
    all_mems: List[float] = []
    all_disks: List[float] = []
    peak_cell = {"day": "", "hour": 0, "cpu": -1.0}
    idle_hours = 0
    hot_hours = 0
    observed_hours = 0
    hourly_buckets_cpu: List[List[float]] = [[] for _ in range(24)]
    hourly_buckets_mem: List[List[float]] = [[] for _ in range(24)]
    hourly_buckets_disk: List[List[float]] = [[] for _ in range(24)]
    hourly_buckets_net: List[List[float]] = [[] for _ in range(24)]

    for d_idx in range(safe_days):
        day_date = start_day + timedelta(days=d_idx)
        day_label = day_date.strftime("%a %m/%d")
        day_iso = day_date.isoformat()
        cells: List[Dict[str, Any]] = []

        for hour in range(24):
            hour_key = f"{day_iso}T{hour:02d}"
            cpu_val: Optional[float] = None
            mem_val: Optional[float] = None
            disk_val: Optional[float] = None
            net_val: Optional[float] = None

            if hour_key in cw_hourly:
                cpu_val = cw_hourly[hour_key].get("cpu")
                net_val = cw_hourly[hour_key].get("net_mb")

            if d_idx == safe_days - 1 and real_agent_pts and hour == now.hour:
                last_pt = real_agent_pts[-1]
                if last_pt.get("cpu") is not None:
                    cpu_val = round(float(last_pt["cpu"]), 1)
                if last_pt.get("mem") is not None:
                    mem_val = round(float(last_pt["mem"]), 1)
                if last_pt.get("disk") is not None:
                    disk_val = round(float(last_pt["disk"]), 1)
            elif hub_avg_mem is not None and hour_key in cw_hourly:
                mem_val = hub_avg_mem
                disk_val = hub_avg_disk

            if cpu_val is not None:
                observed_hours += 1
                all_cpus.append(cpu_val)
                hourly_buckets_cpu[hour].append(cpu_val)
                if cpu_val < 10.0:
                    idle_hours += 1
                if cpu_val >= 80.0:
                    hot_hours += 1
                if cpu_val > peak_cell["cpu"]:
                    peak_cell = {"day": day_label, "hour": hour, "cpu": cpu_val}

            if mem_val is not None:
                all_mems.append(mem_val)
                hourly_buckets_mem[hour].append(mem_val)
            if disk_val is not None:
                all_disks.append(disk_val)
                hourly_buckets_disk[hour].append(disk_val)
            if net_val is not None:
                hourly_buckets_net[hour].append(net_val)

            cells.append({
                "hour": hour,
                "label": f"{hour:02d}:00",
                "cpu": cpu_val,
                "mem": mem_val,
                "disk": disk_val,
                "net_mb": net_val,
                "level": _thermal_level(cpu_val),
            })

        matrix.append({
            "day": day_label,
            "date": day_iso,
            "cells": cells,
        })

    avg_cpu = round(sum(all_cpus) / len(all_cpus), 1) if all_cpus else 0.0
    max_cpu = round(max(all_cpus), 1) if all_cpus else 0.0
    min_cpu = round(min(all_cpus), 1) if all_cpus else 0.0
    avg_mem = round(sum(all_mems) / len(all_mems), 1) if all_mems else None
    avg_disk = round(sum(all_disks) / len(all_disks), 1) if all_disks else None

    if state in ("stopped", "terminated"):
        thermal_score = 0
        thermal_status = "stopped"
    elif not all_cpus:
        thermal_score = 0
        thermal_status = "no_data"
    elif avg_cpu < 10.0:
        thermal_score = max(15, int(avg_cpu * 3.0))
        thermal_status = "underutilized"
    elif max_cpu >= 85.0 or hot_hours > 12:
        thermal_score = max(40, int(100 - (hot_hours * 1.2)))
        thermal_status = "hot_spot"
    else:
        thermal_score = min(98, max(60, int(55 + avg_cpu * 0.6)))
        thermal_status = "balanced"

    hourly_strip = [
        {
            "hour": h,
            "label": f"{h:02d}:00",
            "cpu": round(sum(hourly_buckets_cpu[h]) / len(hourly_buckets_cpu[h]), 1) if hourly_buckets_cpu[h] else None,
            "mem": round(sum(hourly_buckets_mem[h]) / len(hourly_buckets_mem[h]), 1) if hourly_buckets_mem[h] else None,
            "disk": round(sum(hourly_buckets_disk[h]) / len(hourly_buckets_disk[h]), 1) if hourly_buckets_disk[h] else None,
            "net_mb": round(sum(hourly_buckets_net[h]) / len(hourly_buckets_net[h]), 2) if hourly_buckets_net[h] else None,
        }
        for h in range(24)
    ]

    return {
        "instance_id": instance_id,
        "name": node_data.get("name") or instance_id,
        "instance_type": node_data.get("instance_type") or node_data.get("type") or "unknown",
        "state": state,
        "region": target_region,
        "department": department,
        "os_distro": os_distro,
        "source": source,
        "days": safe_days,
        "summary": {
            "avg_cpu": avg_cpu,
            "max_cpu": max_cpu,
            "min_cpu": min_cpu,
            "avg_mem": avg_mem,
            "avg_disk": avg_disk,
            "peak_day": peak_cell["day"],
            "peak_hour": f"{peak_cell['hour']:02d}:00" if peak_cell["day"] else "—",
            "idle_hours": idle_hours,
            "hot_hours": hot_hours,
            "observed_hours": observed_hours,
            "total_hours": safe_days * 24,
            "thermal_score": thermal_score,
            "status": thermal_status,
        },
        "hourly_strip": hourly_strip,
        "matrix_7x24": matrix,
    }


def build_fleet_instance_heatmaps(
    nodes: List[Dict[str, Any]],
    buffers: Optional[Dict[str, Any]] = None,
    page: int = 1,
    page_size: int = 50,
) -> Dict[str, Any]:
    """
    Produces compact 24-hour per-instance strips from real telemetry buffers only
    (zero CloudWatch N+1 fanout and zero synthetic wave generation).
    """
    safe_size = max(1, min(int(page_size or 50), 200))
    total = len(nodes)
    total_pages = max(1, (total + safe_size - 1) // safe_size)
    safe_page = max(1, min(int(page or 1), total_pages))
    start = (safe_page - 1) * safe_size
    page_nodes = nodes[start : start + safe_size]

    buf_map = buffers or {}
    items: List[Dict[str, Any]] = []
    for n in page_nodes:
        inst_id = n.get("instance_id") or "i-unknown"
        pts = list(buf_map.get(inst_id, [])) if inst_id in buf_map else None
        hm = build_instance_heatmap(
            instance_id=inst_id,
            node=n,
            session=None,
            days=1,
            live_cw=False,
            hub_points=pts,
        )
        items.append({
            "instance_id": inst_id,
            "name": hm["name"],
            "instance_type": hm["instance_type"],
            "state": hm["state"],
            "region": hm["region"],
            "department": hm["department"],
            "os_distro": hm["os_distro"],
            "monthly_cost": round(float(n.get("cost") or n.get("monthly_cost") or 0.0), 2),
            "source": hm["source"],
            "summary": hm["summary"],
            "hourly_strip": hm["hourly_strip"],
        })

    return {
        "total_count": total,
        "page": safe_page,
        "page_size": safe_size,
        "total_pages": total_pages,
        "items": items,
    }

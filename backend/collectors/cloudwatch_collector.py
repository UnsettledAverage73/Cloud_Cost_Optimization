import logging
import math
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

try:
    from collectors.base import AWSBaseCollector
except ImportError:
    from backend.collectors.base import AWSBaseCollector

logger = logging.getLogger("finops.collectors.cloudwatch")

LOG_STORAGE_RATE_PER_GB = 0.03


def compute_percentiles(values: List[float]) -> Dict[str, Optional[float]]:
    """Computes p50, p95, p99, avg, and max cleanly without requiring scipy."""
    clean = sorted(float(v) for v in values if v is not None)
    if not clean:
        return {"avg": None, "max": None, "p50": None, "p95": None, "p99": None, "sample_count": 0}

    def _pct(p: float) -> float:
        if len(clean) == 1:
            return round(clean[0], 2)
        k = (len(clean) - 1) * (p / 100.0)
        f = math.floor(k)
        c = math.ceil(k)
        if f == c:
            return round(clean[int(k)], 2)
        return round(clean[f] + (clean[c] - clean[f]) * (k - f), 2)

    return {
        "avg": round(sum(clean) / len(clean), 2),
        "max": round(clean[-1], 2),
        "p50": _pct(50.0),
        "p95": _pct(95.0),
        "p99": _pct(99.0),
        "sample_count": len(clean),
    }


class CloudWatchCollector(AWSBaseCollector):
    """
    Collects CloudWatch Log Groups and multi-dimensional p50/p95/p99 metric telemetry
    for EC2 instances (CPU, CWAgent RAM, Network, GPU DCGM) and NAT Gateways.
    """

    def collect(self) -> Dict[str, Any]:
        log_groups = self.collect_log_groups()
        never_expire_count = sum(1 for lg in log_groups if lg["is_never_expire"])
        total_stored_gb = round(sum(lg["stored_gb"] for lg in log_groups), 2)
        total_monthly_cost = round(sum(lg["estimated_monthly_cost"] for lg in log_groups), 2)

        return {
            "log_groups": log_groups,
            "total_log_groups": len(log_groups),
            "never_expire_count": never_expire_count,
            "total_stored_gb": total_stored_gb,
            "total_log_storage_cost": total_monthly_cost,
        }

    def collect_log_groups(self) -> List[Dict[str, Any]]:
        raw_groups = self.paginate("logs", "describe_log_groups", "logGroups")
        log_groups: List[Dict[str, Any]] = []

        for lg in raw_groups:
            name = lg.get("logGroupName", "unknown")
            stored_bytes = lg.get("storedBytes", 0)
            stored_gb = round(stored_bytes / (1024 ** 3), 3)
            retention = lg.get("retentionInDays")
            log_groups.append({
                "log_group_name": name,
                "stored_bytes": stored_bytes,
                "stored_gb": stored_gb,
                "retention_in_days": retention,
                "is_never_expire": (retention is None),
                "arn": lg.get("arn"),
                "estimated_monthly_cost": round(stored_gb * LOG_STORAGE_RATE_PER_GB, 2),
            })

        return log_groups

    def _fetch_series_percentiles(
        self,
        cw,
        namespace: str,
        metric_name: str,
        dimensions: List[Dict[str, str]],
        start_time: datetime,
        end_time: datetime,
        period: int,
    ) -> Dict[str, Optional[float]]:
        """Fetches datapoints with ExtendedStatistics (p50/p95/p99) falling back to Average/Maximum."""
        try:
            resp = cw.get_metric_statistics(
                Namespace=namespace,
                MetricName=metric_name,
                Dimensions=dimensions,
                StartTime=start_time,
                EndTime=end_time,
                Period=period,
                Statistics=["Average", "Maximum"],
                ExtendedStatistics=["p50", "p95", "p99"],
            )
            dps = resp.get("Datapoints", [])
            if not dps:
                return {"avg": None, "max": None, "p50": None, "p95": None, "p99": None, "sample_count": 0}
            avgs = [float(p["Average"]) for p in dps if "Average" in p]
            maxs = [float(p["Maximum"]) for p in dps if "Maximum" in p]
            ext_p50 = [float(p["ExtendedStatistics"]["p50"]) for p in dps if "ExtendedStatistics" in p and "p50" in p["ExtendedStatistics"]]
            ext_p95 = [float(p["ExtendedStatistics"]["p95"]) for p in dps if "ExtendedStatistics" in p and "p95" in p["ExtendedStatistics"]]
            ext_p99 = [float(p["ExtendedStatistics"]["p99"]) for p in dps if "ExtendedStatistics" in p and "p99" in p["ExtendedStatistics"]]

            derived = compute_percentiles(avgs)
            return {
                "avg": round(sum(avgs) / len(avgs), 2) if avgs else None,
                "max": round(max(maxs), 2) if maxs else derived["max"],
                "p50": round(sorted(ext_p50)[len(ext_p50) // 2], 2) if ext_p50 else derived["p50"],
                "p95": round(max(ext_p95), 2) if ext_p95 else derived["p95"],
                "p99": round(max(ext_p99), 2) if ext_p99 else derived["p99"],
                "sample_count": len(dps),
            }
        except Exception:
            # Older mock clients may reject ExtendedStatistics kwarg — retry with standard Statistics
            resp = cw.get_metric_statistics(
                Namespace=namespace,
                MetricName=metric_name,
                Dimensions=dimensions,
                StartTime=start_time,
                EndTime=end_time,
                Period=period,
                Statistics=["Average", "Maximum"],
            )
            dps = resp.get("Datapoints", [])
            if not dps:
                return {"avg": None, "max": None, "p50": None, "p95": None, "p99": None, "sample_count": 0}
            avgs = [float(p["Average"]) for p in dps if "Average" in p]
            maxs = [float(p["Maximum"]) for p in dps if "Maximum" in p]
            derived = compute_percentiles(avgs)
            derived["max"] = round(max(maxs), 2) if maxs else derived["max"]
            return derived

    def enrich_instances_with_metrics(
        self, instances: List[Dict[str, Any]], days: int = 14
    ) -> List[Dict[str, Any]]:
        """
        Enriches running EC2 instances with multi-window p50/p95/p99 CPU, CWAgent RAM,
        Network, EBS IOPS, and (for GPU SKUs) NVIDIA DCGM metrics.
        Marks `telemetry_completeness = 'insufficient_data'` instead of guessing when absent.
        """
        try:
            from services.gpu_governance import is_gpu_instance_type
        except ImportError:
            try:
                from backend.services.gpu_governance import is_gpu_instance_type
            except ImportError:
                is_gpu_instance_type = lambda _t: False

        cw = self.get_client("cloudwatch")
        end_time = datetime.now(timezone.utc)
        start_time = end_time - timedelta(days=days)
        period = 3600 if days <= 14 else 14400

        for inst in instances:
            if inst.get("state") != "running":
                inst["metrics"] = {
                    "cpu_utilization_avg": 0.0,
                    "cpu_utilization_p50": 0.0,
                    "cpu_utilization_p95": 0.0,
                    "cpu_utilization_p99": 0.0,
                    "cpu_utilization_max": 0.0,
                    "mem_utilization_avg": 0.0,
                    "mem_utilization_p95": 0.0,
                    "mem_utilization_p99": 0.0,
                    "mem_utilization_max": 0.0,
                    "has_memory_metrics": False,
                    "telemetry_completeness": "stopped",
                    "sample_count": 0,
                    "observation_days": days,
                    "net_in_mb": 0.0,
                    "net_out_mb": 0.0,
                }
                continue

            inst_id = inst.get("instance_id")
            dims = [{"Name": "InstanceId", "Value": inst_id}]

            try:
                cpu_stats = self._fetch_series_percentiles(cw, "AWS/EC2", "CPUUtilization", dims, start_time, end_time, period)
            except Exception as ex:
                logger.warning(f"Could not fetch CloudWatch CPU metrics for instance {inst_id}: {ex}")
                cpu_stats = {"avg": None, "max": None, "p50": None, "p95": None, "p99": None, "sample_count": 0}

            try:
                mem_stats = self._fetch_series_percentiles(cw, "CWAgent", "mem_used_percent", dims, start_time, end_time, period)
            except Exception:
                mem_stats = {"avg": None, "max": None, "p50": None, "p95": None, "p99": None, "sample_count": 0}

            try:
                net_in_stats = self._fetch_series_percentiles(cw, "AWS/EC2", "NetworkIn", dims, start_time, end_time, period)
                net_out_stats = self._fetch_series_percentiles(cw, "AWS/EC2", "NetworkOut", dims, start_time, end_time, period)
            except Exception:
                net_in_stats = {"avg": None, "p95": None, "sample_count": 0}
                net_out_stats = {"avg": None, "p95": None, "sample_count": 0}

            gpu_stats = {"avg": None, "p95": None, "p99": None, "sample_count": 0}
            if is_gpu_instance_type(inst.get("instance_type") or inst.get("type")):
                try:
                    gpu_stats = self._fetch_series_percentiles(
                        cw, "CWAgent", "DCGM_FI_DEV_GPU_UTIL", dims, start_time, end_time, period
                    )
                except Exception:
                    pass

            expected_samples = max(1, (days * 86400) // period)
            completeness_ratio = round(min(1.0, (cpu_stats["sample_count"] or 0) / expected_samples), 2)
            completeness = "complete" if completeness_ratio >= 0.7 else ("partial" if (cpu_stats["sample_count"] or 0) > 0 else "insufficient_data")

            inst["metrics"] = {
                "cpu_utilization_avg": cpu_stats["avg"],
                "cpu_utilization_p50": cpu_stats["p50"],
                "cpu_utilization_p95": cpu_stats["p95"],
                "cpu_utilization_p99": cpu_stats["p99"],
                "cpu_utilization_max": cpu_stats["max"],
                "mem_utilization_avg": mem_stats["avg"],
                "mem_utilization_p50": mem_stats["p50"],
                "mem_utilization_p95": mem_stats["p95"],
                "mem_utilization_p99": mem_stats["p99"],
                "mem_utilization_max": mem_stats["max"],
                "has_memory_metrics": (mem_stats["sample_count"] or 0) > 0,
                "net_in_mb_p95": round((net_in_stats["p95"] or 0.0) / (1024 ** 2), 2) if net_in_stats.get("p95") is not None else None,
                "net_out_mb_p95": round((net_out_stats["p95"] or 0.0) / (1024 ** 2), 2) if net_out_stats.get("p95") is not None else None,
                "gpu_utilization_avg": gpu_stats["avg"],
                "gpu_utilization_p95": gpu_stats["p95"],
                "sample_count": cpu_stats["sample_count"],
                "completeness_ratio": completeness_ratio,
                "telemetry_completeness": completeness,
                "observation_days": days,
            }

        return instances

    def evaluate_nat_gateways_traffic(
        self, nat_gateways: List[Dict[str, Any]]
    ) -> List[Dict[str, Any]]:
        """Checks 7-day byte transfer for NAT Gateways to identify completely idle ones."""
        cw = self.get_client("cloudwatch")
        end_time = datetime.now(timezone.utc)
        start_time = end_time - timedelta(days=7)

        for nat in nat_gateways:
            nat_id = nat.get("nat_gateway_id")
            try:
                resp = cw.get_metric_statistics(
                    Namespace="AWS/NATGateway",
                    MetricName="BytesInFromDestination",
                    Dimensions=[{"Name": "NatGatewayId", "Value": nat_id}],
                    StartTime=start_time,
                    EndTime=end_time,
                    Period=86400 * 7,
                    Statistics=["Sum"],
                )
                datapoints = resp.get("Datapoints", [])
                total_bytes = sum(p.get("Sum", 0) for p in datapoints) if datapoints else 0
                total_gb = round(total_bytes / (1024 ** 3), 2)
                nat["traffic_7d_gb"] = total_gb
                nat["is_idle"] = total_gb < 0.1
            except Exception:
                nat["traffic_7d_gb"] = 0.0
                nat["is_idle"] = False

        return nat_gateways

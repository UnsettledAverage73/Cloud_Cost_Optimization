"""
CloudPulse Percentile-Based Compute Rightsizing Engine (Phase 3)
Sizes EC2 instances using real p50/p95/p99 CPU, RAM, Network, and AWS Compute Optimizer
signals rather than static average guesses, with bidirectional bottleneck/upsize protection.
"""

import logging
from typing import Any, Dict, List, Optional, Tuple

try:
    from services.pricing_service import AWSPricingClient
except ImportError:
    try:
        from backend.services.pricing_service import AWSPricingClient
    except ImportError:
        AWSPricingClient = None

logger = logging.getLogger("finops.engines.rightsizing")

# Dynamic EC2 instance spec catalog (vCPU, memory GiB, architecture, family, monthly USD baseline)
EC2_SPEC_CATALOG: Dict[str, Dict[str, Any]] = {
    "t3.nano": {"vcpu": 2, "ram_gib": 0.5, "arch": "x86_64", "family": "t3", "burstable": True, "monthly_usd": 3.80},
    "t3.micro": {"vcpu": 2, "ram_gib": 1.0, "arch": "x86_64", "family": "t3", "burstable": True, "monthly_usd": 7.60},
    "t3.small": {"vcpu": 2, "ram_gib": 2.0, "arch": "x86_64", "family": "t3", "burstable": True, "monthly_usd": 15.20},
    "t3.medium": {"vcpu": 2, "ram_gib": 4.0, "arch": "x86_64", "family": "t3", "burstable": True, "monthly_usd": 30.40},
    "t3.large": {"vcpu": 2, "ram_gib": 8.0, "arch": "x86_64", "family": "t3", "burstable": True, "monthly_usd": 60.80},
    "t3.xlarge": {"vcpu": 4, "ram_gib": 16.0, "arch": "x86_64", "family": "t3", "burstable": True, "monthly_usd": 121.60},
    "t3.2xlarge": {"vcpu": 8, "ram_gib": 32.0, "arch": "x86_64", "family": "t3", "burstable": True, "monthly_usd": 243.20},
    "t4g.nano": {"vcpu": 2, "ram_gib": 0.5, "arch": "arm64", "family": "t4g", "burstable": True, "monthly_usd": 3.04},
    "t4g.micro": {"vcpu": 2, "ram_gib": 1.0, "arch": "arm64", "family": "t4g", "burstable": True, "monthly_usd": 6.08},
    "t4g.small": {"vcpu": 2, "ram_gib": 2.0, "arch": "arm64", "family": "t4g", "burstable": True, "monthly_usd": 12.16},
    "t4g.medium": {"vcpu": 2, "ram_gib": 4.0, "arch": "arm64", "family": "t4g", "burstable": True, "monthly_usd": 24.32},
    "t4g.large": {"vcpu": 2, "ram_gib": 8.0, "arch": "arm64", "family": "t4g", "burstable": True, "monthly_usd": 48.64},
    "t4g.xlarge": {"vcpu": 4, "ram_gib": 16.0, "arch": "arm64", "family": "t4g", "burstable": True, "monthly_usd": 97.28},
    "t4g.2xlarge": {"vcpu": 8, "ram_gib": 32.0, "arch": "arm64", "family": "t4g", "burstable": True, "monthly_usd": 194.56},
    "c5.large": {"vcpu": 2, "ram_gib": 4.0, "arch": "x86_64", "family": "c5", "burstable": False, "monthly_usd": 61.20},
    "c5.xlarge": {"vcpu": 4, "ram_gib": 8.0, "arch": "x86_64", "family": "c5", "burstable": False, "monthly_usd": 122.40},
    "c5.2xlarge": {"vcpu": 8, "ram_gib": 16.0, "arch": "x86_64", "family": "c5", "burstable": False, "monthly_usd": 244.80},
    "c7g.large": {"vcpu": 2, "ram_gib": 4.0, "arch": "arm64", "family": "c7g", "burstable": False, "monthly_usd": 48.96},
    "c7g.xlarge": {"vcpu": 4, "ram_gib": 8.0, "arch": "arm64", "family": "c7g", "burstable": False, "monthly_usd": 97.92},
    "c7g.2xlarge": {"vcpu": 8, "ram_gib": 16.0, "arch": "arm64", "family": "c7g", "burstable": False, "monthly_usd": 195.84},
    "m5.large": {"vcpu": 2, "ram_gib": 8.0, "arch": "x86_64", "family": "m5", "burstable": False, "monthly_usd": 69.12},
    "m5.xlarge": {"vcpu": 4, "ram_gib": 16.0, "arch": "x86_64", "family": "m5", "burstable": False, "monthly_usd": 138.24},
    "m5.2xlarge": {"vcpu": 8, "ram_gib": 32.0, "arch": "x86_64", "family": "m5", "burstable": False, "monthly_usd": 276.48},
    "m7g.large": {"vcpu": 2, "ram_gib": 8.0, "arch": "arm64", "family": "m7g", "burstable": False, "monthly_usd": 55.30},
    "m7g.xlarge": {"vcpu": 4, "ram_gib": 16.0, "arch": "arm64", "family": "m7g", "burstable": False, "monthly_usd": 110.59},
    "m7g.2xlarge": {"vcpu": 8, "ram_gib": 32.0, "arch": "arm64", "family": "m7g", "burstable": False, "monthly_usd": 221.18},
    "r5.large": {"vcpu": 2, "ram_gib": 16.0, "arch": "x86_64", "family": "r5", "burstable": False, "monthly_usd": 90.72},
    "r5.xlarge": {"vcpu": 4, "ram_gib": 32.0, "arch": "x86_64", "family": "r5", "burstable": False, "monthly_usd": 181.44},
    "r5.2xlarge": {"vcpu": 8, "ram_gib": 64.0, "arch": "x86_64", "family": "r5", "burstable": False, "monthly_usd": 362.88},
    "r7g.large": {"vcpu": 2, "ram_gib": 16.0, "arch": "arm64", "family": "r7g", "burstable": False, "monthly_usd": 72.58},
    "r7g.xlarge": {"vcpu": 4, "ram_gib": 32.0, "arch": "arm64", "family": "r7g", "burstable": False, "monthly_usd": 145.15},
}

# Family step-down ladder for deterministic same-family sizing
DOWNSIZING_MAP = {
    "t3.2xlarge": ("t3.xlarge", 121.60),
    "t3.xlarge": ("t3.large", 60.80),
    "t3.large": ("t3.medium", 30.40),
    "t3.medium": ("t3.small", 15.20),
    "t3.small": ("t3.micro", 7.60),
    "t4g.2xlarge": ("t4g.xlarge", 97.28),
    "t4g.xlarge": ("t4g.large", 48.64),
    "t4g.large": ("t4g.medium", 24.32),
    "t4g.medium": ("t4g.small", 12.16),
    "c5.2xlarge": ("c5.xlarge", 122.40),
    "c5.xlarge": ("c5.large", 61.20),
    "m5.2xlarge": ("m5.xlarge", 138.24),
    "m5.xlarge": ("m5.large", 69.12),
    "r5.2xlarge": ("r5.xlarge", 181.44),
    "r5.xlarge": ("r5.large", 90.72),
}

GRAVITON_MAP = {
    "t3.nano": ("t4g.nano", 0.20),
    "t3.micro": ("t4g.micro", 0.20),
    "t3.small": ("t4g.small", 0.20),
    "t3.medium": ("t4g.medium", 0.20),
    "t3.large": ("t4g.large", 0.20),
    "t3.xlarge": ("t4g.xlarge", 0.20),
    "t3.2xlarge": ("t4g.2xlarge", 0.20),
    "c5.large": ("c7g.large", 0.20),
    "c5.xlarge": ("c7g.xlarge", 0.20),
    "c5.2xlarge": ("c7g.2xlarge", 0.20),
    "m5.large": ("m7g.large", 0.20),
    "m5.xlarge": ("m7g.xlarge", 0.20),
    "m5.2xlarge": ("m7g.2xlarge", 0.20),
    "r5.large": ("r7g.large", 0.20),
    "r5.xlarge": ("r7g.xlarge", 0.20),
}


def _select_upsize_target(current_type: str) -> Optional[str]:
    spec = EC2_SPEC_CATALOG.get(current_type)
    if not spec:
        return None
    same_family = [
        (k, v) for k, v in EC2_SPEC_CATALOG.items()
        if v["family"] == spec["family"] and v["vcpu"] >= spec["vcpu"] and v["ram_gib"] > spec["ram_gib"]
    ]
    same_family.sort(key=lambda kv: (kv[1]["monthly_usd"], kv[1]["ram_gib"]))
    return same_family[0][0] if same_family else None


def _select_percentile_target(
    current_type: str,
    p95_cpu: float,
    p99_cpu: float,
    p95_mem: Optional[float],
    p99_mem: Optional[float],
    prefer_same_family: bool = True,
) -> Optional[Tuple[str, float, str]]:
    """
    Finds the cheapest safe instance SKU keeping projected p99 CPU <= 70% and p95 RAM <= 75%.
    """
    cur = EC2_SPEC_CATALOG.get(current_type)
    if not cur:
        return None
    if current_type in DOWNSIZING_MAP and p99_cpu <= 45.0 and (p95_mem is None or p95_mem <= 45.0):
        tgt, sav = DOWNSIZING_MAP[current_type]
        return tgt, sav, "same_family_percentile_step"

    needed_vcpu = max(0.25, cur["vcpu"] * (max(p95_cpu, p99_cpu) / 70.0))
    needed_ram = cur["ram_gib"] * (max(p95_mem or 0.0, p99_mem or 0.0) / 75.0) if (p95_mem is not None or p99_mem is not None) else 0.0

    candidates = []
    for sku, sp in EC2_SPEC_CATALOG.items():
        if sku == current_type or sp["monthly_usd"] >= cur["monthly_usd"]:
            continue
        if prefer_same_family and sp["family"] != cur["family"]:
            continue
        if sp["arch"] != cur["arch"]:
            continue
        if sp["vcpu"] >= needed_vcpu and (needed_ram == 0.0 or sp["ram_gib"] >= needed_ram):
            candidates.append((sp["monthly_usd"], sku))
    if not candidates:
        return None
    candidates.sort(key=lambda x: x[0])
    target_cost, target_sku = candidates[0]
    return target_sku, round(cur["monthly_usd"] - target_cost, 2), "dynamic_percentile_fit"


class RightsizingEngine:
    """
    Evaluates compute rightsizing from real p50/p95/p99 utilization and AWS Compute Optimizer
    recommendations, with bidirectional upsize safety and insufficient-data refusal.
    """

    @staticmethod
    def analyze(inventory: Dict[str, Any]) -> List[Dict[str, Any]]:
        recommendations: List[Dict[str, Any]] = []
        compute_opt_map = inventory.get("compute_optimizer", {}).get("ec2_recommendations", {})

        for node in inventory.get("nodes", []):
            if node.get("state") != "running":
                continue

            inst_id = node.get("instance_id", "unknown")
            name = node.get("name", inst_id)
            current_type = node.get("instance_type", node.get("type", ""))
            current_cost = float(node.get("cost", EC2_SPEC_CATALOG.get(current_type, {}).get("monthly_usd", 30.0)))
            platform = node.get("platform", "linux")
            metrics = node.get("metrics", {}) or {}
            completeness = metrics.get("telemetry_completeness")

            # Refuse blind rightsizing when CloudWatch explicitly reported insufficient data
            if completeness == "insufficient_data" or metrics.get("cpu_utilization_avg") is None and metrics.get("cpu_utilization_p95") is None:
                recommendations.append({
                    "id": f"rightsize-insufficient-data-{inst_id}",
                    "resource_id": inst_id,
                    "resource_type": "EC2 Instance",
                    "category": "Compute Rightsizing",
                    "type": "Insufficient Telemetry",
                    "title": f"Collect p95/p99 metrics for {name} ({current_type}) before resizing",
                    "description": "CloudWatch telemetry completeness is insufficient (<1 datapoint). Refusing to guess instance size.",
                    "monthly_savings": 0.0,
                    "savings": 0.0,
                    "effort": "Low",
                    "action": "enable_telemetry_agent",
                    "action_type": "enable_telemetry_agent",
                    "severity": "INFO",
                    "risk": "NONE",
                    "telemetry_completeness": "insufficient_data",
                })
                continue

            avg_cpu = float(metrics.get("cpu_utilization_avg") if metrics.get("cpu_utilization_avg") is not None else 50.0)
            max_cpu = float(metrics.get("cpu_utilization_max") if metrics.get("cpu_utilization_max") is not None else 70.0)
            p50_cpu = float(metrics.get("cpu_utilization_p50") if metrics.get("cpu_utilization_p50") is not None else avg_cpu)
            p95_cpu = float(metrics.get("cpu_utilization_p95") if metrics.get("cpu_utilization_p95") is not None else max_cpu)
            p99_cpu = float(metrics.get("cpu_utilization_p99") if metrics.get("cpu_utilization_p99") is not None else max_cpu)

            avg_mem = metrics.get("mem_utilization_avg")
            max_mem = metrics.get("mem_utilization_max")
            p95_mem = metrics.get("mem_utilization_p95") if metrics.get("mem_utilization_p95") is not None else max_mem
            p99_mem = metrics.get("mem_utilization_p99") if metrics.get("mem_utilization_p99") is not None else max_mem
            has_mem = bool(metrics.get("has_memory_metrics", False))

            sizing_basis = "p95/p99_percentiles" if (metrics.get("cpu_utilization_p95") is not None or metrics.get("cpu_utilization_p99") is not None) else "avg_max_fallback"
            confidence = "HIGH" if (sizing_basis == "p95/p99_percentiles" and has_mem) else ("MEDIUM" if sizing_basis == "p95/p99_percentiles" else "LOW")

            asg_name = node.get("asg_name") or (node.get("tags") or {}).get("aws:autoscaling:groupName")
            is_asg = bool(asg_name)

            # 0. AWS Compute Optimizer reconciliation (authoritative ML signal when present)
            co_rec = node.get("compute_optimizer") or compute_opt_map.get(inst_id)
            if co_rec and co_rec.get("options"):
                best_opt = co_rec["options"][0]
                if best_opt.get("instance_type") and best_opt["instance_type"] != current_type:
                    recommendations.append({
                        "id": f"rightsize-co-{inst_id}",
                        "resource_id": inst_id,
                        "resource_type": "EC2 Instance",
                        "category": "Compute Rightsizing",
                        "type": "AWS Compute Optimizer",
                        "title": f"Compute Optimizer: {name} {current_type} -> {best_opt['instance_type']}",
                        "description": (
                            f"AWS Compute Optimizer finding '{co_rec.get('finding')}' over "
                            f"{co_rec.get('lookback_days', 14)}d lookback (risk={best_opt.get('performance_risk')}). "
                            f"p95 CPU={p95_cpu}%, p99 CPU={p99_cpu}%."
                        ),
                        "monthly_savings": float(best_opt.get("estimated_monthly_savings", 0.0)),
                        "savings": float(best_opt.get("estimated_monthly_savings", 0.0)),
                        "effort": best_opt.get("migration_effort", "Low"),
                        "action": "update_launch_template" if is_asg else "modify_instance_type",
                        "action_type": "update_launch_template" if is_asg else "modify_instance_type",
                        "target_type": best_opt["instance_type"],
                        "severity": "HIGH",
                        "risk": "LOW",
                        "sizing_basis": "aws_compute_optimizer",
                        "confidence": "HIGH",
                        "percentiles": {"cpu_p50": p50_cpu, "cpu_p95": p95_cpu, "cpu_p99": p99_cpu, "mem_p95": p95_mem, "mem_p99": p99_mem},
                    })
                    continue

            # 1. Bidirectional Upsize / Saturation Alert (p99 CPU > 90% or high RAM with real CPU demand)
            low_cpu_memory_bound = (
                avg_cpu < 25.0
                and max_cpu < 40.0
                and p99_cpu < 55.0
                and ((max_mem is not None and float(max_mem) > 65.0) or (avg_mem is not None and float(avg_mem) > 55.0) or (p95_mem is not None and float(p95_mem) > 65.0))
            )
            if not low_cpu_memory_bound and (p99_cpu > 90.0 or (p95_mem is not None and float(p95_mem) > 90.0)):
                upsize_target = _select_upsize_target(current_type)
                recommendations.append({
                    "id": f"rightsize-upsize-{inst_id}",
                    "resource_id": inst_id,
                    "resource_type": "EC2 Instance",
                    "category": "Compute Reliability",
                    "type": "Upsize / Saturation Alert",
                    "title": f"Upsize saturated instance {name} ({current_type}) to {upsize_target or 'larger tier'}",
                    "description": (
                        f"Sustained bottleneck detected: p95 CPU={p95_cpu}%, p99 CPU={p99_cpu}%"
                        + (f", p95 RAM={p95_mem}%." if p95_mem is not None else ".")
                        + " Scale up or add autoscaling capacity to protect SLAs."
                    ),
                    "monthly_savings": 0.0,
                    "savings": 0.0,
                    "effort": "Medium",
                    "action": "upsize_instance",
                    "action_type": "upsize_instance",
                    "target_type": upsize_target,
                    "severity": "CRITICAL",
                    "risk": "HIGH_IF_IGNORED",
                    "sizing_basis": sizing_basis,
                    "confidence": confidence,
                    "percentiles": {"cpu_p50": p50_cpu, "cpu_p95": p95_cpu, "cpu_p99": p99_cpu, "mem_p95": p95_mem, "mem_p99": p99_mem},
                })
                continue

            # 2. Percentile-Based Downsizing (keep p99 CPU headroom safe & block on high RAM)
            is_underutilized = (
                (sizing_basis == "p95/p99_percentiles" and p95_cpu < 35.0 and p99_cpu < 55.0 and avg_cpu >= 5.0)
                or (sizing_basis == "avg_max_fallback" and 5.0 <= avg_cpu < 25.0 and max_cpu < 40.0)
            )
            if is_underutilized:
                if (max_mem is not None and float(max_mem) > 65.0) or (avg_mem is not None and float(avg_mem) > 55.0) or (p95_mem is not None and float(p95_mem) > 65.0):
                    recommendations.append({
                        "id": f"rightsize-memory-bound-{inst_id}",
                        "resource_id": inst_id,
                        "resource_type": "EC2 Instance",
                        "category": "Compute Rightsizing",
                        "type": "Memory-Constrained Guardrail",
                        "title": f"Retain or Switch {name} ({current_type}) to Memory-Optimized (OOM Prevention)",
                        "description": (
                            f"Instance has low CPU (avg {avg_cpu}%, p95 {p95_cpu}%), but peak RAM utilization is high "
                            f"({max_mem if max_mem is not None else p95_mem}%). Downsizing is BLOCKED by memory guardrail to prevent OOM crashes."
                        ),
                        "monthly_savings": 0.0,
                        "savings": 0.0,
                        "effort": "Low",
                        "action": "blocked_memory_headroom",
                        "action_type": "blocked_memory_headroom",
                        "severity": "INFO",
                        "risk": "HIGH_IF_MODIFIED",
                        "memory_guardrail_status": "BLOCKED_HIGH_MEMORY",
                        "sizing_basis": sizing_basis,
                        "confidence": confidence,
                        "percentiles": {"cpu_p50": p50_cpu, "cpu_p95": p95_cpu, "cpu_p99": p99_cpu, "mem_p95": p95_mem, "mem_p99": p99_mem},
                    })
                else:
                    fit = _select_percentile_target(current_type, p95_cpu, p99_cpu, p95_mem, p99_mem)
                    if not fit and current_type in DOWNSIZING_MAP:
                        t_sku, t_sav = DOWNSIZING_MAP[current_type]
                        fit = (t_sku, t_sav, "same_family_fallback")
                    if fit:
                        target_type, monthly_savings, fit_method = fit
                        mem_status = "VERIFIED_SAFE" if has_mem else "CAUTION_NO_MEMORY_METRICS"
                        action_key = "update_launch_template" if is_asg else "modify_instance_type"
                        title = (
                            f"Update ASG '{asg_name}' Launch Template from {current_type} to {target_type}"
                            if is_asg
                            else f"Rightsize {name} from {current_type} to {target_type}"
                        )
                        desc = (
                            f"CPU p50={p50_cpu}%, p95={p95_cpu}%, p99={p99_cpu}% (avg {avg_cpu}%, peak {max_cpu}%). "
                            f"Downsizing to {target_type} ({fit_method}) matches demand with burst headroom."
                        )
                        if not has_mem:
                            desc += " (Caution: In-guest memory metrics not found. Verify RAM headroom prior to downsizing)."
                        else:
                            desc += f" (RAM verified safe: p95 {p95_mem}%, peak {max_mem}%)."

                        recommendations.append({
                            "id": f"rightsize-downsize-{inst_id}",
                            "resource_id": inst_id,
                            "resource_type": "EC2 Instance",
                            "category": "Compute Rightsizing",
                            "type": "Downsizing",
                            "title": title,
                            "description": desc,
                            "monthly_savings": round(monthly_savings, 2),
                            "savings": round(monthly_savings, 2),
                            "effort": "Medium",
                            "action": action_key,
                            "action_type": action_key,
                            "target_type": target_type,
                            "severity": "HIGH",
                            "risk": "LOW",
                            "is_asg": is_asg,
                            "asg_name": asg_name,
                            "memory_guardrail_status": mem_status,
                            "sizing_basis": sizing_basis,
                            "confidence": confidence,
                            "percentiles": {"cpu_p50": p50_cpu, "cpu_p95": p95_cpu, "cpu_p99": p99_cpu, "mem_p95": p95_mem, "mem_p99": p99_mem},
                        })

            # 3. Graviton Migration (Linux x86 -> ARM64 Graviton)
            if platform == "linux" and current_type in GRAVITON_MAP:
                target_graviton, pct_savings = GRAVITON_MAP[current_type]
                graviton_savings = round(current_cost * pct_savings, 2)
                if graviton_savings > 1.0:
                    recommendations.append({
                        "id": f"rightsize-graviton-{inst_id}",
                        "resource_id": inst_id,
                        "resource_type": "EC2 Instance",
                        "category": "Compute Modernization",
                        "type": "Graviton Migration",
                        "title": f"Migrate {name} ({current_type}) to AWS Graviton ({target_graviton})",
                        "description": (
                            f"AWS Graviton ({target_graviton}) provides ~20% lower cost and up to 40% better "
                            f"price-performance for Linux workloads (p95 CPU={p95_cpu}%, p99 CPU={p99_cpu}%)."
                        ),
                        "monthly_savings": graviton_savings,
                        "savings": graviton_savings,
                        "effort": "Medium",
                        "action": "migrate_graviton",
                        "action_type": "migrate_graviton",
                        "target_type": target_graviton,
                        "severity": "MEDIUM",
                        "risk": "LOW",
                        "sizing_basis": sizing_basis,
                        "confidence": confidence,
                    })

        return sorted(recommendations, key=lambda r: r["monthly_savings"], reverse=True)

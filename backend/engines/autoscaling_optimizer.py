"""
CloudPulse Autoscaling, Karpenter, Serverless & Trough-Aware Floor Optimizer (Phase 4)
Audits ASGs, ECS services, RDS Aurora Serverless, HPAs, KEDA ScaledObjects, and
Karpenter NodePools so "just-in-case" minimum capacity isn't left idle 24/7.
"""

import logging
import math
from typing import Any, Dict, List

try:
    from core.metrics import AUTOSCALING_FLOOR_SAVINGS_USD
except ImportError:
    AUTOSCALING_FLOOR_SAVINGS_USD = None

logger = logging.getLogger("finops.engines.autoscaling")

DEFAULT_NONPROD_ENVS = {"dev", "development", "qa", "staging", "stage", "test", "testing", "sandbox", "preview"}


def _keda_http_scaled_object_yaml(namespace: str, name: str, min_replicas: int = 0, max_replicas: int = 10) -> str:
    return (
        f"apiVersion: keda.sh/v1alpha1\n"
        f"kind: ScaledObject\n"
        f"metadata:\n"
        f"  name: {name}-scaler\n"
        f"  namespace: {namespace}\n"
        f"spec:\n"
        f"  scaleTargetRef:\n"
        f"    name: {name}\n"
        f"  minReplicaCount: {min_replicas}\n"
        f"  maxReplicaCount: {max_replicas}\n"
        f"  cooldownPeriod: 300\n"
        f"  triggers:\n"
        f"    - type: prometheus\n"
        f"      metadata:\n"
        f"        serverAddress: http://prometheus.monitoring.svc:9090\n"
        f"        metricName: http_requests_per_second\n"
        f"        threshold: '20'\n"
        f"        query: sum(rate(http_requests_total{{app=\"{name}\"}}[2m]))\n"
    )


def _karpenter_nodepool_yaml(cluster_name: str = "eks-prod") -> str:
    return (
        f"apiVersion: karpenter.sh/v1\n"
        f"kind: NodePool\n"
        f"metadata:\n"
        f"  name: {cluster_name}-general\n"
        f"spec:\n"
        f"  disruption:\n"
        f"    consolidationPolicy: WhenEmptyOrUnderutilized\n"
        f"    consolidateAfter: 30s\n"
        f"  template:\n"
        f"    spec:\n"
        f"      requirements:\n"
        f"        - key: kubernetes.io/arch\n"
        f"          operator: In\n"
        f"          values: [\"arm64\", \"amd64\"]\n"
        f"        - key: karpenter.sh/capacity-type\n"
        f"          operator: In\n"
        f"          values: [\"spot\", \"on-demand\"]\n"
        f"        - key: karpenter.k8s.aws/instance-category\n"
        f"          operator: In\n"
        f"          values: [\"c\", \"m\", \"r\"]\n"
    )


class AutoscalingOptimizer:
    """Identifies over-floored minSize/minReplicas, scale-to-zero/serverless candidates, and Karpenter consolidation."""

    @staticmethod
    def analyze(inventory: Dict[str, Any], k8s_workloads: List[Dict[str, Any]] = None) -> List[Dict[str, Any]]:
        findings: List[Dict[str, Any]] = []
        k8s_workloads = k8s_workloads if k8s_workloads is not None else inventory.get("k8s_workloads", [])

        # 1. AWS Auto Scaling Groups — trough-aware floor audit
        for asg in inventory.get("autoscaling_groups", []):
            asg_name = asg.get("asg_name", "unknown-asg")
            min_size = int(asg.get("min_size", 0))
            max_size = int(asg.get("max_size", min_size))
            desired = int(asg.get("desired_capacity", min_size))
            unit_cost = float(asg.get("node_monthly_cost", 70.0))
            env = str((asg.get("tags") or {}).get("Environment") or (asg.get("tags") or {}).get("env") or "production").lower()
            is_nonprod = env in DEFAULT_NONPROD_ENVS
            trough_p95_cpu = float(asg.get("trough_p95_cpu", 0.0))
            has_policy = bool(asg.get("scaling_policies"))

            ha_floor = 0 if is_nonprod else 2
            if min_size > ha_floor and (trough_p95_cpu < 25.0 or not has_policy):
                # Estimate required nodes from trough demand at 65% target CPU
                demand_nodes = math.ceil((min_size * max(trough_p95_cpu, 1.0)) / 65.0) if trough_p95_cpu > 0 else ha_floor
                rec_min = max(ha_floor, min(min_size - 1, demand_nodes))
                if rec_min < min_size:
                    saved_nodes = min_size - rec_min
                    # Off-peak trough accounts for ~60% of week
                    savings = round(saved_nodes * unit_cost * 0.60, 2)
                    findings.append({
                        "id": f"autoscale-asg-floor-{asg_name}",
                        "resource_id": asg_name,
                        "resource_type": "Auto Scaling Group",
                        "category": "Autoscaling & Floors",
                        "type": "Trough-Aware MinSize Audit",
                        "title": f"Lower ASG '{asg_name}' MinSize from {min_size} to {rec_min} (trough p95 CPU {trough_p95_cpu:.1f}%)",
                        "description": (
                            f"ASG runs MinSize={min_size} / MaxSize={max_size} (Desired={desired}) "
                            f"with off-peak trough p95 CPU at {trough_p95_cpu:.1f}%. Lowering the 24/7 floor "
                            f"to {rec_min} eliminates idle 'just-in-case' capacity while keeping MaxSize={max_size}."
                        ),
                        "current_monthly_cost": round(min_size * unit_cost, 2),
                        "monthly_savings": savings,
                        "savings": savings,
                        "current_min": min_size,
                        "recommended_min": rec_min,
                        "effort": "Low",
                        "action": "lower_min_floor_pr",
                        "action_type": "lower_min_floor_pr",
                        "severity": "HIGH",
                        "risk": "LOW",
                    })

            if not has_policy and max_size > 1:
                findings.append({
                    "id": f"autoscale-asg-policy-{asg_name}",
                    "resource_id": asg_name,
                    "resource_type": "Auto Scaling Group",
                    "category": "Autoscaling & Floors",
                    "type": "Missing Target Tracking Policy",
                    "title": f"Attach Target-Tracking Scaling Policy to ASG '{asg_name}'",
                    "description": "ASG has MaxSize > 1 without dynamic scaling policies, causing static over-provisioning.",
                    "monthly_savings": round(unit_cost * 0.25 * max(1, desired), 2),
                    "savings": round(unit_cost * 0.25 * max(1, desired), 2),
                    "effort": "Low",
                    "action": "add_asg_scaling_policy_pr",
                    "action_type": "add_asg_scaling_policy_pr",
                    "severity": "MEDIUM",
                    "risk": "LOW",
                })

        # 2. Bursty / internal EC2 workloads -> serverless or scale-to-zero candidates
        for node in inventory.get("nodes", []):
            if node.get("state") != "running":
                continue
            metrics = node.get("metrics") or {}
            p50 = metrics.get("cpu_utilization_p50")
            p99 = metrics.get("cpu_utilization_p99")
            duty = metrics.get("duty_cycle_pct")
            cost = float(node.get("cost", 30.0))
            rid = node.get("instance_id", "unknown")
            tags = {str(k).lower(): str(v).lower() for k, v in (node.get("tags") or {}).items()}
            is_internal = tags.get("visibility") == "internal" or any(
                kw in str(node.get("name", "")).lower() for kw in ("internal", "batch", "cron", "preview", "webhook")
            )
            bursty = p50 is not None and p99 is not None and float(p50) > 0 and float(p50) < 10.0 and (float(p99) / max(float(p50), 0.5)) >= 4.0
            low_duty = duty is not None and float(duty) < 20.0
            if (bursty or low_duty) and (is_internal or cost >= 20.0):
                savings = round(cost * 0.65, 2)
                findings.append({
                    "id": f"autoscale-serverless-{rid}",
                    "resource_id": rid,
                    "resource_type": "EC2 Instance",
                    "category": "Serverless & Scale-to-Zero",
                    "type": "Bursty / Scale-to-Zero Candidate",
                    "title": f"Move bursty/internal workload '{node.get('name', rid)}' to Lambda / Fargate Scale-to-Zero",
                    "description": (
                        f"Workload exhibits sporadic bursts (p50={p50}%, p99={p99}%) and/or low duty cycle ({duty}%). "
                        "Migrating to AWS Lambda, Fargate Spot, or KEDA scale-to-zero eliminates idle 24/7 compute."
                    ),
                    "current_monthly_cost": cost,
                    "monthly_savings": savings,
                    "savings": savings,
                    "effort": "Architectural",
                    "action": "migrate_serverless_pr",
                    "action_type": "migrate_serverless_pr",
                    "severity": "MEDIUM",
                    "risk": "LOW",
                })

        # 3. Kubernetes HPAs, KEDA scale-to-zero & Karpenter consolidation
        for hpa in inventory.get("k8s_hpas", []):
            name = hpa.get("name", "unknown")
            ns = hpa.get("namespace", "default")
            min_rep = int(hpa.get("min_replicas", 1))
            max_rep = int(hpa.get("max_replicas", min_rep))
            trough_rep = float(hpa.get("trough_p95_replicas", min_rep))
            is_nonprod = ns.lower() in DEFAULT_NONPROD_ENVS or ns.lower().startswith("preview-")
            has_keda = bool(hpa.get("has_keda", False))
            target_floor = 0 if (is_nonprod and trough_rep <= 0.1) else (1 if is_nonprod else 2)
            pod_monthly = float(hpa.get("pod_monthly_cost", 32.0))

            if min_rep > target_floor and trough_rep <= target_floor + 0.25:
                saved_pods = min_rep - target_floor
                savings = round(saved_pods * pod_monthly * 0.60, 2)
                yaml_manifest = _keda_http_scaled_object_yaml(ns, name, min_replicas=target_floor, max_replicas=max_rep) if target_floor == 0 and not has_keda else ""
                findings.append({
                    "id": f"autoscale-hpa-floor-{ns}-{name}",
                    "resource_id": f"{ns}/{name}",
                    "resource_type": "Kubernetes HPA",
                    "category": "Autoscaling & Floors",
                    "type": "Scale-to-Zero (KEDA)" if target_floor == 0 else "HPA Floor Audit",
                    "title": f"Lower HPA {ns}/{name} minReplicas from {min_rep} to {target_floor}",
                    "description": (
                        f"HPA holds minReplicas={min_rep} (max={max_rep}) despite off-peak trough demand p95={trough_rep:.1f} replicas."
                        + (" Recommend KEDA ScaledObject for HTTP/queue scale-to-zero." if target_floor == 0 else "")
                    ),
                    "current_monthly_cost": round(min_rep * pod_monthly, 2),
                    "monthly_savings": savings,
                    "savings": savings,
                    "current_min": min_rep,
                    "recommended_min": target_floor,
                    "keda_yaml": yaml_manifest or None,
                    "effort": "Low",
                    "action": "lower_hpa_floor_pr",
                    "action_type": "lower_hpa_floor_pr",
                    "severity": "HIGH",
                    "risk": "LOW",
                })

        for cl in inventory.get("k8s_clusters", []):
            cname = cl.get("cluster_name", "eks-cluster")
            uses_karpenter = bool(cl.get("uses_karpenter", False))
            bin_pack = float(cl.get("node_cpu_allocated_pct", 100.0))
            monthly_node_cost = float(cl.get("monthly_node_cost", 0.0))
            if not uses_karpenter and bin_pack < 50.0 and monthly_node_cost > 0:
                savings = round(monthly_node_cost * 0.30, 2)
                findings.append({
                    "id": f"autoscale-karpenter-{cname}",
                    "resource_id": cname,
                    "resource_type": "Kubernetes Cluster",
                    "category": "Autoscaling & Floors",
                    "type": "Karpenter Consolidation",
                    "title": f"Adopt Karpenter Consolidation on '{cname}' (bin-packing {bin_pack:.0f}%)",
                    "description": (
                        f"Cluster runs static/Cluster Autoscaler nodes at {bin_pack:.0f}% allocated CPU. "
                        "Migrating to Karpenter with WhenEmptyOrUnderutilized + Spot/Graviton saves ~30%."
                    ),
                    "current_monthly_cost": monthly_node_cost,
                    "monthly_savings": savings,
                    "savings": savings,
                    "karpenter_yaml": _karpenter_nodepool_yaml(cname),
                    "effort": "Medium",
                    "action": "adopt_karpenter_pr",
                    "action_type": "adopt_karpenter_pr",
                    "severity": "HIGH",
                    "risk": "LOW",
                })

        # 4. Also audit non-prod K8s workloads for scale-to-zero candidates directly
        for wk in (k8s_workloads or []):
            ns = str(wk.get("namespace", "")).lower()
            replicas = int(wk.get("replicas", 0))
            req_cpu = float(wk.get("requested_cpu_cores", 0.0))
            ut_cpu = float(wk.get("utilized_cpu_cores", 0.0))
            if ns in DEFAULT_NONPROD_ENVS and replicas > 1 and req_cpu > 0 and (ut_cpu / req_cpu) < 0.15:
                est_savings = round((replicas - 1) * req_cpu * 23.08 * 0.70, 2)
                if est_savings > 1.0:
                    wname = wk.get("workload", "app")
                    findings.append({
                        "id": f"autoscale-k8s-nonprod-floor-{ns}-{wname}",
                        "resource_id": f"{ns}/{wname}",
                        "resource_type": "Kubernetes Deployment",
                        "category": "Autoscaling & Floors",
                        "type": "Non-Prod Replica Floor Audit",
                        "title": f"Reduce {ns}/{wname} idle replica floor from {replicas} to 1 (or KEDA 0)",
                        "description": f"Non-production workload runs {replicas} replicas at {(ut_cpu/req_cpu)*100:.1f}% CPU utilization.",
                        "monthly_savings": est_savings,
                        "savings": est_savings,
                        "keda_yaml": _keda_http_scaled_object_yaml(ns, wname, min_replicas=0, max_replicas=max(replicas, 3)),
                        "effort": "Low",
                        "action": "lower_hpa_floor_pr",
                        "action_type": "lower_hpa_floor_pr",
                        "severity": "MEDIUM",
                        "risk": "LOW",
                    })

        total_floor_savings = round(sum(f["monthly_savings"] for f in findings), 2)
        if AUTOSCALING_FLOOR_SAVINGS_USD is not None:
            try:
                AUTOSCALING_FLOOR_SAVINGS_USD.set(total_floor_savings)
            except Exception:
                pass

        return sorted(findings, key=lambda x: x["monthly_savings"], reverse=True)

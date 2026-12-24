"""
CloudPulse Autoscaling & Cluster Floor Collector (Phase 4)
Discovers AWS Auto Scaling Groups, ECS Services, EKS Managed Nodegroups,
and Kubernetes HPA / KEDA / Karpenter NodePools.
"""

import json
import logging
import os
import shutil
import subprocess
from typing import Any, Dict, List, Optional

try:
    from collectors.base import AWSBaseCollector
except ImportError:
    from backend.collectors.base import AWSBaseCollector

logger = logging.getLogger("finops.collectors.autoscaling")


class AutoscalingCollector(AWSBaseCollector):
    """Collects autoscaling floors and scaling policies across AWS & Kubernetes."""

    def collect(self) -> Dict[str, Any]:
        asgs = self.collect_asgs()
        ecs_services = self.collect_ecs_services()
        eks_nodegroups = self.collect_eks_nodegroups()
        k8s_hpas = self.collect_k8s_hpas()
        return {
            "autoscaling_groups": asgs,
            "ecs_services": ecs_services,
            "eks_nodegroups": eks_nodegroups,
            "k8s_hpas": k8s_hpas,
        }

    def collect_asgs(self) -> List[Dict[str, Any]]:
        raw = self.paginate("autoscaling", "describe_auto_scaling_groups", "AutoScalingGroups")
        policies_resp = self.call("autoscaling", "describe_policies", default={})
        pol_by_asg: Dict[str, List[str]] = {}
        for pol in (policies_resp.get("ScalingPolicies", []) if isinstance(policies_resp, dict) else []):
            asg_name = pol.get("AutoScalingGroupName", "")
            pol_by_asg.setdefault(asg_name, []).append(pol.get("PolicyType", "SimpleScaling"))

        out: List[Dict[str, Any]] = []
        for grp in raw:
            name = grp.get("AutoScalingGroupName", "")
            tags = {t.get("Key", ""): t.get("Value", "") for t in grp.get("Tags", []) if t.get("Key")}
            out.append({
                "asg_name": name,
                "min_size": int(grp.get("MinSize", 0)),
                "max_size": int(grp.get("MaxSize", 0)),
                "desired_capacity": int(grp.get("DesiredCapacity", 0)),
                "instances_count": len(grp.get("Instances", [])),
                "scaling_policies": pol_by_asg.get(name, []),
                "tags": tags,
                "region": self.region,
            })
        return out

    def collect_ecs_services(self) -> List[Dict[str, Any]]:
        clusters_resp = self.call("ecs", "list_clusters", default={})
        cluster_arns = clusters_resp.get("clusterArns", []) if isinstance(clusters_resp, dict) else []
        out: List[Dict[str, Any]] = []
        for c_arn in cluster_arns:
            c_name = c_arn.split("/")[-1]
            svc_list = self.call("ecs", "list_services", call_kwargs={"cluster": c_arn}, default={})
            svc_arns = svc_list.get("serviceArns", []) if isinstance(svc_list, dict) else []
            for idx in range(0, len(svc_arns), 10):
                batch = svc_arns[idx:idx + 10]
                desc = self.call(
                    "ecs",
                    "describe_services",
                    call_kwargs={"cluster": c_arn, "services": batch, "include": ["TAGS"]},
                    default={},
                )
                for svc in (desc.get("services", []) if isinstance(desc, dict) else []):
                    tags = {t.get("key", ""): t.get("value", "") for t in svc.get("tags", []) if t.get("key")}
                    out.append({
                        "cluster": c_name,
                        "service_name": svc.get("serviceName"),
                        "desired_count": int(svc.get("desiredCount", 0)),
                        "running_count": int(svc.get("runningCount", 0)),
                        "launch_type": svc.get("launchType", "FARGATE"),
                        "tags": tags,
                        "region": self.region,
                    })
        return out

    def collect_eks_nodegroups(self) -> List[Dict[str, Any]]:
        clusters_resp = self.call("eks", "list_clusters", default={})
        clusters = clusters_resp.get("clusters", []) if isinstance(clusters_resp, dict) else []
        out: List[Dict[str, Any]] = []
        for cname in clusters:
            ng_resp = self.call("eks", "list_nodegroups", call_kwargs={"clusterName": cname}, default={})
            for ng_name in (ng_resp.get("nodegroups", []) if isinstance(ng_resp, dict) else []):
                desc = self.call(
                    "eks",
                    "describe_nodegroup",
                    call_kwargs={"clusterName": cname, "nodegroupName": ng_name},
                    default={},
                )
                ng = desc.get("nodegroup", {}) if isinstance(desc, dict) else {}
                out.append({
                    "cluster_name": cname,
                    "nodegroup_name": ng_name,
                    "scaling_config": ng.get("scalingConfig", {}),
                    "capacity_type": ng.get("capacityType", "ON_DEMAND"),
                    "instance_types": ng.get("instanceTypes", []),
                    "tags": ng.get("tags", {}),
                    "region": self.region,
                })
        return out

    @staticmethod
    def collect_k8s_hpas() -> List[Dict[str, Any]]:
        """Queries live cluster HPAs via kubectl if available."""
        if os.getenv("RENDER", "").strip().lower() in ("true", "1", "yes"):
            return []
        kubectl_bin = shutil.which("kubectl")
        if not kubectl_bin:
            return []
        try:
            proc = subprocess.run(
                [kubectl_bin, "get", "hpa", "-A", "-o", "json"],
                capture_output=True, text=True, timeout=5.0,
            )
            if proc.returncode != 0:
                return []
            data = json.loads(proc.stdout)
            out = []
            for item in data.get("items", []):
                meta = item.get("metadata", {})
                spec = item.get("spec", {})
                status = item.get("status", {})
                out.append({
                    "namespace": meta.get("namespace", "default"),
                    "name": meta.get("name", "unknown"),
                    "min_replicas": int(spec.get("minReplicas", 1)),
                    "max_replicas": int(spec.get("maxReplicas", 1)),
                    "current_replicas": int(status.get("currentReplicas", 0)),
                    "desired_replicas": int(status.get("desiredReplicas", 0)),
                })
            return out
        except Exception:
            return []

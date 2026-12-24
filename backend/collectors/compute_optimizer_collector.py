"""
CloudPulse AWS Compute Optimizer Collector (Phase 3)
Retrieves native ML-driven rightsizing recommendations for EC2, ASGs, EBS, RDS, and ECS.
Degrades gracefully when Compute Optimizer opt-in or IAM permissions are unavailable.
"""

import logging
from typing import Any, Dict, List, Optional

try:
    from collectors.base import AWSBaseCollector
except ImportError:
    from backend.collectors.base import AWSBaseCollector

logger = logging.getLogger("finops.collectors.compute_optimizer")


class ComputeOptimizerCollector(AWSBaseCollector):
    """Collects AWS Compute Optimizer findings across compute, storage, database, and container tiers."""

    def collect(self, max_results: int = 100) -> Dict[str, Any]:
        status = self.get_enrollment_status()
        if status.get("status") != "Active":
            return {
                "enrollment_status": status.get("status", "Inactive"),
                "ec2_recommendations": {},
                "asg_recommendations": {},
                "ebs_recommendations": {},
                "rds_recommendations": {},
                "ecs_recommendations": {},
                "note": status.get("reason", "AWS Compute Optimizer is not active in this account."),
            }

        return {
            "enrollment_status": "Active",
            "ec2_recommendations": self.collect_ec2_recommendations(max_results=max_results),
            "asg_recommendations": self.collect_asg_recommendations(max_results=max_results),
            "ebs_recommendations": self.collect_ebs_recommendations(max_results=max_results),
            "rds_recommendations": self.collect_rds_recommendations(max_results=max_results),
            "ecs_recommendations": self.collect_ecs_recommendations(max_results=max_results),
        }

    def get_enrollment_status(self) -> Dict[str, Any]:
        resp = self.call("compute-optimizer", "get_enrollment_status", default=None)
        if not isinstance(resp, dict) or not resp:
            return {"status": "Unavailable", "reason": "Permission denied or service unavailable"}
        return {
            "status": resp.get("status", "Inactive"),
            "reason": resp.get("statusReason", ""),
        }

    def collect_ec2_recommendations(self, max_results: int = 100) -> Dict[str, Dict[str, Any]]:
        resp = self.call(
            "compute-optimizer",
            "get_ec2_instance_recommendations",
            call_kwargs={"maxResults": min(max_results, 100)},
            default={},
        )
        out: Dict[str, Dict[str, Any]] = {}
        for rec in (resp.get("instanceRecommendations", []) if isinstance(resp, dict) else []):
            arn = rec.get("instanceArn", "")
            inst_id = arn.split("/")[-1] if "/" in arn else arn
            options = []
            for opt in rec.get("recommendationOptions", [])[:3]:
                savings_opp = opt.get("savingsOpportunity") or {}
                est = (savings_opp.get("estimatedMonthlySavings") or {}).get("value", 0.0)
                options.append({
                    "instance_type": opt.get("instanceType"),
                    "performance_risk": float(opt.get("performanceRisk", 0.0)),
                    "estimated_monthly_savings": round(float(est or 0.0), 2),
                    "savings_pct": round(float(savings_opp.get("savingsOpportunityPercentage", 0.0) or 0.0), 1),
                    "migration_effort": opt.get("migrationEffort", "Low"),
                })
            if inst_id:
                out[inst_id] = {
                    "finding": rec.get("finding"),
                    "finding_reason_codes": rec.get("findingReasonCodes", []),
                    "current_instance_type": rec.get("currentInstanceType"),
                    "lookback_days": rec.get("lookBackPeriodInDays", 14),
                    "options": options,
                }
        return out

    def collect_asg_recommendations(self, max_results: int = 100) -> Dict[str, Dict[str, Any]]:
        resp = self.call(
            "compute-optimizer",
            "get_auto_scaling_group_recommendations",
            call_kwargs={"maxResults": min(max_results, 100)},
            default={},
        )
        out: Dict[str, Dict[str, Any]] = {}
        for rec in (resp.get("autoScalingGroupRecommendations", []) if isinstance(resp, dict) else []):
            name = rec.get("autoScalingGroupName", "")
            if not name:
                continue
            cur = rec.get("currentConfiguration") or {}
            opts = [
                {
                    "instance_type": (o.get("configuration") or {}).get("instanceType"),
                    "desired_capacity": (o.get("configuration") or {}).get("desiredCapacity"),
                    "min_size": (o.get("configuration") or {}).get("minSize"),
                    "max_size": (o.get("configuration") or {}).get("maxSize"),
                    "performance_risk": float(o.get("performanceRisk", 0.0)),
                }
                for o in rec.get("recommendationOptions", [])[:2]
            ]
            out[name] = {
                "finding": rec.get("finding"),
                "current_config": cur,
                "options": opts,
            }
        return out

    def collect_ebs_recommendations(self, max_results: int = 100) -> Dict[str, Dict[str, Any]]:
        resp = self.call(
            "compute-optimizer",
            "get_ebs_volume_recommendations",
            call_kwargs={"maxResults": min(max_results, 100)},
            default={},
        )
        out: Dict[str, Dict[str, Any]] = {}
        for rec in (resp.get("volumeRecommendations", []) if isinstance(resp, dict) else []):
            arn = rec.get("volumeArn", "")
            vol_id = arn.split("/")[-1] if "/" in arn else arn
            if vol_id:
                out[vol_id] = {
                    "finding": rec.get("finding"),
                    "current_config": rec.get("currentConfiguration") or {},
                    "options": rec.get("volumeRecommendationOptions", [])[:2],
                }
        return out

    def collect_rds_recommendations(self, max_results: int = 100) -> Dict[str, Dict[str, Any]]:
        resp = self.call(
            "compute-optimizer",
            "get_rds_database_recommendations",
            call_kwargs={"maxResults": min(max_results, 100)},
            default={},
        )
        out: Dict[str, Dict[str, Any]] = {}
        for rec in (resp.get("rdsDBRecommendations", []) if isinstance(resp, dict) else []):
            arn = rec.get("resourceArn", "")
            db_id = arn.split(":")[-1] if ":" in arn else arn
            if db_id:
                out[db_id] = {
                    "instance_finding": rec.get("instanceFinding"),
                    "storage_finding": rec.get("storageFinding"),
                    "options": rec.get("instanceRecommendationOptions", [])[:2],
                }
        return out

    def collect_ecs_recommendations(self, max_results: int = 100) -> Dict[str, Dict[str, Any]]:
        resp = self.call(
            "compute-optimizer",
            "get_ecs_service_recommendations",
            call_kwargs={"maxResults": min(max_results, 100)},
            default={},
        )
        out: Dict[str, Dict[str, Any]] = {}
        for rec in (resp.get("ecsServiceRecommendations", []) if isinstance(resp, dict) else []):
            arn = rec.get("serviceArn", "")
            svc_id = arn.split("/")[-1] if "/" in arn else arn
            if svc_id:
                out[svc_id] = {
                    "finding": rec.get("finding"),
                    "current_config": rec.get("currentServiceConfiguration") or {},
                    "options": rec.get("serviceRecommendationOptions", [])[:2],
                }
        return out

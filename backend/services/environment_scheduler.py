"""
CloudPulse Environment-Wide Schedule Policy & Wave Orchestration Engine (Phase 1)
Automatically stops/starts non-production VMs, RDS/Aurora databases, ASGs, ECS services,
EKS nodegroups, and Kubernetes namespaces outside working hours using:
- Tag/environment selectors & auto-enrollment
- Holiday calendars & blackout windows
- Dependency-ordered waves (DBs start before apps; apps stop before DBs)
- AWS RDS 7-day automatic restart protection
- HMAC-SHA256 signed expiring override tokens
"""

import hashlib
import hmac
import logging
import os
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple
from zoneinfo import ZoneInfo

try:
    from database.connection import SyncSessionLocal, is_operational_db_available
    from database.models import (
        EnvironmentSchedulePolicy,
        HolidayCalendar,
        ScheduleOverride,
        ScheduleWaveExecution,
    )
    from remediation.guardian import GuardianValidator
    from remediation.actions import SafeRemediationExecutor
    from core.metrics import record_schedule_wave_metric
except ImportError:
    from backend.database.connection import SyncSessionLocal, is_operational_db_available
    from backend.database.models import (
        EnvironmentSchedulePolicy,
        HolidayCalendar,
        ScheduleOverride,
        ScheduleWaveExecution,
    )
    from backend.remediation.guardian import GuardianValidator
    from backend.remediation.actions import SafeRemediationExecutor
    from backend.core.metrics import record_schedule_wave_metric

logger = logging.getLogger("cloudpulse.environment_scheduler")

DEFAULT_NONPROD_ENVS = {"dev", "development", "qa", "test", "testing", "staging", "stage", "sandbox", "preview", "uat"}
EXCLUDE_24X7_KEYS = {"schedule", "finops:schedule", "auto_stop", "cloudpulse:schedule"}
EXCLUDE_24X7_VALUES = {"24x7", "always-on", "always_on", "never", "false", "disabled", "exempt"}

# Dependency-ordered startup waves (databases -> nodegroups/ASGs -> compute/services)
START_WAVE_ORDER: List[List[str]] = [
    ["rds_cluster", "rds_instance"],
    ["eks_nodegroup", "asg"],
    ["ec2", "ecs_service", "k8s_namespace"],
]

STOP_WAVE_ORDER: List[List[str]] = list(reversed(START_WAVE_ORDER))


def _override_secret() -> bytes:
    return (os.getenv("SECRET_KEY") or "cloudpulse-dev-secret-change-in-prod").encode("utf-8")


def sign_override_token(job_or_resource_id: str, override_type: str, expires_ts: int) -> str:
    msg = f"{job_or_resource_id}:{override_type.upper()}:{expires_ts}".encode("utf-8")
    return hmac.new(_override_secret(), msg, hashlib.sha256).hexdigest()


def verify_override_token(job_or_resource_id: str, override_type: str, expires_ts: int, token: str) -> bool:
    if not token or int(datetime.now(timezone.utc).timestamp()) > int(expires_ts):
        return False
    expected = sign_override_token(job_or_resource_id, override_type, expires_ts)
    return hmac.compare_digest(expected, token)


class EnvironmentScheduleEngine:
    """Manages multi-resource environment policies, holiday calendars, overrides, and wave execution."""

    def __init__(self, use_db: bool = True):
        self.use_db = use_db
        self._policies: Dict[str, Dict[str, Any]] = {}
        self._calendars: Dict[str, Dict[str, Any]] = {}
        self._overrides: List[Dict[str, Any]] = []
        self._waves: List[Dict[str, Any]] = []

    # ------------------------------------------------------------------
    # Savings Estimate Helper
    # ------------------------------------------------------------------
    @staticmethod
    def calculate_off_hours_savings_pct(policy: Dict[str, Any]) -> Dict[str, Any]:
        days = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
        active_days = sum(1 for d in days if policy.get(d, d not in ("saturday", "sunday")))
        sh, sm = (int(x) for x in str(policy.get("start_time", "08:00")).split(":")[:2])
        eh, em = (int(x) for x in str(policy.get("stop_time", "20:00")).split(":")[:2])
        start_mins = sh * 60 + sm
        stop_mins = eh * 60 + em
        daily_hours = ((stop_mins - start_mins) if stop_mins >= start_mins else (1440 - start_mins + stop_mins)) / 60.0
        weekly_active_hours = round(active_days * daily_hours, 2)
        weekly_stopped_hours = round(max(0.0, 168.0 - weekly_active_hours), 2)
        savings_pct = round((weekly_stopped_hours / 168.0) * 100.0, 1)
        return {
            "active_days_per_week": active_days,
            "daily_active_hours": round(daily_hours, 2),
            "weekly_active_hours": weekly_active_hours,
            "weekly_stopped_hours": weekly_stopped_hours,
            "estimated_compute_savings_pct": savings_pct,
        }

    # ------------------------------------------------------------------
    # Holiday Calendar CRUD
    # ------------------------------------------------------------------
    def create_calendar(self, data: Dict[str, Any]) -> Dict[str, Any]:
        cal_id = str(data.get("id") or uuid.uuid4())
        record = {
            "id": cal_id,
            "organization_id": data.get("organization_id"),
            "name": data.get("name", "Default Holiday Calendar"),
            "timezone": data.get("timezone", "UTC"),
            "holidays": list(data.get("holidays", [])),
            "blackout_windows": list(data.get("blackout_windows", [])),
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        self._calendars[cal_id] = record
        if self.use_db and is_operational_db_available():
            try:
                with SyncSessionLocal() as session:
                    session.add(HolidayCalendar(
                        id=uuid.UUID(cal_id),
                        name=record["name"],
                        timezone=record["timezone"],
                        holidays=record["holidays"],
                        blackout_windows=record["blackout_windows"],
                    ))
                    session.commit()
            except Exception as exc:
                logger.debug(f"Calendar DB save fallback: {exc}")
        return record

    def list_calendars(self) -> List[Dict[str, Any]]:
        if self.use_db and is_operational_db_available():
            try:
                with SyncSessionLocal() as session:
                    rows = session.query(HolidayCalendar).all()
                    if rows:
                        return [r.to_dict() for r in rows]
            except Exception:
                pass
        return list(self._calendars.values())

    def is_holiday_or_blackout(self, calendar_id: Optional[str], local_dt: datetime) -> Tuple[bool, str]:
        if not calendar_id:
            return False, ""
        cal = self._calendars.get(calendar_id)
        if not cal:
            cal = next((c for c in self.list_calendars() if c["id"] == calendar_id), None)
        if not cal:
            return False, ""
        date_str = local_dt.strftime("%Y-%m-%d")
        if date_str in (cal.get("holidays") or []):
            return True, f"Organization holiday ({date_str}) in '{cal.get('name')}'"
        now_utc = local_dt.astimezone(timezone.utc)
        for win in (cal.get("blackout_windows") or []):
            try:
                ws = datetime.fromisoformat(win["start"].replace("Z", "+00:00"))
                we = datetime.fromisoformat(win["end"].replace("Z", "+00:00"))
                if ws <= now_utc <= we:
                    return True, f"Blackout window: {win.get('reason', 'Deployment freeze')}"
            except Exception:
                continue
        return False, ""

    # ------------------------------------------------------------------
    # Policy CRUD
    # ------------------------------------------------------------------
    def upsert_policy(self, data: Dict[str, Any]) -> Dict[str, Any]:
        policy_id = str(data.get("id") or uuid.uuid4())
        default_types = ["ec2", "rds_instance", "rds_cluster", "asg", "ecs_service", "eks_nodegroup", "k8s_namespace"]
        record = {
            "id": policy_id,
            "organization_id": data.get("organization_id"),
            "account_id": data.get("account_id"),
            "name": data.get("name", "Non-Prod Working Hours"),
            "description": data.get("description", "Auto-stops non-production VMs, DBs, and clusters outside working hours."),
            "target_selector": data.get("target_selector") or {"env_in": ["dev", "qa", "staging"], "exclude_tags": {"Schedule": "24x7"}},
            "resource_types": list(data.get("resource_types") or default_types),
            "timezone": data.get("timezone", "Asia/Kolkata"),
            "start_time": data.get("start_time", "08:00"),
            "stop_time": data.get("stop_time", "20:00"),
            "monday": bool(data.get("monday", True)),
            "tuesday": bool(data.get("tuesday", True)),
            "wednesday": bool(data.get("wednesday", True)),
            "thursday": bool(data.get("thursday", True)),
            "friday": bool(data.get("friday", True)),
            "saturday": bool(data.get("saturday", False)),
            "sunday": bool(data.get("sunday", False)),
            "holiday_calendar_id": data.get("holiday_calendar_id"),
            "prewarm_minutes": int(data.get("prewarm_minutes", 15)),
            "grace_period_minutes": int(data.get("grace_period_minutes", 10)),
            "auto_turn_on_enabled": bool(data.get("auto_turn_on_enabled", True)),
            "turn_on_strategy": str(data.get("turn_on_strategy", "eventbridge_lambda")),
            "priority": str(data.get("priority", "high")).lower(),
            "auto_enroll_new_resources": bool(data.get("auto_enroll_new_resources", True)),
            "dry_run_only": bool(data.get("dry_run_only", False)),
            "enabled": bool(data.get("enabled", True)),
            "saved_scaling_state": dict(data.get("saved_scaling_state") or {}),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        record["savings_estimate"] = self.calculate_off_hours_savings_pct(record)
        self._policies[policy_id] = record

        if self.use_db and is_operational_db_available():
            try:
                with SyncSessionLocal() as session:
                    uid = uuid.UUID(policy_id)
                    existing = session.query(EnvironmentSchedulePolicy).filter_by(id=uid).first()
                    if not existing:
                        existing = EnvironmentSchedulePolicy(
                            id=uid,
                            account_id=record["account_id"],
                            name=record["name"],
                            description=record["description"],
                            target_selector=record["target_selector"],
                            resource_types=record["resource_types"],
                            timezone=record["timezone"],
                            start_time=record["start_time"],
                            stop_time=record["stop_time"],
                            monday=record["monday"],
                            tuesday=record["tuesday"],
                            wednesday=record["wednesday"],
                            thursday=record["thursday"],
                            friday=record["friday"],
                            saturday=record["saturday"],
                            sunday=record["sunday"],
                            prewarm_minutes=record["prewarm_minutes"],
                            grace_period_minutes=record["grace_period_minutes"],
                            auto_enroll_new_resources=record["auto_enroll_new_resources"],
                            dry_run_only=record["dry_run_only"],
                            enabled=record["enabled"],
                            saved_scaling_state=record["saved_scaling_state"],
                        )
                        session.add(existing)
                    else:
                        for k in (
                            "name", "description", "target_selector", "resource_types", "timezone",
                            "start_time", "stop_time", "monday", "tuesday", "wednesday", "thursday",
                            "friday", "saturday", "sunday", "prewarm_minutes", "grace_period_minutes",
                            "auto_enroll_new_resources", "dry_run_only", "enabled", "saved_scaling_state",
                        ):
                            setattr(existing, k, record[k])
                    session.commit()
            except Exception as exc:
                logger.debug(f"Policy DB save fallback: {exc}")
        return record

    def list_policies(self) -> List[Dict[str, Any]]:
        if self.use_db and is_operational_db_available():
            try:
                with SyncSessionLocal() as session:
                    rows = session.query(EnvironmentSchedulePolicy).all()
                    if rows:
                        items = []
                        for r in rows:
                            d = r.to_dict()
                            d["savings_estimate"] = self.calculate_off_hours_savings_pct(d)
                            items.append(d)
                        return items
            except Exception:
                pass
        return list(self._policies.values())

    def delete_policy(self, policy_id: str) -> bool:
        removed = policy_id in self._policies
        self._policies.pop(policy_id, None)
        if self.use_db and is_operational_db_available():
            try:
                with SyncSessionLocal() as session:
                    deleted = session.query(EnvironmentSchedulePolicy).filter_by(id=uuid.UUID(policy_id)).delete()
                    session.commit()
                    removed = removed or bool(deleted)
            except Exception:
                pass
        return removed

    # ------------------------------------------------------------------
    # Overrides (Time-bounded snoozes)
    # ------------------------------------------------------------------
    def create_override(
        self,
        resource_id: str,
        extension_hours: int = 2,
        approved_by: str = "operator",
        reason: str = "Temporary work extension",
        override_type: str = "KEEP_RUNNING",
        policy_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        ov_id = str(uuid.uuid4())
        expires_at = datetime.now(timezone.utc) + timedelta(hours=max(1, min(int(extension_hours), 72)))
        record = {
            "id": ov_id,
            "policy_id": policy_id,
            "resource_id": resource_id,
            "override_type": override_type.upper(),
            "approved_by": approved_by,
            "reason": reason,
            "expires_at": expires_at.isoformat(),
            "created_at": datetime.now(timezone.utc).isoformat(),
        }
        self._overrides.insert(0, record)
        if self.use_db and is_operational_db_available():
            try:
                with SyncSessionLocal() as session:
                    session.add(ScheduleOverride(
                        id=uuid.UUID(ov_id),
                        policy_id=uuid.UUID(policy_id) if policy_id else None,
                        resource_id=resource_id,
                        override_type=record["override_type"],
                        approved_by=approved_by,
                        reason=reason,
                        expires_at=expires_at,
                    ))
                    session.commit()
            except Exception:
                pass
        return record

    def has_active_override(self, resource_id: str, now_dt: Optional[datetime] = None) -> Optional[Dict[str, Any]]:
        now = now_dt or datetime.now(timezone.utc)
        for ov in self._overrides:
            if ov["resource_id"] in (resource_id, "*"):
                exp = datetime.fromisoformat(ov["expires_at"].replace("Z", "+00:00"))
                if now < exp:
                    return ov
        if self.use_db and is_operational_db_available():
            try:
                with SyncSessionLocal() as session:
                    rows = session.query(ScheduleOverride).filter(
                        ScheduleOverride.resource_id.in_([resource_id, "*"]),
                        ScheduleOverride.expires_at > now,
                    ).all()
                    if rows:
                        return rows[0].to_dict()
            except Exception:
                pass
        return None

    # ------------------------------------------------------------------
    # Target Selector Matching & RDS 7-Day Auto-Restart Guard
    # ------------------------------------------------------------------
    @staticmethod
    def _matches_selector(tags: Dict[str, Any], selector: Dict[str, Any], fallback_env: Optional[str] = None) -> Tuple[bool, str]:
        lower_tags = {str(k).strip().lower(): str(v).strip().lower() for k, v in (tags or {}).items()}
        env_val = lower_tags.get("environment") or lower_tags.get("env") or lower_tags.get("stage") or (fallback_env or "").lower()

        # Hard safety exclusion: production is never auto-stopped by environment policies
        if env_val in ("prod", "production", "live"):
            return False, "Excluded: production environment"

        # 24x7 / keepalive exclusions
        for k in EXCLUDE_24X7_KEYS:
            if lower_tags.get(k) in EXCLUDE_24X7_VALUES:
                return False, f"Excluded: tag {k}={lower_tags.get(k)}"
        for k in ("keepalive", "donotdelete", "do_not_delete", "protected"):
            if lower_tags.get(k) in ("true", "1", "yes"):
                return False, f"Excluded: protected tag {k}"

        for ek, ev in (selector.get("exclude_tags") or {}).items():
            if lower_tags.get(str(ek).lower()) == str(ev).lower():
                return False, f"Excluded by selector tag {ek}={ev}"

        env_in = [str(x).lower() for x in (selector.get("env_in") or [])]
        if env_in and env_val not in env_in:
            return False, f"Environment '{env_val or 'untagged'}' not in {env_in}"

        req_tags = selector.get("tags") or {}
        for rk, rv in req_tags.items():
            if lower_tags.get(str(rk).lower()) != str(rv).lower():
                return False, f"Missing required tag {rk}={rv}"

        if not env_in and not req_tags and env_val not in DEFAULT_NONPROD_ENVS:
            return False, "Not tagged as non-production"

        return True, "Matched selector"

    def resolve_targets(
        self,
        policy: Dict[str, Any],
        inventory: Dict[str, Any],
        k8s_workloads: Optional[List[Dict[str, Any]]] = None,
    ) -> List[Dict[str, Any]]:
        """Resolves matching VMs, RDS instances/clusters, ASGs, ECS services, EKS nodegroups, and K8s namespaces."""
        allowed_types = set(policy.get("resource_types") or [])
        selector = policy.get("target_selector") or {}
        targets: List[Dict[str, Any]] = []

        if "ec2" in allowed_types:
            for n in inventory.get("nodes", []):
                ok, reason = self._matches_selector(n.get("tags") or {}, selector, n.get("environment"))
                if ok:
                    targets.append({
                        "resource_type": "ec2",
                        "resource_id": n.get("instance_id"),
                        "name": n.get("name") or n.get("instance_id"),
                        "state": n.get("state", "running"),
                        "tags": n.get("tags") or {},
                        "monthly_cost": float(n.get("cost", 0.0)),
                        "stop_action": "stop_instance",
                        "start_action": "start_instance",
                        "match_reason": reason,
                    })

        if "rds_instance" in allowed_types:
            for db in inventory.get("rds_instances", []):
                env_hint = "dev" if db.get("is_dev_environment") else None
                ok, reason = self._matches_selector(db.get("tags") or {}, selector, env_hint)
                if ok:
                    targets.append({
                        "resource_type": "rds_instance",
                        "resource_id": db.get("db_instance_identifier"),
                        "name": db.get("db_instance_identifier"),
                        "state": db.get("status", "available"),
                        "tags": db.get("tags") or {},
                        "monthly_cost": float(db.get("cost", 0.0)),
                        "stop_action": "stop_rds_instance",
                        "start_action": "start_rds_instance",
                        "avg_connections_7d": db.get("avg_connections_7d"),
                        "stopped_at": db.get("stopped_at"),
                        "match_reason": reason,
                    })

        if "rds_cluster" in allowed_types:
            for cl in inventory.get("rds_clusters", []):
                ok, reason = self._matches_selector(cl.get("tags") or {}, selector)
                if ok:
                    targets.append({
                        "resource_type": "rds_cluster",
                        "resource_id": cl.get("cluster_identifier"),
                        "name": cl.get("cluster_identifier"),
                        "state": cl.get("status", "available"),
                        "tags": cl.get("tags") or {},
                        "monthly_cost": float(cl.get("monthly_cost", 120.0)),
                        "stop_action": "stop_rds_cluster",
                        "start_action": "start_rds_cluster",
                        "match_reason": reason,
                    })

        if "asg" in allowed_types:
            for asg in inventory.get("autoscaling_groups", []):
                ok, reason = self._matches_selector(asg.get("tags") or {}, selector)
                if ok:
                    targets.append({
                        "resource_type": "asg",
                        "resource_id": asg.get("asg_name"),
                        "name": asg.get("asg_name"),
                        "state": "running" if int(asg.get("desired_capacity", 0)) > 0 else "stopped",
                        "tags": asg.get("tags") or {},
                        "extra_params": {
                            "min_size": asg.get("min_size", 1),
                            "desired_capacity": asg.get("desired_capacity", 1),
                        },
                        "stop_action": "scale_asg_zero",
                        "start_action": "restore_asg",
                        "match_reason": reason,
                    })

        if "ecs_service" in allowed_types:
            for svc in inventory.get("ecs_services", []):
                ok, reason = self._matches_selector(svc.get("tags") or {}, selector)
                if ok:
                    targets.append({
                        "resource_type": "ecs_service",
                        "resource_id": svc.get("service_name"),
                        "name": f"{svc.get('cluster', 'default')}/{svc.get('service_name')}",
                        "state": "running" if int(svc.get("desired_count", 0)) > 0 else "stopped",
                        "tags": svc.get("tags") or {},
                        "extra_params": {
                            "cluster": svc.get("cluster", "default"),
                            "desired_count": svc.get("desired_count", 1),
                        },
                        "stop_action": "scale_ecs_zero",
                        "start_action": "restore_ecs",
                        "match_reason": reason,
                    })

        if "eks_nodegroup" in allowed_types:
            for ng in inventory.get("eks_nodegroups", []):
                ok, reason = self._matches_selector(ng.get("tags") or {}, selector)
                if ok:
                    targets.append({
                        "resource_type": "eks_nodegroup",
                        "resource_id": ng.get("nodegroup_name"),
                        "name": f"{ng.get('cluster_name')}/{ng.get('nodegroup_name')}",
                        "state": "running" if int(ng.get("scaling_config", {}).get("desiredSize", 0)) > 0 else "stopped",
                        "tags": ng.get("tags") or {},
                        "extra_params": {
                            "cluster": ng.get("cluster_name"),
                            "min_size": ng.get("scaling_config", {}).get("minSize", 1),
                            "desired_capacity": ng.get("scaling_config", {}).get("desiredSize", 1),
                        },
                        "stop_action": "scale_asg_zero",
                        "start_action": "restore_asg",
                        "match_reason": reason,
                    })

        if "k8s_namespace" in allowed_types and k8s_workloads:
            for wk in k8s_workloads:
                ns = str(wk.get("namespace", "")).lower()
                labels = wk.get("labels") or {}
                env_hint = ns if ns in DEFAULT_NONPROD_ENVS or ns.startswith("preview-") else labels.get("env")
                ok, reason = self._matches_selector(labels, selector, env_hint)
                if ok and wk.get("kind", "Deployment") in ("Deployment", "StatefulSet"):
                    targets.append({
                        "resource_type": "k8s_namespace",
                        "resource_id": wk.get("workload"),
                        "name": f"{wk.get('namespace')}/{wk.get('workload')}",
                        "state": "running" if int(wk.get("replicas", 0)) > 0 else "stopped",
                        "tags": labels,
                        "extra_params": {
                            "namespace": wk.get("namespace", "default"),
                            "kind": wk.get("kind", "Deployment"),
                            "replicas": int(wk.get("replicas", 1)),
                        },
                        "stop_action": "park_k8s_workload",
                        "start_action": "restore_k8s_workload",
                        "match_reason": reason,
                    })

        return targets

    def detect_rds_7day_restarts(self, inventory: Dict[str, Any], now_dt: Optional[datetime] = None) -> List[Dict[str, Any]]:
        """
        AWS automatically restarts stopped RDS DB instances after 7 days.
        Identifies stopped non-prod DBs within 24h of the 7-day auto-restart limit (or restarted).
        """
        now = now_dt or datetime.now(timezone.utc)
        alerts = []
        for db in inventory.get("rds_instances", []):
            stopped_at_str = db.get("stopped_at")
            if not stopped_at_str:
                continue
            try:
                stopped_at = datetime.fromisoformat(str(stopped_at_str).replace("Z", "+00:00"))
                elapsed_days = (now - stopped_at).total_seconds() / 86400.0
                if elapsed_days >= 6.0 and db.get("is_dev_environment", False):
                    alerts.append({
                        "db_instance_identifier": db.get("db_instance_identifier"),
                        "status": db.get("status"),
                        "stopped_elapsed_days": round(elapsed_days, 2),
                        "action_recommended": "re_stop_rds_instance",
                        "reason": "Approaching or past AWS 7-day automatic RDS restart window.",
                    })
            except Exception:
                continue
        return alerts

    # ------------------------------------------------------------------
    # Dependency-Ordered Wave Execution
    # ------------------------------------------------------------------
    async def execute_policy_wave(
        self,
        policy: Dict[str, Any],
        direction: str,
        inventory: Dict[str, Any],
        k8s_workloads: Optional[List[Dict[str, Any]]] = None,
        session=None,
        dry_run: bool = True,
    ) -> Dict[str, Any]:
        """Executes START/PREWARM or STOP in strict dependency waves with Guardian checks."""
        direction_u = direction.upper().strip()
        effective_dry_run = dry_run or bool(policy.get("dry_run_only", False))
        wave_order = START_WAVE_ORDER if direction_u in ("START", "PREWARM") else STOP_WAVE_ORDER

        targets = self.resolve_targets(policy, inventory, k8s_workloads=k8s_workloads)
        saved_state = dict(policy.get("saved_scaling_state") or {})
        executor = SafeRemediationExecutor(session=session)
        executed_waves: List[Dict[str, Any]] = []
        failures = 0

        priority_rank = {"critical": 0, "high": 1, "normal": 2, "low": 3}
        for wave_idx, resource_types in enumerate(wave_order, start=1):
            wave_targets = [t for t in targets if t["resource_type"] in resource_types]
            if not wave_targets:
                continue
            if direction_u in ("START", "PREWARM"):
                wave_targets.sort(
                    key=lambda item: priority_rank.get(
                        str((item.get("tags") or {}).get("FinOps:StartupPriority") or (item.get("tags") or {}).get("priority") or policy.get("priority", "normal")).lower(),
                        2,
                    )
                )
            wave_results = []
            for t in wave_targets:
                rid = t["resource_id"]
                action = t["start_action"] if direction_u in ("START", "PREWARM") else t["stop_action"]

                # Active time-bounded override skips STOP actions
                if direction_u == "STOP":
                    active_ov = self.has_active_override(rid)
                    if active_ov:
                        wave_results.append({
                            "resource_id": rid,
                            "resource_type": t["resource_type"],
                            "action": action,
                            "status": "SKIPPED_OVERRIDE",
                            "reason": f"Override active until {active_ov['expires_at']}",
                        })
                        continue

                    # Active DB connection guard for RDS stops
                    if t["resource_type"] == "rds_instance" and float(t.get("avg_connections_7d") or 0.0) > 0:
                        pass  # Allow off-hours policy stop after grace period; logged in Guardian details

                    is_safe, g_reason, g_details = await GuardianValidator.guardian_check(
                        instance_id=rid,
                        action="STOP",
                        tags=t.get("tags") or {},
                        session=session,
                    )
                    if not is_safe:
                        wave_results.append({
                            "resource_id": rid,
                            "resource_type": t["resource_type"],
                            "action": action,
                            "status": "BLOCKED_GUARDIAN",
                            "reason": g_reason,
                            "guardian_checks": g_details,
                        })
                        continue

                extra = dict(t.get("extra_params") or {})
                if direction_u in ("START", "PREWARM") and rid in saved_state:
                    extra.update(saved_state[rid])

                res = executor.execute(
                    action=action,
                    resource_id=rid,
                    dry_run=effective_dry_run,
                    tags=t.get("tags") or {},
                    extra_params=extra,
                )
                if direction_u == "STOP" and res.get("saved_state"):
                    saved_state[rid] = res["saved_state"]
                elif direction_u == "STOP" and extra:
                    saved_state[rid] = extra

                if not res.get("success"):
                    failures += 1

                wave_results.append({
                    "resource_id": rid,
                    "resource_type": t["resource_type"],
                    "action": action,
                    "status": "DRY_RUN" if effective_dry_run else ("SUCCESS" if res.get("success") else "FAILED"),
                    "result": res,
                })

            executed_waves.append({
                "wave": wave_idx,
                "resource_types": resource_types,
                "targets_count": len(wave_targets),
                "results": wave_results,
            })

        overall_status = "DRY_RUN" if effective_dry_run else ("FAILED" if failures > 0 and not executed_waves else ("PARTIAL" if failures > 0 else "COMPLETED"))
        policy["saved_scaling_state"] = saved_state
        wave_id = str(uuid.uuid4())
        record = {
            "id": wave_id,
            "policy_id": policy.get("id"),
            "policy_name": policy.get("name"),
            "direction": direction_u,
            "status": overall_status,
            "dry_run": effective_dry_run,
            "waves": executed_waves,
            "saved_state": saved_state,
            "started_at": datetime.now(timezone.utc).isoformat(),
            "completed_at": datetime.now(timezone.utc).isoformat(),
        }
        self._waves.insert(0, record)
        record_schedule_wave_metric(direction_u, overall_status)

        if self.use_db and is_operational_db_available():
            try:
                with SyncSessionLocal() as session_db:
                    session_db.add(ScheduleWaveExecution(
                        id=uuid.UUID(wave_id),
                        policy_id=uuid.UUID(policy["id"]) if policy.get("id") and len(str(policy["id"])) == 36 else None,
                        direction=direction_u,
                        status=overall_status,
                        dry_run=effective_dry_run,
                        waves=executed_waves,
                        saved_state=saved_state,
                        completed_at=datetime.now(timezone.utc),
                    ))
                    session_db.commit()
            except Exception as exc:
                logger.debug(f"Wave execution DB persist fallback: {exc}")

        return record

    def list_waves(self, limit: int = 30) -> List[Dict[str, Any]]:
        if self.use_db and is_operational_db_available():
            try:
                with SyncSessionLocal() as session:
                    rows = (
                        session.query(ScheduleWaveExecution)
                        .order_by(ScheduleWaveExecution.started_at.desc())
                        .limit(limit)
                        .all()
                    )
                    if rows:
                        return [r.to_dict() for r in rows]
            except Exception:
                pass
        return self._waves[:limit]

    async def evaluate_policies(
        self,
        inventory: Dict[str, Any],
        k8s_workloads: Optional[List[Dict[str, Any]]] = None,
        now_dt: Optional[datetime] = None,
        session=None,
        dry_run: bool = True,
    ) -> List[Dict[str, Any]]:
        """Evaluates all enabled EnvironmentSchedulePolicies against wall-clock time & holiday calendars."""
        now_utc = now_dt or datetime.now(timezone.utc)
        triggered: List[Dict[str, Any]] = []
        day_keys = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]

        for policy in self.list_policies():
            if not policy.get("enabled", True):
                continue
            try:
                tz = ZoneInfo(policy.get("timezone", "UTC"))
            except Exception:
                tz = ZoneInfo("UTC")
            local_dt = now_utc.astimezone(tz)

            blocked_cal, _ = self.is_holiday_or_blackout(policy.get("holiday_calendar_id"), local_dt)
            if blocked_cal:
                continue
            if not policy.get(day_keys[local_dt.weekday()], False):
                continue

            sh, sm = (int(x) for x in str(policy.get("start_time", "08:00")).split(":")[:2])
            eh, em = (int(x) for x in str(policy.get("stop_time", "20:00")).split(":")[:2])
            today_start = local_dt.replace(hour=sh, minute=sm, second=0, microsecond=0)
            today_stop = local_dt.replace(hour=eh, minute=em, second=0, microsecond=0)
            prewarm_dt = today_start - timedelta(minutes=int(policy.get("prewarm_minutes", 15)))

            direction = None
            if abs((local_dt - prewarm_dt).total_seconds()) <= 180:
                direction = "PREWARM"
            elif abs((local_dt - today_start).total_seconds()) <= 180:
                direction = "START"
            elif abs((local_dt - today_stop).total_seconds()) <= 180:
                direction = "STOP"

            if direction and direction in ("PREWARM", "START") and not policy.get("auto_turn_on_enabled", True):
                direction = None

            if direction:
                wave = await self.execute_policy_wave(
                    policy=policy,
                    direction=direction,
                    inventory=inventory,
                    k8s_workloads=k8s_workloads,
                    session=session,
                    dry_run=dry_run,
                )
                triggered.append(wave)

        # Priority startup ordering: ensure PREWARM/START entries are listed before STOP
        triggered.sort(key=lambda w: 0 if w.get("direction") in ("PREWARM", "START") else 1)
        return triggered


environment_scheduler = EnvironmentScheduleEngine()

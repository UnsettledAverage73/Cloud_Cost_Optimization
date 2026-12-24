"""
CloudPulse GPU Governance & Exception-Gating Engine (Phase 2)
Discovers expensive GPU / accelerator instances across AWS, Azure, GCP, and Kubernetes,
tracks utilization waste, and gates GPU families behind explicit time-bounded exceptions.
"""

import logging
import os
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

try:
    from database.connection import SyncSessionLocal, is_operational_db_available
    from database.models import GPUException
    from core.metrics import GPU_EXCEPTIONS_ACTIVE
except ImportError:
    from backend.database.connection import SyncSessionLocal, is_operational_db_available
    from backend.database.models import GPUException
    from backend.core.metrics import GPU_EXCEPTIONS_ACTIVE

logger = logging.getLogger("cloudpulse.gpu_governance")

# Expensive accelerator family prefixes & estimated On-Demand monthly USD costs (us-east-1, 730h)
GPU_INSTANCE_CATALOG: Dict[str, Dict[str, Any]] = {
    "p5.48xlarge": {"family": "p5", "accelerators": "8x H100", "monthly_usd": 71774.00, "tier": "restricted"},
    "p4d.24xlarge": {"family": "p4d", "accelerators": "8x A100", "monthly_usd": 23922.00, "tier": "restricted"},
    "p4de.24xlarge": {"family": "p4de", "accelerators": "8x A100 80GB", "monthly_usd": 29903.00, "tier": "restricted"},
    "p3.2xlarge": {"family": "p3", "accelerators": "1x V100", "monthly_usd": 2234.00, "tier": "restricted"},
    "p3.8xlarge": {"family": "p3", "accelerators": "4x V100", "monthly_usd": 8935.00, "tier": "restricted"},
    "g6.xlarge": {"family": "g6", "accelerators": "1x L4", "monthly_usd": 587.50, "tier": "gated"},
    "g6.12xlarge": {"family": "g6", "accelerators": "4x L4", "monthly_usd": 3359.00, "tier": "restricted"},
    "g5.xlarge": {"family": "g5", "accelerators": "1x A10G", "monthly_usd": 734.38, "tier": "gated"},
    "g5.2xlarge": {"family": "g5", "accelerators": "1x A10G", "monthly_usd": 884.76, "tier": "gated"},
    "g5.12xlarge": {"family": "g5", "accelerators": "4x A10G", "monthly_usd": 4140.56, "tier": "restricted"},
    "g4dn.xlarge": {"family": "g4dn", "accelerators": "1x T4", "monthly_usd": 384.00, "tier": "gated"},
    "g4dn.12xlarge": {"family": "g4dn", "accelerators": "4x T4", "monthly_usd": 2856.00, "tier": "restricted"},
    "inf2.xlarge": {"family": "inf2", "accelerators": "1x Inferentia2", "monthly_usd": 553.00, "tier": "gated"},
    "trn1.2xlarge": {"family": "trn1", "accelerators": "1x Trainium", "monthly_usd": 980.00, "tier": "restricted"},
}

RESTRICTED_GPU_PREFIXES = (
    "p5.", "p4d.", "p4de.", "p3.", "p3dn.", "g6.", "g5.", "g4dn.", "g4ad.",
    "inf2.", "trn1.", "standard_nc", "standard_nd", "a2-", "a3-", "g2-",
)


def is_gpu_instance_type(instance_type: Optional[str]) -> bool:
    it = (instance_type or "").strip().lower()
    return any(it.startswith(prefix) for prefix in RESTRICTED_GPU_PREFIXES)


def lookup_gpu_monthly_cost(instance_type: str) -> Optional[float]:
    it = (instance_type or "").strip().lower()
    entry = GPU_INSTANCE_CATALOG.get(it)
    return entry["monthly_usd"] if entry else (1200.0 if is_gpu_instance_type(it) else None)


class GPUGovernanceService:
    """Enforces explicit exception gating, TTL expiration, and idle checks for GPU workloads."""

    def __init__(self, use_db: bool = True):
        self.use_db = use_db
        self.enforcement_mode = os.getenv("GPU_ENFORCEMENT_MODE", "audit_only")  # audit_only | enforce
        self._exceptions: Dict[str, Dict[str, Any]] = {}

    def _sync_metrics(self):
        counts = {"pending": 0, "approved": 0, "rejected": 0, "expired": 0, "revoked": 0}
        for exc in self.list_exceptions():
            st = exc.get("status", "pending")
            counts[st] = counts.get(st, 0) + 1
        for st, val in counts.items():
            try:
                GPU_EXCEPTIONS_ACTIVE.labels(status=st).set(val)
            except Exception:
                pass

    def request_exception(
        self,
        resource_id_or_family: str,
        owner: str,
        justification: str,
        max_monthly_budget_usd: float = 1000.0,
        ttl_days: int = 14,
        provider: str = "aws",
        account_id: Optional[str] = None,
    ) -> Dict[str, Any]:
        exc_id = str(uuid.uuid4())
        expires_at = datetime.now(timezone.utc) + timedelta(days=max(1, min(int(ttl_days), 180)))
        record = {
            "id": exc_id,
            "account_id": account_id,
            "resource_id_or_family": resource_id_or_family.strip(),
            "provider": provider.lower(),
            "owner": owner,
            "justification": justification,
            "max_monthly_budget_usd": float(max_monthly_budget_usd),
            "status": "pending",
            "approved_by": None,
            "expires_at": expires_at.isoformat(),
            "created_at": datetime.now(timezone.utc).isoformat(),
            "updated_at": datetime.now(timezone.utc).isoformat(),
        }
        self._exceptions[exc_id] = record
        if self.use_db and is_operational_db_available():
            try:
                with SyncSessionLocal() as session:
                    session.add(GPUException(
                        id=uuid.UUID(exc_id),
                        account_id=account_id,
                        resource_id_or_family=record["resource_id_or_family"],
                        provider=record["provider"],
                        owner=owner,
                        justification=justification,
                        max_monthly_budget_usd=record["max_monthly_budget_usd"],
                        status="pending",
                        expires_at=expires_at,
                    ))
                    session.commit()
            except Exception as exc:
                logger.debug(f"GPUException DB save fallback: {exc}")
        self._sync_metrics()
        return record

    def _set_status(self, exception_id: str, new_status: str, approved_by: Optional[str] = None) -> Dict[str, Any]:
        now = datetime.now(timezone.utc).isoformat()
        rec = self._exceptions.get(exception_id)
        if rec:
            rec["status"] = new_status
            if approved_by:
                rec["approved_by"] = approved_by
            rec["updated_at"] = now

        if self.use_db and is_operational_db_available():
            try:
                with SyncSessionLocal() as session:
                    row = session.query(GPUException).filter_by(id=uuid.UUID(exception_id)).first()
                    if row:
                        row.status = new_status
                        if approved_by:
                            row.approved_by = approved_by
                        session.commit()
                        rec = row.to_dict()
            except Exception:
                pass
        if not rec:
            raise KeyError(f"GPU exception '{exception_id}' not found.")
        self._sync_metrics()
        return rec

    def approve_exception(self, exception_id: str, approved_by: str) -> Dict[str, Any]:
        return self._set_status(exception_id, "approved", approved_by=approved_by)

    def reject_exception(self, exception_id: str, rejected_by: str) -> Dict[str, Any]:
        return self._set_status(exception_id, "rejected", approved_by=rejected_by)

    def revoke_exception(self, exception_id: str, revoked_by: str) -> Dict[str, Any]:
        return self._set_status(exception_id, "revoked", approved_by=revoked_by)

    def list_exceptions(self, status_filter: Optional[str] = None) -> List[Dict[str, Any]]:
        items: List[Dict[str, Any]] = []
        if self.use_db and is_operational_db_available():
            try:
                with SyncSessionLocal() as session:
                    q = session.query(GPUException)
                    if status_filter:
                        q = q.filter_by(status=status_filter)
                    rows = q.order_by(GPUException.created_at.desc()).all()
                    if rows:
                        return [r.to_dict() for r in rows]
            except Exception:
                pass
        items = list(self._exceptions.values())
        if status_filter:
            items = [i for i in items if i.get("status") == status_filter]
        return items

    def sweep_expired_exceptions(self, now_dt: Optional[datetime] = None) -> int:
        now = now_dt or datetime.now(timezone.utc)
        expired_count = 0
        for exc in list(self.list_exceptions(status_filter="approved")):
            try:
                exp = datetime.fromisoformat(str(exc["expires_at"]).replace("Z", "+00:00"))
                if now >= exp:
                    self._set_status(exc["id"], "expired")
                    expired_count += 1
            except Exception:
                continue
        return expired_count

    def has_valid_exception(
        self,
        resource_id: str,
        instance_type: str,
        tags: Optional[Dict[str, str]] = None,
        now_dt: Optional[datetime] = None,
    ) -> Tuple[bool, Optional[Dict[str, Any]]]:
        """Checks whether a GPU instance/family is covered by an active, unexpired exception."""
        now = now_dt or datetime.now(timezone.utc)
        tag_exc_id = (tags or {}).get("FinOps:GPUExceptionId") or (tags or {}).get("finops:gpu_exception_id")
        it_low = (instance_type or "").lower()
        family = it_low.split(".")[0]

        for exc in self.list_exceptions(status_filter="approved"):
            try:
                exp = datetime.fromisoformat(str(exc["expires_at"]).replace("Z", "+00:00"))
                if now >= exp:
                    continue
            except Exception:
                continue
            target = exc["resource_id_or_family"].lower()
            if (
                (tag_exc_id and exc["id"] == tag_exc_id)
                or target in (resource_id.lower(), it_low, family, f"{family}.*")
            ):
                return True, exc
        return False, None

    def audit_fleet_gpus(
        self,
        inventory: Dict[str, Any],
        k8s_workloads: Optional[List[Dict[str, Any]]] = None,
    ) -> Dict[str, Any]:
        """Audits EC2 and Kubernetes workloads for ungated or idle expensive GPUs."""
        findings: List[Dict[str, Any]] = []
        gpu_nodes = 0
        ungated_count = 0
        idle_gpu_count = 0
        monthly_gpu_spend = 0.0

        for node in inventory.get("nodes", []):
            itype = str(node.get("instance_type") or node.get("type") or "")
            if not is_gpu_instance_type(itype):
                continue
            gpu_nodes += 1
            rid = node.get("instance_id", "unknown")
            cost = float(node.get("cost") or lookup_gpu_monthly_cost(itype) or 0.0)
            if node.get("state") == "running":
                monthly_gpu_spend += cost
            has_exc, exc_rec = self.has_valid_exception(rid, itype, node.get("tags") or {})
            metrics = node.get("metrics") or {}
            gpu_util = metrics.get("gpu_utilization_avg")
            is_idle_gpu = gpu_util is not None and float(gpu_util) < 10.0 and node.get("state") == "running"
            if is_idle_gpu:
                idle_gpu_count += 1
            if not has_exc and node.get("state") == "running":
                ungated_count += 1
                findings.append({
                    "id": f"gpu-ungated-{rid}",
                    "resource_id": rid,
                    "resource_type": "GPU Compute Instance",
                    "instance_type": itype,
                    "category": "AI/GPU Governance",
                    "status": "UNGATED_GPU_BREACH",
                    "monthly_cost": round(cost, 2),
                    "monthly_savings": round(cost * 0.85, 2),
                    "gpu_utilization_avg": gpu_util,
                    "is_idle_gpu": is_idle_gpu,
                    "enforcement_mode": self.enforcement_mode,
                    "title": f"Ungated GPU Instance {rid} ({itype}) lacks approved exception",
                    "description": f"Running {itype} (~${cost:,.2f}/mo) without an active FinOps:GPUExceptionId approval.",
                    "action": "stop_instance" if self.enforcement_mode == "enforce" else "request_gpu_exception",
                })
            elif is_idle_gpu:
                findings.append({
                    "id": f"gpu-idle-{rid}",
                    "resource_id": rid,
                    "resource_type": "GPU Compute Instance",
                    "instance_type": itype,
                    "category": "AI/GPU Governance",
                    "status": "IDLE_GPU",
                    "exception_id": exc_rec["id"] if exc_rec else None,
                    "monthly_cost": round(cost, 2),
                    "monthly_savings": round(cost * 0.75, 2),
                    "gpu_utilization_avg": gpu_util,
                    "title": f"Idle GPU Instance {rid} ({itype}, {gpu_util}% GPU util)",
                    "description": "Approved GPU utilization is < 10%; stop or downsize to smaller accelerator.",
                    "action": "stop_instance",
                })

        for wk in (k8s_workloads or []):
            gpu_req = float(wk.get("requested_gpu_count", 0.0))
            if gpu_req <= 0:
                continue
            gpu_nodes += 1
            wid = f"{wk.get('namespace', 'default')}/{wk.get('workload', 'gpu-pod')}"
            cost = float(wk.get("monthly_gpu_cost", gpu_req * 734.0))
            monthly_gpu_spend += cost
            has_exc, _ = self.has_valid_exception(wid, wk.get("gpu_type", "nvidia.com/gpu"), wk.get("labels") or {})
            if not has_exc:
                ungated_count += 1
                findings.append({
                    "id": f"gpu-k8s-ungated-{wid.replace('/', '-')}",
                    "resource_id": wid,
                    "resource_type": "Kubernetes GPU Workload",
                    "category": "AI/GPU Governance",
                    "status": "UNGATED_GPU_BREACH",
                    "requested_gpu_count": gpu_req,
                    "monthly_cost": round(cost, 2),
                    "monthly_savings": round(cost, 2),
                    "title": f"Ungated K8s GPU workload {wid} ({gpu_req} GPU)",
                    "description": "Requests accelerator resources without an active approved GPU exception.",
                    "action": "request_gpu_exception",
                })

        return {
            "enforcement_mode": self.enforcement_mode,
            "total_gpu_resources": gpu_nodes,
            "ungated_gpu_count": ungated_count,
            "idle_gpu_count": idle_gpu_count,
            "monthly_gpu_spend_usd": round(monthly_gpu_spend, 2),
            "findings": findings,
        }


gpu_governance_service = GPUGovernanceService()

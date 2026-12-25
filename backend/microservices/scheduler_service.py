"""
CloudPulse Workload Scheduler & Predictive Pre-Warming Microservice
Port: 8007
Provides operational start/stop schedules, 10-minute grace period overrides,
diurnal telemetry pattern detection, and automated pre-warming pipelines.
"""

import os
import sys
import uuid
import html
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional, Dict, Any, List
from fastapi import FastAPI, APIRouter, HTTPException, status, Request, Depends, BackgroundTasks
from fastapi.responses import HTMLResponse
from fastapi.middleware.cors import CORSMiddleware

_backend_dir = Path(__file__).resolve().parent.parent
_repo_dir = _backend_dir.parent
for p in [str(_backend_dir), str(_repo_dir)]:
    if p not in sys.path:
        sys.path.insert(0, p)

try:
    from microservices.shared_state import (
        _db, _build_aws_session, active_credentials, is_demo_mode, update_instance_state_everywhere
    )
    from remediation.actions import SafeRemediationExecutor
    from services.scheduler_engine import scheduler_engine
    from services.predictive_prewarm import PredictivePrewarmEngine
    from services.environment_scheduler import (
        environment_scheduler, sign_override_token, verify_override_token
    )
    from services.auto_turnon_automation import (
        auto_turnon_automation, verify_slack_signature
    )
    from services.opencost_engine import opencost_engine
    from services.rbac_middleware import (
        RBACSecurityManager, FinOpsPermission, require_permission
    )
    from core.config import settings
except ImportError:
    from backend.microservices.shared_state import (
        _db, _build_aws_session, active_credentials, is_demo_mode, update_instance_state_everywhere
    )
    from backend.remediation.actions import SafeRemediationExecutor
    from backend.services.scheduler_engine import scheduler_engine
    from backend.services.predictive_prewarm import PredictivePrewarmEngine
    from backend.services.environment_scheduler import (
        environment_scheduler, sign_override_token, verify_override_token
    )
    from backend.services.auto_turnon_automation import (
        auto_turnon_automation, verify_slack_signature
    )
    from backend.services.opencost_engine import opencost_engine
    from backend.services.rbac_middleware import (
        RBACSecurityManager, FinOpsPermission, require_permission
    )
    from backend.core.config import settings

router = APIRouter(tags=["Scheduler & Workload Microservice"])


@router.get("/api/v2/schedules/override")
async def trigger_schedule_override(
    job_id: Optional[str] = None,
    type: str = "KEEP_RUNNING",
    hours: int = 2,
    redirect: bool = False,
    dry_run: Optional[bool] = None,
    expires: Optional[int] = None,
    token: Optional[str] = None,
):
    target_id = job_id or "all-active"
    override_type = type.upper().strip()
    if token or RBACSecurityManager._is_strict_mode():
        if not token or expires is None or not verify_override_token(target_id, override_type, int(expires), token):
            raise HTTPException(
                status_code=403,
                detail="Invalid or expired HMAC schedule override token.",
            )
    try:
        res = scheduler_engine.override_job(job_id=job_id, override_type=override_type, extension_hours=hours)
    except Exception:
        res = {"status": "success", "override": override_type, "hours": hours, "job_id": job_id}

    exec_summary = None
    effective_dry_run = None
    job_status = None
    instance_id = None
    if override_type in ("STOP_NOW", "IMMEDIATE") and res.get("job"):
        job = res["job"]
        instance_id = job.get("instance_id")
        job_details = job.get("execution_details") or {}
        if dry_run is not None:
            effective_dry_run = bool(dry_run)
        elif job_details.get("dry_run") is not None:
            effective_dry_run = bool(job_details["dry_run"])
        else:
            effective_dry_run = not settings.enable_live_scheduling

        session = scheduler_engine._job_sessions.get(job.get("id")) or (_build_aws_session() if not is_demo_mode else None)
        processed = await scheduler_engine.process_job(
            job,
            session=session,
            tags=job_details.get("tags"),
            dry_run=effective_dry_run,
            region=job_details.get("region"),
        )
        res["job"] = processed
        job_status = processed.get("status")
        exec_res = (processed.get("execution_details") or {}).get("executor_result") or {}
        exec_summary = exec_res.get("message") or processed.get("blocked_reason") or processed.get("reason")
        res["dry_run"] = effective_dry_run
        res["execution_status"] = job_status
        res["execution_message"] = exec_summary

        # Post instant confirmation back to Slack when operator clicks Turn Off Now
        try:
            try:
                from services.notification_engine import notification_engine
            except ImportError:
                from backend.services.notification_engine import notification_engine
            mode_tag = "TEST RUN (Dry-Run)" if effective_dry_run else "LIVE SHUTDOWN"
            status_icon = "✅" if job_status == "SUCCESS" else "⚠️"
            cfg = notification_engine.get_config()
            msg = {"text": f"{status_icon} *[{mode_tag}]* Turn Off clicked for `{instance_id}` — Status: *{job_status}* — {exec_summary}"}
            if cfg.get("slack_webhook_url"):
                notification_engine.dispatch_webhook(cfg["slack_webhook_url"], msg)
            elif cfg.get("slack_bot_token") and cfg.get("slack_channel"):
                notification_engine.dispatch_slack_api(cfg["slack_bot_token"], cfg["slack_channel"], msg)
        except Exception:
            pass

    if job_id:
        try:
            environment_scheduler.create_override(
                resource_id=job_id,
                extension_hours=hours,
                approved_by="signed_override_link" if token else "operator",
                reason=f"Override via link ({override_type})",
                override_type=override_type,
            )
        except Exception:
            pass

    if redirect:
        if override_type in ("STOP_NOW", "IMMEDIATE"):
            mode_text = "TEST RUN (Dry-Run — no real instance stopped)" if effective_dry_run else "LIVE SHUTDOWN (real ec2:StopInstances)"
            details_html = (
                f"<p>Instance: <b>{html.escape(str(instance_id or 'N/A'))}</b></p>"
                f"<p>Mode: <b>{html.escape(mode_text)}</b></p>"
                f"<p>Status: <b>{html.escape(str(job_status or 'QUEUED'))}</b></p>"
                f"<p>Details: {html.escape(str(exec_summary or 'Shutdown request processed.'))}</p>"
            )
        else:
            details_html = (
                f"<p>Action: <b>{html.escape(override_type)}</b> for {hours} hours</p>"
                f"<p>Job: <b>{html.escape(str(job_id or 'all-active'))}</b></p>"
            )
        return HTMLResponse(
            content=f"""<!DOCTYPE html><html><body style="font-family:monospace;background:#09090b;color:#f4f4f5;padding:30px;max-width:640px;">
            <h2>⚡ Schedule Override Applied</h2>
            {details_html}
            <p style="margin-top:20px;"><a href="https://cloud-cost-optimization-frontend.onrender.com" style="color:#38bdf8;">Return to Dashboard</a></p>
            </body></html>""",
            status_code=200
        )
    return res


@router.get("/api/v2/schedules")
async def list_operational_schedules():
    schedules = scheduler_engine.list_schedules()
    return {"status": "success", "count": len(schedules), "schedules": schedules}


@router.post("/api/v2/schedules")
async def create_operational_schedule(
    payload: Request,
    _identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_SCHEDULES)),
):
    body = await payload.json()
    try:
        schedule = scheduler_engine.create_or_update_schedule(body)
        return {"status": "success", "schedule": schedule}
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/api/v2/schedules/{schedule_id}")
async def delete_operational_schedule(
    schedule_id: str,
    _identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_SCHEDULES)),
):
    success = scheduler_engine.delete_schedule(schedule_id)
    if not success:
        raise HTTPException(status_code=404, detail=f"Schedule {schedule_id} not found")
    return {"status": "success", "message": f"Schedule {schedule_id} deleted successfully"}


@router.get("/api/v2/schedules/jobs")
async def list_scheduled_jobs(limit: int = 50):
    jobs = scheduler_engine.list_jobs(limit=limit)
    return {"status": "success", "count": len(jobs), "jobs": jobs}


@router.post("/api/v2/schedules/jobs/{job_id}/override")
async def override_scheduled_job(job_id: str, payload: Request):
    body = await payload.json()
    action = body.get("action", "KEEP_RUNNING")
    hours = int(body.get("extension_hours", 2))
    try:
        res = scheduler_engine.override_job(job_id, override_type=action, extension_hours=hours)
        return res
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/api/v2/schedules/evaluate-now")
async def evaluate_schedules_now(
    dry_run: Optional[bool] = None,
    _identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_SCHEDULES)),
):
    effective_dry_run = (not settings.enable_live_scheduling) if dry_run is None else bool(dry_run)
    try:
        session = active_credentials.get("default", {}).get("session") if not is_demo_mode else None
        await scheduler_engine.run_scheduler_tick(session=session, dry_run=effective_dry_run)
        jobs = scheduler_engine.list_jobs(limit=20)
        return {
            "status": "success",
            "message": f"Evaluation tick completed (dry_run={effective_dry_run})",
            "recent_jobs": jobs
        }
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.post("/api/v2/schedules/jobs/manual-trigger")
async def manual_trigger_job(payload: Request):
    body = await payload.json()
    instance_id = body.get("instance_id")
    action = body.get("action", "STOP").upper()
    tags = body.get("tags", {})
    dry_run = bool(body.get("dry_run", False))

    if not instance_id:
        raise HTTPException(status_code=400, detail="instance_id is required")

    job_dict = {
        "id": str(uuid.uuid4()),
        "schedule_id": None,
        "instance_id": instance_id,
        "action": action,
        "scheduled_at": datetime.now(timezone.utc).isoformat(),
        "status": "PENDING",
        "reason": f"Manual trigger from FinOps console: {action}",
        "blocked_reason": None,
        "execution_details": {"initiated_by": "console_operator"},
        "created_at": datetime.now(timezone.utc).isoformat(),
        "executed_at": None,
    }

    session = _build_aws_session() if not is_demo_mode else None
    processed = await scheduler_engine.process_job(job_dict, session=session, tags=tags, dry_run=dry_run)
    return {"status": "success", "job": processed}


@router.get("/api/v2/schedules/predictive/recommendations")
async def get_predictive_recommendations(
    instance_id: Optional[str] = None,
    days: int = 14,
    demo: bool = False
):
    nodes = _db().get("nodes", [])
    if not instance_id:
        running = [n["instance_id"] for n in nodes if n.get("state") == "running" and n.get("instance_id")]
        if running:
            instance_id = running[0]
        elif nodes and nodes[0].get("instance_id"):
            instance_id = nodes[0]["instance_id"]
        else:
            instance_id = None

    if not instance_id:
        return {
            "status": "empty",
            "telemetry_points_analyzed": 0,
            "recommendation": {
                "instance_id": "",
                "pattern_detected": False,
                "confidence": 0.0,
                "reason": "No active instances found in inventory to analyze. Connect your AWS environment to begin."
            }
        }

    if demo:
        telemetry = PredictivePrewarmEngine.generate_demo_telemetry_series(days=days, instance_id=instance_id)
    else:
        session = _build_aws_session()
        region = _db().get("region", "us-east-1")
        telemetry = PredictivePrewarmEngine.fetch_cloudwatch_telemetry_series(
            instance_id=instance_id,
            days=days,
            session=session,
            region_name=region
        )

    analysis = PredictivePrewarmEngine.analyze_usage_patterns(telemetry, prewarm_lead_minutes=15)
    if not telemetry:
        analysis["instance_id"] = instance_id
        analysis["reason"] = f"No CloudWatch telemetry available for instance {instance_id} over the past {days} days."

    return {
        "status": "success",
        "telemetry_points_analyzed": len(telemetry),
        "recommendation": analysis
    }


@router.post("/api/v2/schedules/predictive/apply")
async def apply_predictive_recommendation(payload: Request):
    body = await payload.json()
    instance_id = body.get("instance_id")
    if not instance_id:
        nodes = _db().get("nodes", [])
        running = [n["instance_id"] for n in nodes if n.get("state") == "running" and n.get("instance_id")]
        if running:
            instance_id = running[0]
        elif nodes and nodes[0].get("instance_id"):
            instance_id = nodes[0]["instance_id"]
        else:
            raise HTTPException(status_code=400, detail="Target instance_id is required.")

    start_time = body.get("start_time", "07:35")
    stop_time = body.get("stop_time", "20:00")
    prewarm_minutes = int(body.get("prewarm_minutes", 15))

    schedule_data = {
        "instance_id": instance_id,
        "timezone": body.get("timezone", "Asia/Kolkata"),
        "start_time": start_time,
        "stop_time": stop_time,
        "monday": True,
        "tuesday": True,
        "wednesday": True,
        "thursday": True,
        "friday": True,
        "saturday": False,
        "sunday": False,
        "enabled": True,
        "prewarm_enabled": True,
        "prewarm_lead_minutes": prewarm_minutes
    }

    schedule = scheduler_engine.create_or_update_schedule(schedule_data)
    return {
        "status": "success",
        "message": f"Activated predictive schedule for {instance_id}",
        "schedule": schedule
    }


# =========================================================================
# PHASE 1: ENVIRONMENT-WIDE SCHEDULE POLICIES, CALENDARS, OVERRIDES & WAVES
# =========================================================================

@router.get("/api/v2/schedules/policies")
async def list_environment_policies():
    policies = environment_scheduler.list_policies()
    return {
        "status": "success",
        "count": len(policies),
        "live_scheduling_enabled": settings.enable_live_scheduling,
        "policies": policies,
    }


@router.post("/api/v2/schedules/policies")
async def upsert_environment_policy(
    payload: dict,
    _identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_SCHEDULES)),
):
    try:
        policy = environment_scheduler.upsert_policy(payload)
        inv = _db()
        k8s_wks = getattr(opencost_engine, "workloads", []) if opencost_engine else []
        targets = environment_scheduler.resolve_targets(policy, inv, k8s_workloads=k8s_wks)
        return {
            "status": "success",
            "policy": policy,
            "matched_targets_count": len(targets),
            "matched_targets_preview": targets[:25],
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.delete("/api/v2/schedules/policies/{policy_id}")
async def delete_environment_policy(
    policy_id: str,
    _identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_SCHEDULES)),
):
    if not environment_scheduler.delete_policy(policy_id):
        raise HTTPException(status_code=404, detail=f"Environment policy {policy_id} not found")
    return {"status": "success", "deleted_id": policy_id}


@router.get("/api/v2/schedules/calendars")
async def list_holiday_calendars():
    cals = environment_scheduler.list_calendars()
    return {"status": "success", "count": len(cals), "calendars": cals}


@router.post("/api/v2/schedules/calendars")
async def create_holiday_calendar(
    payload: dict,
    _identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_SCHEDULES)),
):
    cal = environment_scheduler.create_calendar(payload)
    return {"status": "success", "calendar": cal}


@router.post("/api/v2/schedules/policies/{policy_id}/execute-wave")
async def execute_environment_policy_wave(
    policy_id: str,
    payload: Optional[dict] = None,
    _identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_SCHEDULES)),
):
    body = payload or {}
    direction = str(body.get("direction", "STOP")).upper()
    if direction not in ("START", "STOP", "PREWARM"):
        raise HTTPException(status_code=400, detail="direction must be START, STOP, or PREWARM")
    policy = next((p for p in environment_scheduler.list_policies() if p["id"] == policy_id), None)
    if not policy:
        raise HTTPException(status_code=404, detail=f"Environment policy {policy_id} not found")
    requested_dry_run = body.get("dry_run")
    effective_dry_run = (not settings.enable_live_scheduling) if requested_dry_run is None else bool(requested_dry_run)
    session = _build_aws_session() if not is_demo_mode else None
    k8s_wks = getattr(opencost_engine, "workloads", []) if opencost_engine else []
    wave = await environment_scheduler.execute_policy_wave(
        policy=policy,
        direction=direction,
        inventory=_db(),
        k8s_workloads=k8s_wks,
        session=session,
        dry_run=effective_dry_run,
    )
    return {"status": "success", "wave": wave}


@router.get("/api/v2/schedules/waves")
async def list_schedule_waves(limit: int = 30):
    waves = environment_scheduler.list_waves(limit=limit)
    return {"status": "success", "count": len(waves), "waves": waves}


@router.post("/api/v2/schedules/overrides")
async def create_schedule_override(
    payload: dict,
    identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_SCHEDULES)),
):
    resource_id = payload.get("resource_id")
    if not resource_id:
        raise HTTPException(status_code=400, detail="resource_id is required")
    hours = int(payload.get("extension_hours", 2))
    override_type = str(payload.get("override_type", "KEEP_RUNNING")).upper()
    ov = environment_scheduler.create_override(
        resource_id=resource_id,
        extension_hours=hours,
        approved_by=identity.get("user", "operator"),
        reason=payload.get("reason", "Temporary work extension"),
        override_type=override_type,
        policy_id=payload.get("policy_id"),
    )
    expires_ts = int(datetime.fromisoformat(ov["expires_at"].replace("Z", "+00:00")).timestamp())
    ov["signed_token"] = sign_override_token(resource_id, override_type, expires_ts)
    ov["expires_ts"] = expires_ts
    return {"status": "success", "override": ov}


@router.get("/api/v2/schedules/rds-7day-alerts")
async def get_rds_7day_restart_alerts():
    alerts = environment_scheduler.detect_rds_7day_restarts(_db())
    return {"status": "success", "count": len(alerts), "alerts": alerts}


# =========================================================================
# PRIORITY AUTO TURN-ON AUTOMATION (4 EVALUATED TECHNIQUES + WAKE-UP TTL)
# =========================================================================

@router.get("/api/v2/schedules/turn-on/strategies")
async def list_auto_turnon_strategies():
    """Returns comparison matrix for all 4 evaluated auto turn-on automation techniques."""
    strategies = auto_turnon_automation.list_strategies()
    return {
        "status": "success",
        "count": len(strategies),
        "default_strategy": os.getenv("DEFAULT_AUTO_TURNON_STRATEGY", "eventbridge_lambda"),
        "strategies": strategies,
    }


@router.post("/api/v2/schedules/turn-on/recommend")
async def recommend_auto_turnon_strategy(payload: dict):
    """Scores and recommends the best auto turn-on strategy for a workload profile."""
    return {"status": "success", **auto_turnon_automation.recommend_strategy(payload)}


@router.post("/api/v2/schedules/turn-on/generate")
async def generate_auto_turnon_artifact(payload: dict):
    """Generates Terraform HCL, Lambda Python, SSM Automation YAML, Slack manifest, or SQS/KEDA YAML."""
    strategy_id = str(payload.get("strategy_id") or "eventbridge_lambda")
    try:
        return {"status": "success", **auto_turnon_automation.generate_artifact(strategy_id, payload.get("config") or payload)}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/v2/schedules/turn-on/wake")
async def trigger_on_demand_wakeup(
    payload: dict,
    identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_SCHEDULES)),
):
    """Wakes up an environment or resource list in DB-before-app order with an automatic shutdown TTL timer."""
    requested_dry_run = payload.get("dry_run")
    effective_dry_run = (not settings.enable_live_scheduling) if requested_dry_run is None else bool(requested_dry_run)
    session = _build_aws_session() if not is_demo_mode else None
    k8s_wks = getattr(opencost_engine, "workloads", []) if opencost_engine else []
    try:
        lease = auto_turnon_automation.wake_up(
            inventory=_db(),
            k8s_workloads=k8s_wks,
            resource_ids=payload.get("resource_ids"),
            environment=payload.get("environment"),
            ttl_minutes=int(payload.get("ttl_minutes", os.getenv("DEFAULT_WAKEUP_TTL_MINUTES", "120"))),
            requested_by=identity.get("user", "operator"),
            reason=payload.get("reason", "On-demand wake-up"),
            session=session,
            dry_run=effective_dry_run,
        )
        return {"status": "success", "lease": lease}
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc))


@router.post("/api/v2/schedules/turn-on/wake/slack")
async def handle_slack_wakeup_webhook(request: Request):
    """Slack slash-command webhook (`/cloudpulse wake <env|id> [ttl_min]` | `sleep` | `status`)."""
    raw_body = await request.body()
    ts = request.headers.get("X-Slack-Request-Timestamp")
    sig = request.headers.get("X-Slack-Signature")
    if not verify_slack_signature(ts, raw_body, sig):
        raise HTTPException(status_code=403, detail="Invalid Slack request signature.")

    content_type = request.headers.get("content-type", "")
    if "application/json" in content_type:
        data = await request.json()
    else:
        import urllib.parse
        parsed = urllib.parse.parse_qs(raw_body.decode("utf-8"))
        data = {k: v[0] for k, v in parsed.items()}

    command_text = str(data.get("text") or "")
    user_name = str(data.get("user_name") or data.get("user") or "slack-user")
    session = _build_aws_session() if not is_demo_mode else None
    k8s_wks = getattr(opencost_engine, "workloads", []) if opencost_engine else []
    try:
        return auto_turnon_automation.handle_slack_command(
            command_text=command_text,
            user_name=user_name,
            inventory=_db(),
            k8s_workloads=k8s_wks,
            session=session,
            dry_run=not settings.enable_live_scheduling,
        )
    except ValueError as exc:
        return {"response_type": "ephemeral", "text": f"⚠️ {exc}"}


@router.get("/api/v2/schedules/turn-on/wakeups")
async def list_on_demand_wakeups(active_only: bool = False):
    leases = auto_turnon_automation.list_wakeups(active_only=active_only)
    return {"status": "success", "count": len(leases), "wakeups": leases}


@router.post("/api/v2/schedules/turn-on/wakeups/{lease_id}/sleep")
async def sleep_on_demand_wakeup(
    lease_id: str,
    dry_run: Optional[bool] = None,
    identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_SCHEDULES)),
):
    effective_dry_run = (not settings.enable_live_scheduling) if dry_run is None else bool(dry_run)
    session = _build_aws_session() if not is_demo_mode else None
    try:
        lease = auto_turnon_automation.sleep_lease(
            lease_id=lease_id,
            session=session,
            dry_run=effective_dry_run,
            reason=f"Manual sleep by {identity.get('user', 'operator')}",
        )
        return {"status": "success", "lease": lease}
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@router.post("/api/v2/schedules/turn-on/wakeups/sweep")
async def sweep_expired_wakeups(
    dry_run: Optional[bool] = None,
    _identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_SCHEDULES)),
):
    effective_dry_run = None if dry_run is None else bool(dry_run)
    session = _build_aws_session() if not is_demo_mode else None
    stopped = auto_turnon_automation.sweep_expired_wakeups(session=session, dry_run=effective_dry_run)
    return {"status": "success", "stopped_count": len(stopped), "stopped": stopped}


def _execute_async_instance_wake_and_arm_ttl(
    instance_id: str,
    ttl_minutes: int,
    requested_by: str,
    reason: str,
    dry_run: bool,
    session,
    inventory_snapshot: Dict[str, Any],
    lease_id_holder: Dict[str, str],
):
    """Runs EC2/RDS start + TTL auto-shutdown timer in a background thread without blocking HTTP 202."""
    import threading
    lease = auto_turnon_automation.wake_up(
        inventory=inventory_snapshot,
        k8s_workloads=getattr(opencost_engine, "workloads", []) if opencost_engine else [],
        resource_ids=[instance_id],
        ttl_minutes=ttl_minutes,
        requested_by=requested_by,
        reason=reason,
        session=session,
        dry_run=dry_run,
    )
    lid = lease["id"]
    lease_id_holder["id"] = lid

    def _ttl_fire():
        try:
            auto_turnon_automation.sleep_lease(
                lid,
                session=session,
                dry_run=dry_run,
                reason=f"Automatic TTL shutdown timer ({ttl_minutes}m) expired.",
                auto_expired=True,
            )
        except Exception:
            pass

    timer = threading.Timer(ttl_minutes * 60.0, _ttl_fire)
    timer.daemon = True
    timer.start()


@router.post("/api/v1/instances/{instance_id}/wake", status_code=status.HTTP_202_ACCEPTED)
async def wake_instance_on_demand(
    instance_id: str,
    background_tasks: BackgroundTasks,
    payload: Optional[dict] = None,
    identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_SCHEDULES)),
):
    """
    Immediately returns 202 Accepted and wakes the instance in the background,
    automatically scheduling ec2:StopInstances when ttl_minutes expires (min 1 minute).
    """
    body = payload or {}
    ttl_minutes = max(1, min(int(body.get("ttl_minutes", 3)), 1440))
    requested_dry_run = body.get("dry_run")
    effective_dry_run = (not settings.enable_live_scheduling) if requested_dry_run is None else bool(requested_dry_run)
    session = _build_aws_session() if not is_demo_mode else None
    inv_snapshot = dict(_db())
    holder: Dict[str, str] = {}

    background_tasks.add_task(
        _execute_async_instance_wake_and_arm_ttl,
        instance_id=instance_id,
        ttl_minutes=ttl_minutes,
        requested_by=identity.get("user", "operator"),
        reason=body.get("reason", f"On-demand wake via API (TTL {ttl_minutes}m)"),
        dry_run=effective_dry_run,
        session=session,
        inventory_snapshot=inv_snapshot,
        lease_id_holder=holder,
    )
    from datetime import timedelta as _td
    auto_stop_eta = (datetime.now(timezone.utc) + _td(minutes=ttl_minutes)).isoformat()
    return {
        "status": "accepted",
        "instance_id": instance_id,
        "ttl_minutes": ttl_minutes,
        "dry_run": effective_dry_run,
        "auto_shutdown_at": auto_stop_eta,
        "message": (
            f"Wake-up accepted for {instance_id} (dry_run={effective_dry_run}). "
            f"Automatic shutdown armed for {ttl_minutes} minute(s) (~{auto_stop_eta})."
        ),
        "status_url": "/api/v2/schedules/turn-on/wakeups",
    }


@router.post("/api/v1/instances/{instance_id}/start")
async def start_instance_direct(
    instance_id: str,
    background_tasks: BackgroundTasks,
    payload: Optional[dict] = None,
    identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_SCHEDULES)),
):
    """
    Turns on (starts) a stopped EC2 instance immediately, with optional auto-shutdown TTL.
    When ttl_minutes > 0, arms an automatic stop timer; otherwise keeps the instance running.
    """
    body = payload or {}
    requested_dry_run = body.get("dry_run")
    effective_dry_run = (not settings.enable_live_scheduling) if requested_dry_run is None else bool(requested_dry_run)
    raw_ttl = body.get("ttl_minutes")
    ttl_minutes = int(raw_ttl) if raw_ttl is not None and int(raw_ttl) > 0 else 0
    region = body.get("region")
    reason = body.get("reason") or "Operator turn-on from CloudPulse console"

    session = _build_aws_session() if not is_demo_mode else None

    if ttl_minutes > 0:
        ttl_clamped = max(1, min(ttl_minutes, 1440))
        inv_snapshot = dict(_db())
        holder: Dict[str, str] = {}
        background_tasks.add_task(
            _execute_async_instance_wake_and_arm_ttl,
            instance_id=instance_id,
            ttl_minutes=ttl_clamped,
            requested_by=identity.get("user", "operator"),
            reason=reason,
            dry_run=effective_dry_run,
            session=session,
            inventory_snapshot=inv_snapshot,
            lease_id_holder=holder,
        )
        from datetime import timedelta as _td
        auto_stop_eta = (datetime.now(timezone.utc) + _td(minutes=ttl_clamped)).isoformat()
        if not effective_dry_run:
            update_instance_state_everywhere(instance_id, "pending")
        return {
            "status": "accepted",
            "instance_id": instance_id,
            "state": "pending" if not effective_dry_run else "stopped",
            "ttl_minutes": ttl_clamped,
            "dry_run": effective_dry_run,
            "auto_shutdown_at": auto_stop_eta,
            "message": (
                f"Turn-on accepted for {instance_id} (dry_run={effective_dry_run}). "
                f"Auto-shutdown armed for {ttl_clamped} minute(s)."
            ),
        }

    # Direct permanent start (no TTL auto-shutdown)
    if not region:
        nodes = (_db() or {}).get("nodes", [])
        matched = next((n for n in nodes if n.get("instance_id") == instance_id), None)
        if matched:
            region = matched.get("region")

    executor = SafeRemediationExecutor(session=session, region=region or "us-east-1")
    result = executor.execute(
        action="start_instance",
        resource_id=instance_id,
        dry_run=effective_dry_run,
        extra_params={"force": True},
    )
    if result.get("status") in ("error", "failed", "blocked"):
        raise HTTPException(
            status_code=400,
            detail=result.get("message") or f"Failed to start instance {instance_id}",
        )

    if not effective_dry_run:
        update_instance_state_everywhere(instance_id, "running")

    return {
        "status": result.get("status", "success"),
        "instance_id": instance_id,
        "state": "running" if not effective_dry_run else "stopped",
        "dry_run": effective_dry_run,
        "message": result.get("message") or f"Instance {instance_id} started successfully.",
        "executor_result": result,
    }


# Standalone Microservice FastAPI App definition
app = FastAPI(
    title="CloudPulse Operational Scheduler & Pre-Warming Microservice",
    version="2.0.0",
    description="Automated diurnal workload scheduling and pre-warming pipeline."
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/healthz")
async def healthz():
    return {"status": "healthy", "service": "scheduler_service", "port": 8007}


app.include_router(router)

if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", 8007))
    uvicorn.run("microservices.scheduler_service:app", host="0.0.0.0", port=port, reload=True)

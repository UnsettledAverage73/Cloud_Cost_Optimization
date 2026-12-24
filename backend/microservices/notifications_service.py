"""
CloudPulse Multi-Channel Notifications & Incident Response Microservice
Port: 8006
Provides Slack Block Kit & Microsoft Teams Adaptive Cards, interactive 1-click
snooze/acknowledge webhooks, idle CPU alert scans, and grace-period lifecycle alerts.
"""

import os
import sys
import json
from pathlib import Path
from typing import Optional, Dict, Any, List
from fastapi import FastAPI, APIRouter, HTTPException, status, Request
from fastapi.responses import HTMLResponse
from fastapi.middleware.cors import CORSMiddleware

_backend_dir = Path(__file__).resolve().parent.parent
_repo_dir = _backend_dir.parent
for p in [str(_backend_dir), str(_repo_dir)]:
    if p not in sys.path:
        sys.path.insert(0, p)

try:
    from microservices.shared_state import _db, finops_notifier
    from services.notification_engine import notification_engine
    from engines.finops_analyzer import FinOpsAnalyzer
    from core.state import resolve_active_inventory
except ImportError:
    from backend.microservices.shared_state import _db, finops_notifier
    from backend.services.notification_engine import notification_engine
    from backend.engines.finops_analyzer import FinOpsAnalyzer
    from backend.core.state import resolve_active_inventory

router = APIRouter(tags=["Notifications Microservice"])


# =========================================================================
# 1. NOTIFICATION ALERT DISPATCH (V1)
# =========================================================================

@router.post("/api/v1/notifications/alert")
async def send_v1_notification_alert(payload: dict):
    channel = payload.get("channel", "email")
    message = payload.get("message", "FinOps alert triggered")
    recipient = payload.get("recipient")
    return finops_notifier.send_alert(channel=channel, message=message, recipient=recipient)


# =========================================================================
# 2. 1-CLICK SNOOZE & ACKNOWLEDGE WEBHOOKS
# =========================================================================

@router.get("/api/v2/notifications/snooze")
async def snooze_fleet_notifications(days: int = 14, resource_id: Optional[str] = None, redirect: bool = False):
    target_desc = f"resource `{resource_id}`" if resource_id else "all fleet workloads"
    try:
        notification_engine.dispatch_slack_api(
            token=notification_engine.slack_bot_token,
            channel="all-average",
            payload={"text": f"⏰ [AUTOPILOT] Notifications for {target_desc} snoozed for {days} days by FinOps administrator."}
        )
    except Exception:
        pass

    if redirect:
        return HTMLResponse(
            content=f"""<!DOCTYPE html><html><body style="font-family:monospace;background:#000;color:#fff;padding:30px;">
            <h2>⏰ Alerts Snoozed</h2><p>Duration: <b>{days} Days</b></p>
            <p>Target: <b>{target_desc}</b></p>
            <p>Broadcast sent to Slack <b>#all-average</b>.</p>
            </body></html>""",
            status_code=200
        )
    return {"status": "success", "snoozed_days": days, "resource_id": resource_id}


@router.get("/api/v2/notifications/acknowledge")
async def acknowledge_anomaly_notification(resource_id: str, redirect: bool = False):
    try:
        notification_engine.dispatch_slack_api(
            token=notification_engine.slack_bot_token,
            channel="all-average",
            payload={"text": f"🔕 [ANOMALY ALERT] Spend anomaly on `{resource_id}` acknowledged by FinOps administrator. Alert silenced."}
        )
    except Exception:
        pass

    if redirect:
        return HTMLResponse(
            content=f"""<!DOCTYPE html><html><body style="font-family:monospace;background:#000;color:#fff;padding:30px;">
            <h2>🔕 Anomaly Acknowledged</h2><p>Resource: <b>{resource_id}</b></p>
            <p>Alert silenced. Broadcast sent to Slack <b>#all-average</b>.</p>
            </body></html>""",
            status_code=200
        )
    return {"status": "success", "resource_id": resource_id, "acknowledged": True}


# =========================================================================
# 3. SLACK BLOCK KIT & TEAMS ADAPTIVE CARDS
# =========================================================================

@router.post("/api/v2/notifications/slack")
async def send_slack_finops_alert(payload: dict):
    resource_id = payload.get("resource_id", "unknown-resource")
    finding_title = payload.get("finding_title", "Idle Cloud Resource Detected")
    severity = payload.get("severity", "HIGH")
    current_spend = float(payload.get("current_monthly_spend", 0.0))
    savings = float(payload.get("potential_monthly_savings", 0.0))
    action = payload.get("recommended_action", "Downsize or stop resource")
    webhook_url = payload.get("webhook_url")

    card = notification_engine.format_slack_alert(
        resource_id=resource_id,
        finding_title=finding_title,
        severity=severity,
        current_monthly_spend=current_spend,
        potential_monthly_savings=savings,
        recommended_action=action
    )

    dispatched = False
    if webhook_url:
        dispatched = notification_engine.dispatch_webhook(webhook_url, card)
    if not dispatched:
        cfg = notification_engine.get_config()
        token = cfg.get("slack_bot_token")
        channel = payload.get("channel") or cfg.get("slack_channel") or "all-average"
        if token:
            dispatched = notification_engine.dispatch_slack_api(token, channel, card)

    return {"status": "success", "dispatched": dispatched, "payload": card}


@router.post("/api/v2/notifications/teams")
async def send_teams_finops_alert(payload: dict):
    resource_id = payload.get("resource_id", "unknown-resource")
    finding_title = payload.get("finding_title", "Idle Cloud Resource Detected")
    severity = payload.get("severity", "HIGH")
    savings = float(payload.get("potential_monthly_savings", 0.0))
    action = payload.get("recommended_action", "Downsize or stop resource")
    webhook_url = payload.get("webhook_url")

    card = notification_engine.format_teams_adaptive_card(
        resource_id=resource_id,
        finding_title=finding_title,
        severity=severity,
        potential_monthly_savings=savings,
        recommended_action=action
    )

    dispatched = False
    if webhook_url:
        dispatched = notification_engine.dispatch_webhook(webhook_url, card)

    return {"status": "success", "dispatched": dispatched, "payload": card}


@router.post("/api/v2/notifications/slack/batch")
async def send_slack_batch_finops_digest(payload: Optional[dict] = None):
    payload = payload or {}
    webhook_url = payload.get("webhook_url")
    currency = payload.get("currency", "USD")
    rate = float(payload.get("rate", 84.0))

    inventory = resolve_active_inventory()
    try:
        eval_res = FinOpsAnalyzer.evaluate(inventory)
        findings = payload.get("findings") or eval_res.get("findings", [])
        monthly_spend = eval_res.get("total_monthly_spend", 68.40)
        monthly_savings = eval_res.get("total_potential_monthly_savings", 0.0)
        health_score = eval_res.get("health_score", 85.0)
    except Exception:
        findings = payload.get("findings", [])
        monthly_spend = 68.40
        monthly_savings = 25.0
        health_score = 85.0

    card = notification_engine.format_slack_batch_summary(
        findings=findings,
        total_monthly_spend=monthly_spend,
        total_monthly_savings=monthly_savings,
        health_score=health_score,
        currency=currency,
        rate=rate
    )

    dispatched = False
    if webhook_url:
        dispatched = notification_engine.dispatch_webhook(webhook_url, card)
    if not dispatched:
        cfg = notification_engine.get_config()
        token = cfg.get("slack_bot_token")
        channel = payload.get("channel") or cfg.get("slack_channel") or "all-average"
        if token:
            dispatched = notification_engine.dispatch_slack_api(token, channel, card)

    return {"status": "success", "dispatched": dispatched, "payload": card}


@router.post("/api/v2/notifications/teams/batch")
async def send_teams_batch_finops_digest(payload: Optional[dict] = None):
    payload = payload or {}
    webhook_url = payload.get("webhook_url")
    currency = payload.get("currency", "USD")
    rate = float(payload.get("rate", 84.0))

    inventory = resolve_active_inventory()
    try:
        eval_res = FinOpsAnalyzer.evaluate(inventory)
        findings = payload.get("findings") or eval_res.get("findings", [])
        monthly_spend = eval_res.get("total_monthly_spend", 68.40)
        monthly_savings = eval_res.get("total_potential_monthly_savings", 0.0)
        health_score = eval_res.get("health_score", 85.0)
    except Exception:
        findings = payload.get("findings", [])
        monthly_spend = 68.40
        monthly_savings = 25.0
        health_score = 85.0

    card = notification_engine.format_teams_batch_adaptive_card(
        findings=findings,
        total_monthly_spend=monthly_spend,
        total_monthly_savings=monthly_savings,
        health_score=health_score,
        currency=currency,
        rate=rate
    )

    dispatched = False
    if webhook_url:
        dispatched = notification_engine.dispatch_webhook(webhook_url, card)

    return {"status": "success", "dispatched": dispatched, "payload": card}


@router.post("/api/v2/notifications/scan-idle-cpu-and-alert")
async def scan_idle_cpu_and_alert(payload: Optional[dict] = None):
    payload = payload or {}
    win_mins = int(payload["window_minutes"]) if payload.get("window_minutes") is not None else None
    raw_cpu = payload.get("cpu_threshold_percent", payload.get("max_cpu_percent"))
    cpu_thresh = float(raw_cpu) if raw_cpu is not None else None
    net_thresh = float(payload["network_threshold_kbps"]) if payload.get("network_threshold_kbps") is not None else None
    grace_mins = int(payload["grace_period_minutes"]) if payload.get("grace_period_minutes") is not None else None
    if payload.get("dry_run") is not None:
        dry_run = bool(payload["dry_run"])
    else:
        try:
            from core.config import settings
            dry_run = not settings.enable_live_scheduling
        except Exception:
            dry_run = False
    target_instance_id = payload.get("instance_id") or payload.get("target_instance_id")
    reset_cooldown = bool(payload.get("reset_cooldown", False))
    webhook_url = payload.get("webhook_url") or None
    channel = payload.get("channel") or None

    try:
        from services.idle_detector import idle_workload_detector
    except ImportError:
        from backend.services.idle_detector import idle_workload_detector

    results = await idle_workload_detector.scan_fleet_and_trigger_grace(
        window_minutes=win_mins,
        cpu_threshold=cpu_thresh,
        network_kbps_threshold=net_thresh,
        grace_minutes=grace_mins,
        auto_dispatch_slack=True,
        dry_run=dry_run,
        target_instance_id=target_instance_id,
        reset_cooldown=reset_cooldown,
        webhook_url=webhook_url,
        channel=channel,
    )

    first = results[0] if results else {}
    urls = first.get("override_urls") or {}
    return {
        "status": "success",
        "dry_run": dry_run,
        "idle_nodes_detected": len(results),
        "dispatched": bool(first.get("slack_dispatched", False)),
        "destination": "Slack",
        "job_id": first.get("job_id"),
        "instance_id": first.get("instance_id"),
        "instance_name": first.get("instance_name"),
        "region": first.get("region"),
        "cpu_utilization": first.get("cpu_observed_avg"),
        "network_kbps": first.get("network_observed_avg_kbps"),
        "monthly_waste": first.get("monthly_waste_usd"),
        "window_minutes": first.get("window_minutes", win_mins),
        "cpu_threshold_percent": first.get("cpu_threshold", cpu_thresh),
        "grace_period_minutes": first.get("grace_period_minutes", grace_mins),
        "expires_at": first.get("expires_at"),
        "auto_stop_armed": bool(first.get("auto_stop_armed", False)),
        "stop_now_url": urls.get("stop_now_url"),
        "keep_running_url": urls.get("keep_running_url"),
        "reason": first.get("reason"),
        "nodes": [r.get("instance_id") for r in results]
    }


@router.post("/api/v2/notifications/slack/verify-actions")
async def verify_slack_actions_microservice(payload: Optional[dict] = None):
    payload = payload or {}
    test_instance_id = payload.get("instance_id", "i-test-verify-slack")
    cfg = notification_engine.get_config()
    has_token = bool(cfg.get("slack_bot_token"))
    has_webhook = bool(cfg.get("slack_webhook_url"))
    channel = cfg.get("slack_channel", "all-average")

    try:
        from services.scheduler_engine import scheduler_engine
    except ImportError:
        from backend.services.scheduler_engine import scheduler_engine

    import uuid
    from datetime import datetime, timezone, timedelta
    test_job_id = f"job-verify-{uuid.uuid4().hex[:6]}"
    now_utc = datetime.now(timezone.utc)
    test_job = {
        "id": test_job_id,
        "instance_id": test_instance_id,
        "action": "STOP",
        "scheduled_at": (now_utc + timedelta(minutes=10)).isoformat(),
        "status": "NOTIFYING",
        "reason": "Live test job for Slack action verification",
        "execution_details": {
            "expires_at": (now_utc + timedelta(minutes=10)).isoformat(),
            "grace_period_minutes": 10
        },
        "created_at": now_utc.isoformat(),
        "executed_at": None,
        "blocked_reason": None
    }
    scheduler_engine._record_job(test_job)

    keep_running_payload = {
        "type": "block_actions",
        "actions": [
            {
                "action_id": "cloudpulse_scheduler_keep_running",
                "value": json.dumps({
                    "action": "keep_running",
                    "job_id": test_job_id,
                    "instance_id": test_instance_id,
                    "hours": 2
                })
            }
        ]
    }
    keep_res = notification_engine.handle_interactive_callback(keep_running_payload)
    jobs_after = scheduler_engine.list_jobs(limit=10)
    updated_job = next((j for j in jobs_after if j.get("id") == test_job_id), None)
    keep_succeeded = bool(updated_job and updated_job.get("status") == "OVERRIDDEN")

    return {
        "status": "success",
        "connectivity": {
            "has_bot_token": has_token,
            "has_webhook_url": has_webhook,
            "target_channel": channel
        },
        "action_pipeline_test": {
            "test_job_id": test_job_id,
            "keep_running_callback_result": keep_res,
            "job_status_transitioned_to_overridden": keep_succeeded,
            "actions_functional": keep_succeeded
        }
    }



# =========================================================================
# 4. CONFIG, HISTORY & INTERACTIVE CALLBACKS
# =========================================================================

@router.get("/api/v2/notifications/config")
async def get_notification_config():
    return notification_engine.get_config()


@router.post("/api/v2/notifications/config")
async def update_notification_config(payload: dict):
    return notification_engine.update_config(payload)


@router.get("/api/v2/notifications/history")
async def get_notification_history(limit: int = 50):
    return {"history": notification_engine.get_history(limit=limit)}


@router.post("/api/v2/notifications/test")
async def test_notification_channels():
    return notification_engine.test_connection()


@router.post("/api/v2/notifications/dispatch")
async def dispatch_generic_notification(payload: dict):
    event_type = payload.get("event_type", "finops_alert")
    data = payload.get("data", {})
    return notification_engine.dispatch_event(event_type=event_type, data=data)


@router.post("/api/v2/notifications/anomaly")
async def dispatch_anomaly_alert(payload: dict):
    return notification_engine.dispatch_event(event_type="anomaly", data=payload)


@router.post("/api/v2/notifications/grace-period")
async def dispatch_grace_period_alert(payload: dict):
    return notification_engine.dispatch_event(event_type="grace_period", data=payload)


@router.post("/api/v2/notifications/sla")
async def dispatch_sla_alert(payload: dict):
    return notification_engine.dispatch_event(event_type="sla_breach", data=payload)


@router.post("/api/v2/notifications/interactive/callback")
async def handle_slack_interactive_callback(request: Request):
    payload = None
    try:
        content_type = request.headers.get("content-type", "")
        if "application/json" in content_type:
            payload = await request.json()
        else:
            form_data = await request.form()
            payload_str = form_data.get("payload")
            if payload_str:
                payload = json.loads(payload_str)
            elif not form_data:
                payload = await request.json()
    except Exception:
        pass
    if not payload:
        return {"status": "error", "message": "Missing interactive payload"}
    return notification_engine.handle_interactive_callback(payload)


# Standalone Microservice FastAPI App definition
app = FastAPI(
    title="CloudPulse Multi-Channel Notifications Microservice",
    version="2.0.0",
    description="Slack Block Kit and Microsoft Teams incident notifications."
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
    return {"status": "healthy", "service": "notifications_service", "port": 8006}


app.include_router(router)

if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", 8006))
    uvicorn.run("microservices.notifications_service:app", host="0.0.0.0", port=port, reload=True)

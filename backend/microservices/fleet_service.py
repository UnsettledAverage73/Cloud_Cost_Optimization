"""
CloudPulse Multi-Cloud & Enterprise Fleet Ingestion Microservice
Port: 8005
Provides AWS Organizations discovery, cross-account IAM role assumption,
CloudFormation onboarding stack automation, and multi-account inventory scans.
"""

import asyncio
import os
import sys
from pathlib import Path
from typing import Optional, Dict, Any, List
import boto3
from botocore.exceptions import BotoCoreError, ClientError, NoCredentialsError
from fastapi import FastAPI, APIRouter, HTTPException, status, Depends, BackgroundTasks
from fastapi.middleware.cors import CORSMiddleware

_backend_dir = Path(__file__).resolve().parent.parent
_repo_dir = _backend_dir.parent
for p in [str(_backend_dir), str(_repo_dir)]:
    if p not in sys.path:
        sys.path.insert(0, p)

try:
    from microservices.shared_state import (
        _db, _connection_state, _activate_connected_account,
        _refresh_live_aws_state, _save_active_credentials,
        _saved_credentials, _public_connection_record, _build_aws_session,
        _build_session_from_credentials, _is_permission_denied, _set_connection_mode,
        clear_session_credentials,
        AWS_CLIENT_CONFIG, connected_accounts, active_credentials,
        is_demo_mode, get_realtime_store
    )
    from schemas import (
        CloudConnectRequest, SSOStartRequest, SSOPollRequest, SSOConnectRequest
    )
    from collectors.fleet_manager import fleet_manager, FleetAccountConfig
    from engines.focus_spec import FOCUSNormalizer
    from onboarding.cloudformation import get_onboarding_package, get_saas_account_id
    from onboarding.sso_oidc import (
        SSOOIDCError,
        start_sso_device_authorization,
        poll_sso_device_token,
        fetch_sso_role_credentials,
    )
    from database.connection import SyncSessionLocal
    from database.models import ConnectedAWSAccount
    from services.rbac_middleware import FinOpsPermission, require_permission
except ImportError:
    from backend.microservices.shared_state import (
        _db, _connection_state, _activate_connected_account,
        _refresh_live_aws_state, _save_active_credentials,
        _saved_credentials, _public_connection_record, _build_aws_session,
        _build_session_from_credentials, _is_permission_denied, _set_connection_mode,
        clear_session_credentials,
        AWS_CLIENT_CONFIG, connected_accounts, active_credentials,
        is_demo_mode, get_realtime_store
    )
    from backend.schemas import (
        CloudConnectRequest, SSOStartRequest, SSOPollRequest, SSOConnectRequest
    )
    from backend.collectors.fleet_manager import fleet_manager, FleetAccountConfig
    from backend.engines.focus_spec import FOCUSNormalizer
    from backend.onboarding.cloudformation import get_onboarding_package, get_saas_account_id
    from backend.onboarding.sso_oidc import (
        SSOOIDCError,
        start_sso_device_authorization,
        poll_sso_device_token,
        fetch_sso_role_credentials,
    )
    from backend.database.connection import SyncSessionLocal
    from backend.database.models import ConnectedAWSAccount
    from backend.services.rbac_middleware import FinOpsPermission, require_permission

router = APIRouter(tags=["Fleet & Multi-Cloud Ingestion Microservice"])


# =========================================================================
# 1. CLOUD CONNECTION & ACTIVE CREDENTIALS
# =========================================================================

@router.get("/api/v1/connect-cloud/state")
async def get_connect_state():
    return _connection_state()


@router.post("/api/v1/connect-cloud/disconnect")
async def disconnect_cloud_session():
    """Clears connected cloud credentials and cached inventory for the caller's browser session."""
    clear_session_credentials()
    return {
        "status": "success",
        "message": "Disconnected cloud account for this session.",
        "connection": _connection_state(),
    }


@router.post("/api/v1/connect-cloud/switch")
async def switch_connected_account(payload: dict, background_tasks: BackgroundTasks):
    selector = {
        "provider": payload.get("provider"),
        "account_name": payload.get("account_name"),
        "region": payload.get("region"),
        "role_arn": payload.get("role_arn"),
        "access_key": payload.get("access_key") or payload.get("access_key_last4") or "",
    }
    match = _activate_connected_account(selector)
    if _should_defer_connect_refresh():
        try:
            from core.session_ctx import current_session_id
        except ImportError:
            from backend.core.session_ctx import current_session_id
        _set_connection_mode("syncing")
        background_tasks.add_task(_run_deferred_aws_refresh, current_session_id.get())
        connection = _connection_state()
        return {
            "status": "success",
            "message": "Switched AWS account. Refreshing inventory in background.",
            "sync_in_progress": True,
            "access_mode": "syncing",
            "connection": connection,
            "connected_accounts": connection.get("connected_accounts", []),
            "matched_account": _public_connection_record(match),
        }

    refresh_ok = await asyncio.to_thread(_refresh_live_aws_state, True)
    if not refresh_ok:
        _set_connection_mode("limited", warning="AWS access limited")
        connection = _connection_state()
        return {
            "status": "success",
            "message": "Switched AWS account with limited access",
            "warning": "AWS access limited",
            "access_mode": "limited",
            "connection": connection,
            "connected_accounts": connection.get("connected_accounts", []),
            "matched_account": _public_connection_record(match),
        }
    _set_connection_mode("live")
    connection = _connection_state()
    return {
        "status": "success",
        "message": "Switched AWS account",
        "connection": connection,
        "connected_accounts": connection.get("connected_accounts", []),
        "matched_account": _public_connection_record(match),
    }


def _validate_aws_credentials_or_raise(credentials: CloudConnectRequest) -> Dict[str, str]:
    """
    Validates AWS connection inputs and verifies live identity via `sts:GetCallerIdentity`
    BEFORE persisting credentials as connected.
    """
    auth_method = (credentials.auth_method or "keys").strip().lower()

    if auth_method == "builder_id":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=(
                "AWS Builder ID is a personal developer identity for Amazon Q, CodeCatalyst, "
                "and Skill Builder and cannot directly query AWS account resources or billing APIs. "
                "To connect your AWS account, sign in with an AWS Free Tier account using "
                "Cross-Account IAM Role (iam_role), IAM User Access Keys (keys), Temporary STS "
                "credentials (learner_lab), or AWS IAM Identity Center (sso)."
            ),
        )

    if auth_method == "iam_role":
        if not (credentials.role_arn or "").strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="role_arn is required for IAM Role (Cross-Account AssumeRole) connections.",
            )
    elif auth_method == "learner_lab":
        if not (credentials.access_key and credentials.secret_key):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="access_key and secret_key are required for Temporary STS / Learner Lab connections.",
            )
        if not (credentials.session_token or "").strip():
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="A non-empty session_token is required for Temporary STS / Learner Lab credentials.",
            )
    elif auth_method == "sso":
        if not (credentials.access_key and credentials.secret_key and (credentials.session_token or "").strip()):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=(
                    "SSO connections require temporary STS credentials or must be completed via "
                    "POST /api/v1/connect-cloud/sso/start -> /sso/poll -> /sso/connect."
                ),
            )
    elif auth_method == "keys":
        if not (credentials.access_key and credentials.secret_key):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="access_key and secret_key are required for IAM Access Keys connections.",
            )

    candidate_profile = {
        "provider": credentials.provider,
        "account_name": credentials.account_name,
        "auth_method": auth_method,
        "access_key": credentials.access_key,
        "secret_key": credentials.secret_key,
        "session_token": credentials.session_token,
        "role_arn": credentials.role_arn,
        "external_id": credentials.external_id,
        "region": credentials.region,
    }

    try:
        session = _build_session_from_credentials(candidate_profile)
    except PermissionError as exc:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    if session is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Could not construct an AWS session from the provided credentials.",
        )

    try:
        sts = session.client("sts", config=AWS_CLIENT_CONFIG)
        identity = sts.get_caller_identity()
        return {
            "account_id": identity.get("Account", ""),
            "caller_arn": identity.get("Arn", ""),
            "user_id": identity.get("UserId", ""),
        }
    except ClientError as exc:
        err = exc.response.get("Error", {})
        code = err.get("Code", "ClientError")
        msg = err.get("Message", str(exc))
        if code in {"InvalidClientTokenId", "SignatureDoesNotMatch", "ExpiredToken", "ExpiredTokenException", "UnrecognizedClientException", "AuthFailure"}:
            http_status = status.HTTP_401_UNAUTHORIZED
        elif "AccessDenied" in code or "Unauthorized" in code:
            http_status = status.HTTP_403_FORBIDDEN
        else:
            http_status = status.HTTP_400_BAD_REQUEST
        raise HTTPException(
            status_code=http_status,
            detail=f"AWS credential verification failed [{code}]: {msg}. Check your keys, session token, or IAM role trust policy.",
        )
    except NoCredentialsError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="No valid AWS credentials were found. Supply valid IAM keys, STS session credentials, or a base role for AssumeRole.",
        )
    except BotoCoreError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Unable to reach AWS STS to verify credentials: {exc}",
        )


def _should_defer_connect_refresh() -> bool:
    explicit = os.getenv("DEFER_CONNECT_REFRESH", "").strip().lower()
    if explicit in ("true", "1", "yes"):
        return True
    if explicit in ("false", "0", "no"):
        return False
    return os.getenv("RENDER", "").strip().lower() in ("true", "1", "yes")


def _run_deferred_aws_refresh(session_id: Optional[str]):
    """Runs the initial AWS inventory refresh in a background thread scoped to the caller's session."""
    try:
        from core.session_ctx import current_session_id, is_http_request
    except ImportError:
        from backend.core.session_ctx import current_session_id, is_http_request
    sid_tok = current_session_id.set(session_id)
    http_tok = is_http_request.set(True)
    try:
        ok = _refresh_live_aws_state(force=True)
        if not ok:
            _set_connection_mode(
                "limited",
                warning="Connected via STS GetCallerIdentity, but some inventory services reported limited permissions.",
            )
        else:
            _set_connection_mode("live")
    except Exception:
        _set_connection_mode("limited", warning="Connected via STS, initial inventory scan encountered an error.")
    finally:
        current_session_id.reset(sid_tok)
        is_http_request.reset(http_tok)


def _finalize_aws_connection(
    credentials: CloudConnectRequest,
    identity: Dict[str, str],
    background_tasks: Optional[BackgroundTasks] = None,
) -> Dict[str, Any]:
    _save_active_credentials(
        credentials,
        aws_account_id=identity.get("account_id"),
        caller_arn=identity.get("caller_arn"),
    )
    if background_tasks is not None and _should_defer_connect_refresh():
        try:
            from core.session_ctx import current_session_id
        except ImportError:
            from backend.core.session_ctx import current_session_id
        _set_connection_mode("syncing")
        background_tasks.add_task(_run_deferred_aws_refresh, current_session_id.get())
        return {
            "status": "success",
            "message": "Connected to AWS account. Initial inventory sync started in the background.",
            "sync_in_progress": True,
            "aws_account_id": identity.get("account_id"),
            "caller_arn": identity.get("caller_arn"),
            "connection": _connection_state(),
        }

    refresh_ok = _refresh_live_aws_state(force=True)
    if not refresh_ok:
        _set_connection_mode(
            "limited",
            warning="Connected via STS GetCallerIdentity, but some inventory services reported limited permissions.",
        )
    else:
        _set_connection_mode("live")

    return {
        "status": "success",
        "message": "Connected to AWS account" if refresh_ok else "Connected to AWS account with limited permissions",
        "aws_account_id": identity.get("account_id"),
        "caller_arn": identity.get("caller_arn"),
        "connection": _connection_state(),
    }


@router.get("/api/v1/connect-cloud/capabilities")
async def get_connect_capabilities():
    saas_account_id = get_saas_account_id()
    return {
        "provider": "AWS",
        "saas_account_id": saas_account_id,
        "auth_methods": [
            {
                "id": "iam_role",
                "label": "Cross-Account IAM Role (Recommended for Free Tier & Production)",
                "supports_free_tier": True,
                "requires_static_keys": False,
                "supports_quick_create": True,
            },
            {
                "id": "sso",
                "label": "AWS IAM Identity Center (SSO OIDC)",
                "supports_free_tier": True,
                "requires_static_keys": False,
                "supports_device_flow": True,
            },
            {
                "id": "keys",
                "label": "IAM User Access Keys (Read-Only)",
                "supports_free_tier": True,
                "requires_static_keys": True,
            },
            {
                "id": "learner_lab",
                "label": "Temporary STS / AWS Academy Learner Lab",
                "supports_free_tier": True,
                "requires_session_token": True,
            },
            {
                "id": "builder_id",
                "label": "AWS Builder ID (Unsupported for Account Resources/Billing)",
                "supported": False,
                "guidance": (
                    "AWS Builder ID is a personal developer identity for Amazon Q, CodeCatalyst, "
                    "and Skill Builder. Connect an AWS Free Tier Account (IAM Role, Keys, or STS) "
                    "or IAM Identity Center (SSO) instead."
                ),
            },
        ],
        "defaults": {
            "free_tier_safe_mode": True,
            "include_all_regions": True,
            "enable_cost_explorer": False,
            "cost_explorer_cost_per_request_usd": 0.01,
        },
    }


@router.post("/api/v1/connect-cloud/sso/start")
async def sso_start(payload: SSOStartRequest):
    try:
        return start_sso_device_authorization(
            sso_start_url=payload.sso_start_url,
            sso_region=payload.sso_region,
        )
    except SSOOIDCError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)


@router.post("/api/v1/connect-cloud/sso/poll")
async def sso_poll(payload: SSOPollRequest):
    try:
        return poll_sso_device_token(
            client_id=payload.client_id,
            client_secret=payload.client_secret,
            device_code=payload.device_code,
            sso_region=payload.sso_region,
        )
    except SSOOIDCError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)


@router.post("/api/v1/connect-cloud/sso/connect", status_code=status.HTTP_200_OK)
async def sso_connect(payload: SSOConnectRequest, background_tasks: BackgroundTasks):
    target_account_id = (payload.sso_account_id or payload.account_id or "").strip()
    target_role_name = (payload.sso_role_name or payload.role_name or "").strip()
    if not target_account_id or not target_role_name:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Both account_id (or sso_account_id) and role_name (or sso_role_name) are required.",
        )

    try:
        temp_creds = await asyncio.to_thread(
            fetch_sso_role_credentials,
            access_token=payload.access_token,
            account_id=target_account_id,
            role_name=target_role_name,
            sso_region=payload.sso_region,
        )
    except SSOOIDCError as exc:
        raise HTTPException(status_code=exc.status_code, detail=exc.message)

    connect_req = CloudConnectRequest(
        provider="AWS",
        account_name=payload.account_name or f"SSO-{target_account_id}",
        auth_method="sso",
        access_key=temp_creds["access_key"],
        secret_key=temp_creds["secret_key"],
        session_token=temp_creds["session_token"],
        region=payload.region or payload.sso_region or "us-east-1",
        sso_start_url=payload.sso_start_url,
        sso_region=payload.sso_region,
        sso_account_id=target_account_id,
        sso_role_name=target_role_name,
        free_tier_safe_mode=payload.free_tier_safe_mode,
        include_all_regions=payload.include_all_regions,
        enable_cost_explorer=payload.enable_cost_explorer,
    )
    identity = await asyncio.to_thread(_validate_aws_credentials_or_raise, connect_req)
    if _should_defer_connect_refresh():
        return _finalize_aws_connection(connect_req, identity, background_tasks=background_tasks)
    return await asyncio.to_thread(_finalize_aws_connection, connect_req, identity)


@router.post("/api/accounts/connect")
@router.post("/api/v1/connect-cloud", status_code=status.HTTP_200_OK)
async def connect_cloud_credentials(
    credentials: CloudConnectRequest,
    background_tasks: BackgroundTasks,
    _identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_ACCOUNTS)),
):
    if (credentials.provider or "").strip().upper() != "AWS":
        _save_active_credentials(credentials)
        return {
            "status": "success",
            "message": f"Connected to {credentials.provider} provider",
            "connection": _connection_state(),
        }

    identity = await asyncio.to_thread(_validate_aws_credentials_or_raise, credentials)
    if _should_defer_connect_refresh():
        return _finalize_aws_connection(credentials, identity, background_tasks=background_tasks)
    return await asyncio.to_thread(_finalize_aws_connection, credentials, identity)


@router.post("/api/v1/demo/enable")
async def enable_demo_mode():
    from microservices import shared_state
    try:
        from data.cloud_simulator import CloudSimulator
    except ImportError:
        from backend.data.cloud_simulator import CloudSimulator
    bucket = shared_state._active_bucket()
    if bucket is not None:
        bucket["is_demo_mode"] = True
    else:
        shared_state.is_demo_mode = True
    simulated_env = CloudSimulator.generate_full_environment()
    _db().update(simulated_env)
    return {
        "status": "success",
        "demo_mode": True,
        "message": "Realistic multi-cloud simulated environment loaded successfully."
    }


@router.post("/api/v1/demo/disable")
async def disable_demo_mode():
    from microservices import shared_state
    bucket = shared_state._active_bucket()
    if bucket is not None:
        bucket["is_demo_mode"] = False
    else:
        shared_state.is_demo_mode = False
    return {"status": "success", "demo_mode": False}


# =========================================================================
# 2. ONBOARDING & CLOUDFORMATION
# =========================================================================

@router.get("/api/v2/onboarding/cloudformation")
async def get_cloudformation_template(
    account_id: str = "123456789012",
    external_id: Optional[str] = None,
    allow_remediation: bool = False,
    region: str = "us-east-1",
):
    return get_onboarding_package(
        org_id=account_id,
        allow_remediation=allow_remediation,
        external_id=external_id,
        region=region,
    )


@router.post("/api/v2/onboarding/accounts")
async def onboard_account(
    payload: dict,
    _identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_ACCOUNTS)),
):
    role_arn = payload.get("role_arn")
    external_id = payload.get("external_id")
    account_name = payload.get("account_name", "AWS Account")
    region = payload.get("region", "us-east-1")

    if not role_arn:
        raise HTTPException(status_code=400, detail="role_arn is required")

    session = SyncSessionLocal()
    try:
        acct = ConnectedAWSAccount(
            account_id=role_arn.split(":")[4] if len(role_arn.split(":")) > 4 else "unknown",
            account_name=account_name,
            role_arn=role_arn,
            external_id=external_id,
            status="active"
        )
        session.add(acct)
        session.commit()
        return {"status": "success", "account_id": acct.account_id, "id": str(acct.id)}
    except Exception as e:
        session.rollback()
        return {"status": "enrolled", "account_name": account_name, "role_arn": role_arn}
    finally:
        session.close()


@router.get("/api/v2/onboarding/accounts")
async def list_onboarded_accounts():
    session = SyncSessionLocal()
    try:
        accts = session.query(ConnectedAWSAccount).all()
        return {"count": len(accts), "accounts": [a.to_dict() for a in accts]}
    finally:
        session.close()


# =========================================================================
# 3. ENTERPRISE FLEET MANAGER APIS
# =========================================================================

@router.get("/api/v2/fleet/accounts")
async def get_fleet_accounts():
    accounts = [acc.to_dict() for acc in fleet_manager.accounts.values()]
    if not accounts:
        accounts = [{
            "account_id": "default-account",
            "account_name": "Primary AWS Environment",
            "region": "us-east-1",
            "auth_type": "active_session",
            "is_management_account": True
        }]
    return {"total_accounts": len(accounts), "accounts": accounts}


@router.post("/api/v2/fleet/accounts")
async def register_fleet_account(
    payload: dict,
    _identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_ACCOUNTS)),
):
    acc_id = payload.get("account_id")
    if not acc_id:
        raise HTTPException(status_code=400, detail="account_id is required")
    cfg = FleetAccountConfig(
        account_id=acc_id,
        account_name=payload.get("account_name", f"Account-{acc_id}"),
        role_arn=payload.get("role_arn"),
        external_id=payload.get("external_id"),
        region=payload.get("region", "us-east-1"),
        access_key=payload.get("access_key"),
        secret_key=payload.get("secret_key"),
        session_token=payload.get("session_token"),
        is_management_account=bool(payload.get("is_management_account", False))
    )
    fleet_manager.register_account(cfg)
    return {"status": "success", "account": cfg.to_dict()}


@router.post("/api/v2/fleet/discover")
async def discover_fleet_accounts(
    payload: Optional[dict] = None,
    _identity: Dict[str, Any] = Depends(require_permission(FinOpsPermission.MANAGE_ACCOUNTS)),
):
    payload = payload or {}
    role_name = payload.get("role_name", "CloudPulseReadOnlyRole")
    external_id = payload.get("external_id", "CloudPulseEnterpriseSecurityId")
    session = _build_aws_session()
    discovered = fleet_manager.discover_organization_accounts(
        management_session=session,
        role_name=role_name,
        external_id=external_id
    )
    return {
        "status": "success",
        "discovered_count": len(discovered),
        "accounts": [acc.to_dict() for acc in discovered]
    }


@router.get("/api/v2/fleet/summary")
async def get_fleet_summary(force_refresh: bool = False):
    summary = fleet_manager.get_fleet_summary(force_refresh=force_refresh)
    if not summary or not summary.get("accounts_scanned"):
        db = _db()
        nodes = db.get("nodes", []) or db.get("compute", {}).get("nodes", [])
        vols = db.get("ebs_volumes", []) or db.get("ec2_other_resources", {}).get("ebs_volumes", [])
        eips = db.get("elastic_ips", []) or db.get("ec2_other_resources", {}).get("elastic_ips", [])
        focus_recs = FOCUSNormalizer.normalize_inventory(db)
        total_spend = round(sum(float(n.get("cost") or 0.0) for n in nodes), 2)
        total_waste = round(
            sum(float(v.get("cost") or 0.0) for v in vols if v.get("is_orphaned"))
            + sum(float(e.get("cost") or 3.65) for e in eips if e.get("is_unattached")),
            2,
        )
        return {
            "total_accounts_registered": len(fleet_manager.accounts),
            "accounts_scanned": 1 if nodes or vols or eips else 0,
            "successful_scans": 1 if nodes or vols or eips else 0,
            "failed_scans": 0,
            "total_fleet_monthly_spend": total_spend,
            "total_wasted_monthly_spend": total_waste,
            "total_fleet_nodes": len(nodes),
            "total_fleet_volumes": len(vols),
            "total_fleet_eips": len(eips),
            "total_focus_records": len(focus_recs),
            "scan_duration_seconds": 0.0,
            "scanned_accounts": [
                {
                    "account_id": (db.get("metadata") or {}).get("account_id") or "default",
                    "account_name": (db.get("metadata") or {}).get("account_name") or "Active Session",
                    "status": "success",
                    "monthly_spend": total_spend,
                    "wasted_monthly_spend": total_waste,
                }
            ] if (nodes or vols or eips) else [],
        }
    return summary


@router.post("/api/v2/fleet/scan")
async def trigger_fleet_scan():
    results = fleet_manager.scan_all_accounts_parallel(max_workers=5)
    return {
        "status": "complete",
        "scanned_accounts_count": len(results),
        "results": results
    }


@router.get("/api/v2/fleet/focus-records")
async def get_fleet_focus_records():
    db = _db()
    records = FOCUSNormalizer.normalize_inventory(db)
    return {
        "specification": "FOCUS 1.0",
        "record_count": len(records),
        "total_records": len(records),
        "records": records
    }


# Standalone Microservice FastAPI App definition
app = FastAPI(
    title="CloudPulse Fleet Ingestion & Multi-Cloud Microservice",
    version="2.0.0",
    description="AWS Organizations onboarding and multi-account parallel fleet scanning."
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
    return {"status": "healthy", "service": "fleet_service", "port": 8005}


app.include_router(router)

if __name__ == "__main__":
    import uvicorn
    port = int(os.getenv("PORT", 8005))
    uvicorn.run("microservices.fleet_service:app", host="0.0.0.0", port=port, reload=True)

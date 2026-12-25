"""
CloudPulse Microservices Shared State & Cloud Ingestion Utilities
Provides thread-safe access to live inventory, session persistence,
and normalization adapters used across distributed microservice domains.
"""

import os
import sys
import json
import time
import inspect
import threading
import copy
from pathlib import Path
from datetime import datetime, timedelta, timezone
from typing import Dict, Any, List, Optional, Union

import boto3
from botocore.exceptions import BotoCoreError, ClientError
from botocore.config import Config
from fastapi import HTTPException

# Safe import resolvers
try:
    from core.state import REALTIME_STORE, get_realtime_store, resolve_active_inventory
    from schemas import CloudConnectRequest
    from collectors.orchestrator import AWSDataIngestionOrchestrator
    from collectors.instance_categorizer import categorize_instance, summarize_categorized_nodes
    from engines.finops_analyzer import FinOpsAnalyzer
    from services.finops_agent import FinOpsAgent
    from services.notifier import FinOpsNotifier
    from onboarding.assume_role import CrossAccountRoleManager
    from services.llm_engine import llm_engine
except ImportError:
    from backend.core.state import REALTIME_STORE, get_realtime_store, resolve_active_inventory
    from backend.schemas import CloudConnectRequest
    from backend.collectors.orchestrator import AWSDataIngestionOrchestrator
    from backend.collectors.instance_categorizer import categorize_instance, summarize_categorized_nodes
    from backend.engines.finops_analyzer import FinOpsAnalyzer
    from backend.services.finops_agent import FinOpsAgent
    from backend.services.notifier import FinOpsNotifier
    from backend.onboarding.assume_role import CrossAccountRoleManager
    try:
        from backend.services.llm_engine import llm_engine
    except ImportError:
        llm_engine = None

STATE_FILE = Path(__file__).resolve().parent.parent / ".cloudpulse_state.json"

active_credentials: Dict[str, Any] = {}
connected_accounts: List[Dict[str, Any]] = []
last_live_error: str = ""
is_demo_mode: bool = False
revoked_security_groups: set = set()

_last_live_refresh_time: float = 0.0
_DEFAULT_REFRESH_LOCK = threading.Lock()
LIVE_CACHE_TTL_SECONDS: float = 180.0

# Per-browser/per-device isolated session buckets (prevents cross-device account leaks)
_SESSION_LOCK = threading.Lock()
_SESSION_TTL_SECONDS: float = 86400.0
_MAX_SESSION_BUCKETS: int = 500
_session_buckets: Dict[str, Dict[str, Any]] = {}


def _get_session_ctx():
    try:
        from core.session_ctx import current_session_id, is_http_request, is_production_runtime
    except ImportError:
        from backend.core.session_ctx import current_session_id, is_http_request, is_production_runtime
    return current_session_id, is_http_request, is_production_runtime


def _new_empty_store() -> Dict[str, Any]:
    return copy.deepcopy({
        "nodes": [],
        "ebs_volumes": [],
        "ebs_snapshots": [],
        "s3_buckets": [],
        "rds_instances": [],
        "rds_clusters": [],
        "rds_manual_snapshots": [],
        "elastic_ips": [],
        "nat_gateways": [],
        "vpc_endpoints": [],
        "network_interfaces": [],
        "load_balancers": [],
        "security_groups": [],
        "amis": [],
        "cloudwatch_log_groups": [],
        "daily_spend": [],
        "service_breakdown": [],
        "summary": {
            "monthly_spend": 0.0,
            "total_nodes": 0,
            "running_nodes": 0,
            "stopped_nodes": 0,
            "wasted_monthly_spend": 0.0,
            "critical_security_risks": 0,
            "last_synced": None,
        },
        "applied_optimizations": [],
        "telemetry": [],
        "metadata": {
            "region": "us-east-1",
            "timestamp": None,
            "organization": "CloudPulse Realtime",
        },
    })


def _new_session_bucket() -> Dict[str, Any]:
    return {
        "active_credential": None,
        "connected_accounts": [],
        "revoked_security_groups": set(),
        "last_live_refresh_time": 0.0,
        "last_live_error": "",
        "is_demo_mode": False,
        "store": _new_empty_store(),
        "refresh_lock": threading.Lock(),
        "last_seen": time.time(),
    }


def _get_db_session_models():
    try:
        from database.connection import SyncSessionLocal
        from database.models import BrowserSessionRecord
    except ImportError:
        try:
            from backend.database.connection import SyncSessionLocal
            from backend.database.models import BrowserSessionRecord
        except ImportError:
            return None, None
    return SyncSessionLocal, BrowserSessionRecord


def _load_session_bucket_from_db(sid: str) -> Optional[Dict[str, Any]]:
    if not sid:
        return None
    SyncSessionLocal, BrowserSessionRecord = _get_db_session_models()
    if not SyncSessionLocal or not BrowserSessionRecord:
        return None
    db = None
    try:
        db = SyncSessionLocal()
        row = db.query(BrowserSessionRecord).filter(BrowserSessionRecord.session_id == sid).first()
        if not row:
            return None
        now_dt = datetime.now(timezone.utc)
        expires_at = row.expires_at
        if expires_at is not None:
            if expires_at.tzinfo is None:
                expires_at = expires_at.replace(tzinfo=timezone.utc)
            if expires_at <= now_dt:
                db.delete(row)
                db.commit()
                return None

        payload = row.encrypted_payload or {}
        vault = _get_vault()
        bucket = _new_session_bucket()
        active_conn = payload.get("active_connection")
        if isinstance(active_conn, dict) and active_conn:
            bucket["active_credential"] = vault.decrypt_dict_fields(active_conn)

        accounts = payload.get("connected_accounts", [])
        if isinstance(accounts, list):
            bucket["connected_accounts"] = [
                vault.decrypt_dict_fields(item) for item in accounts if isinstance(item, dict)
            ]

        revoked = payload.get("revoked_security_groups", [])
        if isinstance(revoked, list):
            bucket["revoked_security_groups"].update(revoked)

        bucket["is_demo_mode"] = bool(payload.get("is_demo_mode", False))
        bucket["last_seen"] = time.time()
        return bucket
    except Exception:
        return None
    finally:
        if db is not None:
            try:
                db.close()
            except Exception:
                pass


def _persist_session_bucket(sid: Optional[str], bucket: Optional[Dict[str, Any]]) -> None:
    if not sid or bucket is None:
        return
    SyncSessionLocal, BrowserSessionRecord = _get_db_session_models()
    if not SyncSessionLocal or not BrowserSessionRecord:
        return
    db = None
    try:
        vault = _get_vault()
        raw_active = bucket.get("active_credential")
        enc_active = vault.encrypt_dict_fields(raw_active) if isinstance(raw_active, dict) else None
        enc_accounts = [
            vault.encrypt_dict_fields(item)
            for item in (bucket.get("connected_accounts") or [])
            if isinstance(item, dict)
        ]
        now_dt = datetime.now(timezone.utc)
        expires_at = now_dt + timedelta(seconds=_SESSION_TTL_SECONDS)
        payload = {
            "encryption": "fernet-v1",
            "active_connection": enc_active,
            "connected_accounts": enc_accounts,
            "revoked_security_groups": list(bucket.get("revoked_security_groups") or []),
            "is_demo_mode": bool(bucket.get("is_demo_mode", False)),
        }
        db = SyncSessionLocal()
        row = db.query(BrowserSessionRecord).filter(BrowserSessionRecord.session_id == sid).first()
        if row is None:
            row = BrowserSessionRecord(
                session_id=sid,
                encrypted_payload=payload,
                expires_at=expires_at,
                updated_at=now_dt,
            )
            db.add(row)
        else:
            row.encrypted_payload = payload
            row.expires_at = expires_at
            row.updated_at = now_dt
        db.commit()
    except Exception:
        if db is not None:
            try:
                db.rollback()
            except Exception:
                pass
    finally:
        if db is not None:
            try:
                db.close()
            except Exception:
                pass


def _delete_session_bucket_from_db(sid: Optional[str]) -> None:
    if not sid:
        return
    SyncSessionLocal, BrowserSessionRecord = _get_db_session_models()
    if not SyncSessionLocal or not BrowserSessionRecord:
        return
    db = None
    try:
        db = SyncSessionLocal()
        db.query(BrowserSessionRecord).filter(BrowserSessionRecord.session_id == sid).delete()
        db.commit()
    except Exception:
        if db is not None:
            try:
                db.rollback()
            except Exception:
                pass
    finally:
        if db is not None:
            try:
                db.close()
            except Exception:
                pass


def _active_bucket() -> Optional[Dict[str, Any]]:
    """
    Returns an isolated session bucket for browser HTTP clients so accounts never leak across devices.
    Returns None for local non-HTTP Python/CLI/test calls (preserving legacy 'default' behavior).
    """
    sid_ctx, http_ctx, is_prod_fn = _get_session_ctx()
    sid = sid_ctx.get()
    if sid:
        now = time.time()
        with _SESSION_LOCK:
            # Periodic TTL eviction
            if len(_session_buckets) > _MAX_SESSION_BUCKETS:
                stale = [k for k, v in _session_buckets.items() if now - v.get("last_seen", 0) > _SESSION_TTL_SECONDS]
                for k in stale:
                    _session_buckets.pop(k, None)
                if len(_session_buckets) > _MAX_SESSION_BUCKETS:
                    oldest_key = min(_session_buckets, key=lambda k: _session_buckets[k].get("last_seen", 0))
                    _session_buckets.pop(oldest_key, None)

            bucket = _session_buckets.get(sid)
            if bucket is not None:
                bucket["last_seen"] = now
                return bucket

        # Hydrate from durable DB outside lock if server restarted or worker switched
        loaded_bucket = _load_session_bucket_from_db(sid)
        with _SESSION_LOCK:
            bucket = _session_buckets.get(sid)
            if bucket is None:
                bucket = loaded_bucket if loaded_bucket is not None else _new_session_bucket()
                _session_buckets[sid] = bucket
            else:
                bucket["last_seen"] = now
            return bucket

    # On production/Render, an HTTP request without a session header gets a blank ephemeral bucket
    # so it can NEVER view or mutate another visitor's global 'default' AWS account.
    if http_ctx.get() and is_prod_fn():
        return _new_session_bucket()
    return None


def clear_session_credentials():
    """Clears connected credentials and inventory for the current session (or default in non-session mode)."""
    global _last_live_refresh_time, last_live_error, is_demo_mode
    bucket = _active_bucket()
    if bucket is not None:
        bucket["active_credential"] = None
        bucket["connected_accounts"].clear()
        bucket["revoked_security_groups"].clear()
        bucket["last_live_refresh_time"] = 0.0
        bucket["last_live_error"] = ""
        bucket["is_demo_mode"] = False
        bucket["store"] = _new_empty_store()
        sid = _get_session_ctx()[0].get()
        _delete_session_bucket_from_db(sid)
        return

    active_credentials.pop("default", None)
    connected_accounts.clear()
    revoked_security_groups.clear()
    _last_live_refresh_time = 0.0
    last_live_error = ""
    is_demo_mode = False
    _persist_state()

AWS_CLIENT_CONFIG = Config(
    connect_timeout=3,
    read_timeout=8,
    retries={"max_attempts": 1, "mode": "standard"},
)

_INSTANCE_MONTHLY_RATES = {
    "t3.nano": 3.80,
    "t3.micro": 7.60,
    "t3.small": 15.20,
    "t3.medium": 30.40,
    "t3.large": 60.80,
}

finops_agent = FinOpsAgent(data_store=REALTIME_STORE)
finops_notifier = FinOpsNotifier()
role_manager = CrossAccountRoleManager()


def _db() -> Dict[str, Any]:
    bucket = _active_bucket()
    if bucket is not None:
        return bucket["store"]
    return get_realtime_store()


def update_instance_state_everywhere(
    instance_id: str,
    new_state: str,
    account_id: Optional[str] = None,
    region: Optional[str] = None,
) -> Dict[str, Any]:
    """
    Updates an instance's state across matching isolated session buckets and global store
    (only matching buckets that own the instance or account_id, preserving session isolation).
    Invalidates cache timestamps so subsequent full refreshes pull fresh AWS data.
    Returns matched session IDs (None represents global store) and previous state if known.
    """
    global _last_live_refresh_time
    clean_state = str(new_state).lower().strip()
    matched_sessions = set()
    previous_state: Optional[str] = None
    updated_count = 0

    def _apply_to_store(store: Dict[str, Any], meta_account: Optional[str] = None) -> bool:
        nonlocal previous_state, updated_count
        if account_id and meta_account and str(meta_account) != str(account_id):
            return False
        hit = False
        for node in store.get("nodes", []):
            if node.get("instance_id") == instance_id:
                if previous_state is None:
                    previous_state = node.get("state")
                node["state"] = clean_state
                if region and not node.get("region"):
                    node["region"] = region
                updated_count += 1
                hit = True
        if hit:
            nodes = store.get("nodes", [])
            running = sum(1 for n in nodes if str(n.get("state", "")).lower() == "running")
            summary = store.setdefault("summary", {})
            summary["total_nodes"] = len(nodes)
            summary["running_nodes"] = running
            summary["stopped_nodes"] = max(0, len(nodes) - running)
            summary["last_synced"] = datetime.now(timezone.utc).isoformat()
        return hit

    with _SESSION_LOCK:
        for sid, bucket in list(_session_buckets.items()):
            cred_acct = (bucket.get("active_credential") or {}).get("account_id") or (bucket["store"].get("metadata") or {}).get("account_id")
            if _apply_to_store(bucket["store"], cred_acct):
                bucket["last_live_refresh_time"] = 0.0
                matched_sessions.add(sid)

    global_store = get_realtime_store()
    global_acct = (active_credentials.get("default") or {}).get("account_id") or (global_store.get("metadata") or {}).get("account_id")
    if _apply_to_store(global_store, global_acct):
        _last_live_refresh_time = 0.0
        matched_sessions.add(None)

    return {
        "updated_count": updated_count,
        "previous_state": previous_state,
        "matched_session_ids": matched_sessions,
    }


def _get_vault():
    try:
        from core.secrets import secret_vault
    except ImportError:
        from backend.core.secrets import secret_vault
    return secret_vault


def _load_persisted_state():
    global active_credentials, connected_accounts, revoked_security_groups
    if not STATE_FILE.exists():
        return

    try:
        state = json.loads(STATE_FILE.read_text())
    except Exception:
        return

    vault = _get_vault()
    active = state.get("active_connection")
    needs_migration = False
    if isinstance(active, dict) and active:
        for field in ("access_key", "secret_key", "session_token", "external_id"):
            val = active.get(field)
            if isinstance(val, str) and val and not val.startswith("enc:"):
                needs_migration = True
        active_credentials["default"] = vault.decrypt_dict_fields(active)

    accounts = state.get("connected_accounts", [])
    if isinstance(accounts, list):
        decrypted_accounts = []
        for item in accounts:
            if not isinstance(item, dict):
                continue
            for field in ("access_key", "secret_key", "session_token", "external_id"):
                val = item.get(field)
                if isinstance(val, str) and val and not val.startswith("enc:"):
                    needs_migration = True
            decrypted_accounts.append(vault.decrypt_dict_fields(item))
        connected_accounts[:] = decrypted_accounts

    revoked = state.get("revoked_security_groups", [])
    if isinstance(revoked, list):
        revoked_security_groups.update(revoked)

    if needs_migration:
        _persist_state()


def _persist_state():
    vault = _get_vault()
    raw_active = active_credentials.get("default")
    enc_active = vault.encrypt_dict_fields(raw_active) if isinstance(raw_active, dict) else raw_active
    enc_accounts = [
        vault.encrypt_dict_fields(item) if isinstance(item, dict) else item
        for item in connected_accounts
    ]
    state = {
        "encryption": "fernet-v1",
        "active_connection": enc_active,
        "connected_accounts": enc_accounts,
        "revoked_security_groups": list(revoked_security_groups),
    }
    try:
        STATE_FILE.write_text(json.dumps(state, indent=2, default=str))
    except Exception:
        pass


_load_persisted_state()


def _connection_signature(payload: dict) -> tuple:
    ak_tail = (payload.get("access_key") or payload.get("access_key_last4") or "").strip()[-4:]
    return (
        (payload.get("provider") or "").lower(),
        (payload.get("account_name") or "").strip().lower(),
        (payload.get("region") or "").strip().lower(),
        (payload.get("role_arn") or "").strip().lower(),
        ak_tail,
    )


def _public_connection_record(payload: dict) -> dict:
    access_key = (payload.get("access_key") or "").strip()
    secret_key = (payload.get("secret_key") or "").strip()
    session_token = (payload.get("session_token") or "").strip()
    access_key_last4 = payload.get("access_key_last4") or (access_key[-4:] if access_key else None)
    secret_key_last4 = payload.get("secret_key_last4") or (secret_key[-4:] if len(secret_key) >= 4 else None)
    session_token_last4 = payload.get("session_token_last4") or (session_token[-4:] if len(session_token) >= 4 else None)

    return {
        "provider": payload.get("provider"),
        "account_name": payload.get("account_name"),
        "auth_method": payload.get("auth_method"),
        "role_arn": payload.get("role_arn"),
        "external_id_present": bool(payload.get("external_id")),
        "region": payload.get("region"),
        "aws_account_id": payload.get("aws_account_id"),
        "caller_arn": payload.get("caller_arn"),
        "sso_start_url": payload.get("sso_start_url"),
        "sso_region": payload.get("sso_region"),
        "sso_account_id": payload.get("sso_account_id"),
        "sso_role_name": payload.get("sso_role_name"),
        "free_tier_safe_mode": payload.get("free_tier_safe_mode", True),
        "include_all_regions": payload.get("include_all_regions", True),
        "enable_cost_explorer": payload.get("enable_cost_explorer", False),
        "connected_at": payload.get("connected_at"),
        "active": payload.get("active", False),
        "access_key_last4": access_key_last4,
        "access_key_masked": f"****{access_key_last4}" if access_key_last4 else None,
        "secret_key_last4": secret_key_last4,
        "secret_key_present": bool(secret_key or payload.get("secret_key_present")),
        "session_token_last4": session_token_last4,
        "session_token_present": bool(session_token or payload.get("session_token_present")),
    }


def _set_connection_mode(access_mode: str, warning: Optional[str] = None):
    bucket = _active_bucket()
    if bucket is not None:
        creds = bucket.get("active_credential")
        if not creds:
            return
        creds["access_mode"] = access_mode
        if warning:
            creds["warning"] = warning
        else:
            creds.pop("warning", None)
        sid = _get_session_ctx()[0].get()
        _persist_session_bucket(sid, bucket)
        return

    if not active_credentials.get("default"):
        return
    active_credentials["default"]["access_mode"] = access_mode
    if warning:
        active_credentials["default"]["warning"] = warning
    elif "warning" in active_credentials["default"]:
        active_credentials["default"].pop("warning", None)
    _persist_state()


def _save_active_credentials(
    credentials: CloudConnectRequest,
    aws_account_id: Optional[str] = None,
    caller_arn: Optional[str] = None,
):
    global _last_live_refresh_time
    access_key_last4 = (credentials.access_key or "").strip()[-4:] or None
    secret_key_last4 = (credentials.secret_key or "").strip()[-4:] or None
    session_token_last4 = (credentials.session_token or "").strip()[-4:] or None

    profile = {
        "provider": credentials.provider,
        "account_name": credentials.account_name,
        "auth_method": credentials.auth_method,
        "access_key": credentials.access_key,
        "secret_key": credentials.secret_key,
        "session_token": credentials.session_token,
        "role_arn": credentials.role_arn,
        "external_id": credentials.external_id,
        "region": credentials.region,
        "sso_start_url": credentials.sso_start_url,
        "sso_region": credentials.sso_region,
        "sso_account_id": credentials.sso_account_id,
        "sso_role_name": credentials.sso_role_name,
        "free_tier_safe_mode": credentials.free_tier_safe_mode,
        "include_all_regions": credentials.include_all_regions,
        "enable_cost_explorer": credentials.enable_cost_explorer,
        "aws_account_id": aws_account_id,
        "caller_arn": caller_arn,
        "access_key_last4": access_key_last4,
        "secret_key_last4": secret_key_last4,
        "session_token_last4": session_token_last4,
        "secret_key_present": bool((credentials.secret_key or "").strip()),
        "session_token_present": bool((credentials.session_token or "").strip()),
    }
    bucket = _active_bucket()
    target_accounts = bucket["connected_accounts"] if bucket is not None else connected_accounts
    if bucket is not None:
        bucket["active_credential"] = profile
        bucket["is_demo_mode"] = False
    else:
        active_credentials["default"] = profile

    profile_key = _connection_signature(profile)

    existing_index = next(
        (
            idx
            for idx, item in enumerate(target_accounts)
            if _connection_signature(item) == profile_key
        ),
        None,
    )

    connected_record = {
        **profile,
        "connected_at": datetime.now(timezone.utc).isoformat(),
        "active": True,
    }

    if existing_index is not None:
        for idx, item in enumerate(target_accounts):
            item["active"] = idx == existing_index
        target_accounts[existing_index] = {**target_accounts[existing_index], **connected_record}
    else:
        for item in target_accounts:
            item["active"] = False
        target_accounts.append(connected_record)

    if bucket is not None:
        bucket["last_live_refresh_time"] = 0.0
        sid = _get_session_ctx()[0].get()
        _persist_session_bucket(sid, bucket)
    else:
        _last_live_refresh_time = 0.0
        _persist_state()


def _saved_credentials() -> Optional[Dict[str, Any]]:
    bucket = _active_bucket()
    if bucket is not None:
        return bucket.get("active_credential")
    return active_credentials.get("default")


def _connection_state() -> Dict[str, Any]:
    global is_demo_mode
    bucket = _active_bucket()
    accounts_list = bucket["connected_accounts"] if bucket is not None else connected_accounts
    demo_active = bucket["is_demo_mode"] if bucket is not None else is_demo_mode

    if demo_active:
        return {
            "connected": True,
            "provider": "AWS (Simulation Demo)",
            "account_name": _db()["metadata"].get("organization", "Demo Sandbox"),
            "region": _db()["metadata"].get("region", "us-east-1"),
            "auth_method": "simulation",
            "role_arn": "arn:aws:iam::123456789012:role/FinOpsDemoRole",
            "access_mode": "demo",
            "warning": None,
            "connected_accounts": [_public_connection_record(item) for item in accounts_list],
        }
    creds = _saved_credentials()
    if not creds:
        return {
            "connected": False,
            "provider": None,
            "account_name": None,
            "region": None,
            "access_mode": None,
            "warning": None,
            "connected_accounts": [_public_connection_record(item) for item in accounts_list],
        }
    public_creds = _public_connection_record(creds)
    return {
        "connected": True,
        "provider": public_creds.get("provider"),
        "account_name": public_creds.get("account_name"),
        "region": public_creds.get("region"),
        "auth_method": public_creds.get("auth_method"),
        "role_arn": public_creds.get("role_arn"),
        "external_id_present": public_creds.get("external_id_present"),
        "aws_account_id": public_creds.get("aws_account_id"),
        "caller_arn": public_creds.get("caller_arn"),
        "sso_start_url": public_creds.get("sso_start_url"),
        "sso_region": public_creds.get("sso_region"),
        "sso_account_id": public_creds.get("sso_account_id"),
        "sso_role_name": public_creds.get("sso_role_name"),
        "free_tier_safe_mode": public_creds.get("free_tier_safe_mode", True),
        "include_all_regions": public_creds.get("include_all_regions", True),
        "enable_cost_explorer": public_creds.get("enable_cost_explorer", False),
        "access_key_last4": public_creds.get("access_key_last4"),
        "access_key_masked": public_creds.get("access_key_masked"),
        "secret_key_present": public_creds.get("secret_key_present"),
        "session_token_present": public_creds.get("session_token_present"),
        "access_mode": creds.get("access_mode", "live"),
        "warning": creds.get("warning"),
        "connected_accounts": [_public_connection_record(item) for item in accounts_list],
    }


def _estimate_instance_monthly_cost(instance_type: str) -> float:
    return _INSTANCE_MONTHLY_RATES.get(instance_type, 10.00)


def _estimate_ebs_monthly_cost(volume: dict) -> float:
    volume_type = (volume.get("volume_type") or volume.get("VolumeType") or "gp3").lower()
    size_gb = volume.get("size_gb") or volume.get("Size") or 0
    rate = 0.08 if volume_type.startswith("gp3") else 0.10 if volume_type.startswith("gp2") else 0.12
    return round(float(size_gb) * rate, 2)


def _build_base_session_for_assume_role(creds: Dict[str, Any], region: str) -> Optional[boto3.Session]:
    """
    Resolves optional base AWS credentials for STS AssumeRole:
    1. Explicit access_key/secret_key supplied with the connection (if any)
    2. CLOUDPULSE_BASE_AWS_ACCESS_KEY_ID / CLOUDPULSE_BASE_AWS_SECRET_ACCESS_KEY
    3. Standard AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY env vars
    4. None -> let CrossAccountRoleManager fall back to default boto3 credential chain
    """
    if creds.get("access_key") and creds.get("secret_key"):
        kwargs: Dict[str, Any] = {
            "region_name": region,
            "aws_access_key_id": creds["access_key"],
            "aws_secret_access_key": creds["secret_key"],
        }
        if creds.get("session_token"):
            kwargs["aws_session_token"] = creds["session_token"]
        return boto3.Session(**kwargs)

    base_ak = os.environ.get("CLOUDPULSE_BASE_AWS_ACCESS_KEY_ID") or os.environ.get("AWS_ACCESS_KEY_ID")
    base_sk = os.environ.get("CLOUDPULSE_BASE_AWS_SECRET_ACCESS_KEY") or os.environ.get("AWS_SECRET_ACCESS_KEY")
    base_token = os.environ.get("CLOUDPULSE_BASE_AWS_SESSION_TOKEN") or os.environ.get("AWS_SESSION_TOKEN")
    if base_ak and base_sk:
        kwargs = {
            "region_name": region,
            "aws_access_key_id": base_ak,
            "aws_secret_access_key": base_sk,
        }
        if base_token:
            kwargs["aws_session_token"] = base_token
        return boto3.Session(**kwargs)

    return None


def _build_session_from_credentials(creds: Optional[Dict[str, Any]]) -> Optional[boto3.Session]:
    if not creds or (creds.get("provider") or "").upper() != "AWS":
        return None

    auth_method = (creds.get("auth_method") or "keys").strip().lower()
    region = creds.get("region") or os.environ.get("AWS_DEFAULT_REGION", os.environ.get("AWS_REGION", "us-east-1"))

    if auth_method == "iam_role":
        role_arn = (creds.get("role_arn") or "").strip()
        if not role_arn:
            return None
        base_session = _build_base_session_for_assume_role(creds, region)
        return role_manager.create_boto3_session(
            role_arn=role_arn,
            external_id=(creds.get("external_id") or "").strip() or None,
            region_name=region,
            base_session=base_session,
        )

    if auth_method in {"learner_lab", "sso"}:
        if not (creds.get("access_key") and creds.get("secret_key") and creds.get("session_token")):
            return None
        return boto3.Session(
            region_name=region,
            aws_access_key_id=creds["access_key"],
            aws_secret_access_key=creds["secret_key"],
            aws_session_token=creds["session_token"],
        )

    if creds.get("access_key") and creds.get("secret_key"):
        session_kwargs: Dict[str, Any] = {
            "region_name": region,
            "aws_access_key_id": creds["access_key"],
            "aws_secret_access_key": creds["secret_key"],
        }
        if creds.get("session_token"):
            session_kwargs["aws_session_token"] = creds["session_token"]
        return boto3.Session(**session_kwargs)

    return None


def _build_aws_session() -> Optional[boto3.Session]:
    global last_live_error
    bucket = _active_bucket()
    creds = _saved_credentials()
    if creds and (creds.get("provider") or "").upper() == "AWS":
        try:
            return _build_session_from_credentials(creds)
        except Exception as exc:
            if bucket is not None:
                bucket["last_live_error"] = str(exc)
            else:
                last_live_error = str(exc)
            return None

    # Isolated browser sessions must NEVER inherit server host env AWS credentials
    if bucket is not None:
        return None

    if os.environ.get("AWS_ACCESS_KEY_ID") and os.environ.get("AWS_SECRET_ACCESS_KEY"):
        return boto3.Session(
            region_name=os.environ.get("AWS_DEFAULT_REGION", os.environ.get("AWS_REGION", "us-east-1")),
            aws_access_key_id=os.environ.get("AWS_ACCESS_KEY_ID"),
            aws_secret_access_key=os.environ.get("AWS_SECRET_ACCESS_KEY"),
            aws_session_token=os.environ.get("AWS_SESSION_TOKEN"),
        )
    return None


def _account_has_reconnect_material(match: dict) -> bool:
    auth_method = (match.get("auth_method") or "keys").strip().lower()
    if auth_method == "iam_role":
        return bool((match.get("role_arn") or "").strip())
    if auth_method in {"learner_lab", "sso"}:
        return bool(match.get("access_key") and match.get("secret_key") and match.get("session_token"))
    return bool(match.get("access_key") and match.get("secret_key"))


def _activate_connected_account(selector: dict) -> dict:
    global _last_live_refresh_time
    bucket = _active_bucket()
    accounts_list = bucket["connected_accounts"] if bucket is not None else connected_accounts
    target_signature = _connection_signature(selector)
    match = next(
        (
            item
            for item in accounts_list
            if _connection_signature(item) == target_signature
        ),
        None,
    )

    if not match:
        raise HTTPException(status_code=404, detail="Saved AWS account not found.")

    if not _account_has_reconnect_material(match):
        raise HTTPException(status_code=400, detail="Saved account does not include credentials required to reconnect.")

    for item in accounts_list:
        item["active"] = _connection_signature(item) == target_signature

    activated = {
        "provider": match.get("provider"),
        "account_name": match.get("account_name"),
        "auth_method": match.get("auth_method"),
        "access_key": match.get("access_key"),
        "secret_key": match.get("secret_key"),
        "session_token": match.get("session_token"),
        "role_arn": match.get("role_arn"),
        "external_id": match.get("external_id"),
        "region": match.get("region"),
        "sso_start_url": match.get("sso_start_url"),
        "sso_region": match.get("sso_region"),
        "sso_account_id": match.get("sso_account_id"),
        "sso_role_name": match.get("sso_role_name"),
        "free_tier_safe_mode": match.get("free_tier_safe_mode", True),
        "include_all_regions": match.get("include_all_regions", True),
        "enable_cost_explorer": match.get("enable_cost_explorer", False),
        "aws_account_id": match.get("aws_account_id"),
        "caller_arn": match.get("caller_arn"),
        "access_key_last4": match.get("access_key_last4"),
        "secret_key_last4": match.get("secret_key_last4"),
        "session_token_last4": match.get("session_token_last4"),
        "secret_key_present": match.get("secret_key_present"),
        "session_token_present": match.get("session_token_present"),
    }
    if bucket is not None:
        bucket["active_credential"] = activated
        bucket["last_live_refresh_time"] = 0.0
        sid = _get_session_ctx()[0].get()
        _persist_session_bucket(sid, bucket)
    else:
        active_credentials["default"] = activated
        _last_live_refresh_time = 0.0
        _persist_state()
    return match


def _is_permission_denied(error_message: str) -> bool:
    lowered = (error_message or "").lower()
    return (
        "unauthorizedoperation" in lowered
        or "accessdenied" in lowered
        or "explicit deny" in lowered
        or "not authorized to perform" in lowered
        or "expiredtoken" in lowered
        or "token has expired" in lowered
        or "authfailure" in lowered
        or "invalidclienttokenid" in lowered
        or "signaturedoesnotmatch" in lowered
        or "credentials not found" in lowered
    )


def _tag_lookup(tags):
    return {tag.get("Key"): tag.get("Value") for tag in tags or []}


def _optional_pages(client, operation):
    try:
        return list(client.get_paginator(operation).paginate())
    except (ClientError, BotoCoreError):
        return []


def _optional_call(client, operation, **kwargs):
    try:
        return getattr(client, operation)(**kwargs)
    except (ClientError, BotoCoreError):
        return {}


def _build_orchestrator(session: boto3.Session, region: str, saved: Dict[str, Any]):
    include_all_regions = bool(saved.get("include_all_regions", True))
    free_tier_safe_mode = bool(saved.get("free_tier_safe_mode", True))
    enable_cost_explorer = bool(saved.get("enable_cost_explorer", False))

    init_params = inspect.signature(AWSDataIngestionOrchestrator.__init__).parameters
    accepts_varkw = any(p.kind == inspect.Parameter.VAR_KEYWORD for p in init_params.values())

    optional_kwargs = {
        "include_all_regions": include_all_regions,
        "free_tier_safe_mode": free_tier_safe_mode,
        "enable_cost_explorer": enable_cost_explorer,
    }
    filtered_kwargs = (
        optional_kwargs
        if accepts_varkw
        else {k: v for k, v in optional_kwargs.items() if k in init_params}
    )
    return AWSDataIngestionOrchestrator(session, region, **filtered_kwargs)


def _refresh_live_aws_state(force: bool = False) -> bool:
    global last_live_error, _last_live_refresh_time
    bucket = _active_bucket()
    lock = bucket["refresh_lock"] if bucket is not None else _DEFAULT_REFRESH_LOCK

    # Serialize concurrent dashboard fan-out requests per session so only ONE AWS scan runs at a time
    with lock:
        now = time.time()
        db = _db()
        last_refresh = bucket["last_live_refresh_time"] if bucket is not None else _last_live_refresh_time
        revoked_sgs = bucket["revoked_security_groups"] if bucket is not None else revoked_security_groups
        if not force and (now - last_refresh) < LIVE_CACHE_TTL_SECONDS and db.get("nodes"):
            return True

        session = _build_aws_session()
        if not session:
            if bucket is not None:
                if not bucket["last_live_error"]:
                    bucket["last_live_error"] = "No AWS session is configured."
            elif not last_live_error:
                last_live_error = "No AWS session is configured."
            return False

        return _execute_refresh_locked(session, bucket, db, revoked_sgs)


def _execute_refresh_locked(session: boto3.Session, bucket: Optional[Dict[str, Any]], db: Dict[str, Any], revoked_sgs: set) -> bool:
    global last_live_error, _last_live_refresh_time
    try:
        region = session.region_name or "us-east-1"
        saved = _saved_credentials() or {}
        orchestrator = _build_orchestrator(session, region, saved)
        data = orchestrator.execute_full_pipeline()

        db["nodes"] = data.get("nodes", [])
        db["ebs_volumes"] = data.get("ebs_volumes", [])
        db["ebs_snapshots"] = data.get("ebs_snapshots", [])
        db["s3_buckets"] = data.get("s3_buckets", [])
        db["rds_instances"] = data.get("rds_instances", [])
        db["rds_clusters"] = data.get("rds_clusters", [])
        db["rds_manual_snapshots"] = data.get("rds_manual_snapshots", [])
        db["elastic_ips"] = data.get("elastic_ips", [])
        db["nat_gateways"] = data.get("nat_gateways", [])
        db["vpc_endpoints"] = data.get("vpc_endpoints", [])
        db["network_interfaces"] = data.get("network_interfaces", [])
        db["load_balancers"] = data.get("load_balancers", [])
        db["security_groups"] = data.get("security_groups", [])
        for sg in db["security_groups"]:
            if sg.get("group_id") in revoked_sgs:
                sg["is_publicly_exposed"] = False
                sg["exposed_ports"] = []
        db["amis"] = data.get("amis", [])
        db["cloudwatch_log_groups"] = data.get("cloudwatch_log_groups", [])
        db["daily_spend"] = data.get("daily_spend", [])
        db["service_breakdown"] = data.get("service_breakdown", [])
        db["summary"] = data.get("summary", {})
        db["vpc_resources"] = {
            "nat_gateways": db["nat_gateways"],
            "vpc_endpoints": db["vpc_endpoints"],
        }

        # Free Tier & Complete Multi-Region Cloud Discovery keys
        db["free_tier_usage"] = data.get("free_tier_usage", [])
        db["account_plan"] = data.get("account_plan")
        db["budgets"] = data.get("budgets", [])
        db["universal_inventory"] = data.get("universal_inventory", [])
        db["lambda_functions"] = data.get("lambda_functions", [])
        db["dynamodb_tables"] = data.get("dynamodb_tables", [])
        db["ecs_clusters"] = data.get("ecs_clusters", [])
        db["cloudfront_distributions"] = data.get("cloudfront_distributions", [])
        db["route53_zones"] = data.get("route53_zones", [])
        db["scanned_regions"] = data.get("scanned_regions", [region])
        db["instance_categorization"] = data.get("instance_categorization") or summarize_categorized_nodes(db["nodes"])
        db["service_errors"] = data.get("service_errors", [])

        pipeline_meta = data.get("metadata") if isinstance(data.get("metadata"), dict) else {}
        db["metadata"].update(pipeline_meta)
        db["metadata"]["region"] = region
        db["metadata"]["timestamp"] = datetime.now(timezone.utc).isoformat()
        db["metadata"]["organization"] = saved.get("account_name", db["metadata"].get("organization", "CloudPulse Fleet"))
        db["metadata"]["free_tier_safe_mode"] = bool(saved.get("free_tier_safe_mode", True))
        db["metadata"]["include_all_regions"] = bool(saved.get("include_all_regions", True))
        db["metadata"]["enable_cost_explorer"] = bool(saved.get("enable_cost_explorer", False))
        if bucket is not None:
            bucket["last_live_refresh_time"] = time.time()
            bucket["last_live_error"] = ""
        else:
            _last_live_refresh_time = time.time()
            last_live_error = ""
        return True
    except (ClientError, BotoCoreError) as error:
        if isinstance(error, ClientError):
            error_data = error.response.get("Error", {})
            msg = f"{error_data.get('Code', 'AWS error')}: {error_data.get('Message', str(error))}"
        else:
            msg = f"{type(error).__name__}: {error}"
        if bucket is not None:
            bucket["last_live_error"] = msg
        else:
            last_live_error = msg
        return False
    except Exception as error:
        msg = f"{type(error).__name__}: {error}"
        if bucket is not None:
            bucket["last_live_error"] = msg
        else:
            last_live_error = msg
        return False


def _ensure_live_aws_state():
    bucket = _active_bucket()
    demo_active = bucket["is_demo_mode"] if bucket is not None else is_demo_mode
    if demo_active:
        return
    if not _build_aws_session():
        raise HTTPException(status_code=401, detail="Connect an AWS account before loading live data.")
    if not _refresh_live_aws_state():
        err_msg = bucket["last_live_error"] if bucket is not None else last_live_error
        if _is_permission_denied(err_msg):
            return
        raise HTTPException(status_code=502, detail=f"AWS data refresh failed: {err_msg}")


def _node_volume_count(node: dict) -> int:
    return int(node.get("volumes") or 1)


def _normalize_node(node: dict) -> dict:
    db = _db()
    region = db["metadata"].get("region", "us-east-1")
    inst_type = node.get("instance_type") or node.get("type", "t3.micro")
    enriched = categorize_instance(node)
    return {
        **enriched,
        "type": inst_type,
        "instance_type": inst_type,
        "region": enriched.get("region") or region,
        "volumes": _node_volume_count(enriched),
    }


def _matches_node_filters(
    normalized: dict,
    status: Optional[str] = None,
    search: Optional[str] = None,
    department: Optional[str] = None,
    team: Optional[str] = None,
    os_distro: Optional[str] = None,
    os_family: Optional[str] = None,
    region: Optional[str] = None,
) -> bool:
    if status and status.lower() != "all" and str(normalized.get("state", "")).lower() != status.lower():
        return False
    if department and department.lower() != "all" and str(normalized.get("department", "")).lower() != department.lower():
        return False
    if team and team.lower() != "all" and str(normalized.get("team", "")).lower() != team.lower():
        return False
    if os_distro and os_distro.lower() != "all" and str(normalized.get("os_distro", "")).lower() != os_distro.lower():
        return False
    if os_family and os_family.lower() != "all" and str(normalized.get("os_family", "")).lower() != os_family.lower():
        return False
    if region and region.lower() != "all" and str(normalized.get("region", "")).lower() != region.lower():
        return False
    if search:
        q = search.lower()
        tags_text = " ".join(f"{k}:{v}" for k, v in (normalized.get("tags") or {}).items())
        haystack = " ".join(
            [
                str(normalized.get("instance_id", "")),
                str(normalized.get("name", "")),
                str(normalized.get("instance_type", "")),
                str(normalized.get("department", "")),
                str(normalized.get("team", "")),
                str(normalized.get("os_distro", "")),
                str(normalized.get("os_family", "")),
                str(normalized.get("region", "")),
                tags_text,
            ]
        ).lower()
        if q not in haystack:
            return False
    return True


def _frontend_nodes(
    status: Optional[str] = None,
    search: Optional[str] = None,
    department: Optional[str] = None,
    team: Optional[str] = None,
    os_distro: Optional[str] = None,
    os_family: Optional[str] = None,
    region: Optional[str] = None,
    limit: Optional[int] = None,
    offset: int = 0,
) -> List[dict]:
    _ensure_live_aws_state()
    db = _db()
    nodes = []
    for node in db["nodes"]:
        normalized = _normalize_node(node)
        if _matches_node_filters(
            normalized,
            status=status,
            search=search,
            department=department,
            team=team,
            os_distro=os_distro,
            os_family=os_family,
            region=region,
        ):
            nodes.append(normalized)
    if offset and offset > 0:
        nodes = nodes[offset:]
    if limit is not None and limit >= 0:
        nodes = nodes[:limit]
    return nodes


def _frontend_categorized_nodes(
    status: Optional[str] = None,
    search: Optional[str] = None,
    department: Optional[str] = None,
    team: Optional[str] = None,
    os_distro: Optional[str] = None,
    os_family: Optional[str] = None,
    region: Optional[str] = None,
    page: int = 1,
    page_size: int = 50,
) -> Dict[str, Any]:
    _ensure_live_aws_state()
    all_normalized = [_normalize_node(n) for n in _db().get("nodes", [])]
    fleet_summary = summarize_categorized_nodes(all_normalized)

    filtered = [
        n
        for n in all_normalized
        if _matches_node_filters(
            n,
            status=status,
            search=search,
            department=department,
            team=team,
            os_distro=os_distro,
            os_family=os_family,
            region=region,
        )
    ]

    safe_page_size = max(1, min(int(page_size or 50), 500))
    safe_page = max(1, int(page or 1))
    total_filtered = len(filtered)
    total_pages = max(1, (total_filtered + safe_page_size - 1) // safe_page_size)
    safe_page = min(safe_page, total_pages)
    start = (safe_page - 1) * safe_page_size
    items = filtered[start : start + safe_page_size]

    return {
        "total_count": fleet_summary["total_count"],
        "filtered_count": total_filtered,
        "page": safe_page,
        "page_size": safe_page_size,
        "total_pages": total_pages,
        "tagged_count": fleet_summary["tagged_count"],
        "untagged_count": fleet_summary["untagged_count"],
        "tagging_coverage_pct": fleet_summary["tagging_coverage_pct"],
        "facets": fleet_summary["facets"],
        "matrix": fleet_summary["matrix"],
        "items": items,
    }


def _normalize_telemetry_points() -> List[dict]:
    points = []
    for item in _db().get("telemetry", []):
        points.append(
            {
                "time": item.get("timestamp"),
                "cpu": item.get("cpu_utilization"),
                "mem": item.get("mem_used_percent"),
                "netIn": item.get("net_in_mb"),
                "netOut": item.get("net_out_mb"),
                "read": item.get("disk_read_mb"),
                "write": item.get("disk_write_mb"),
            }
        )
    return points


def _live_instance_telemetry(instance_id: str, timeframe: str = "24h") -> Optional[List[dict]]:
    session = _build_aws_session()
    if not session:
        return None

    try:
        node = next((n for n in _db().get("nodes", []) if n.get("instance_id") == instance_id), None)
        region_name = (node or {}).get("region") or (_saved_credentials() or {}).get("region") or "us-east-1"
        cloudwatch = session.client("cloudwatch", region_name=region_name, config=AWS_CLIENT_CONFIG)
        hours = {"1h": 1, "6h": 6, "24h": 24, "7d": 168}.get(timeframe, 24)
        end_time = datetime.now(timezone.utc)
        start_time = end_time - timedelta(hours=hours)
        period = 3600

        def fetch_metric(metric_name: str):
            response = cloudwatch.get_metric_statistics(
                Namespace="AWS/EC2",
                MetricName=metric_name,
                Dimensions=[{"Name": "InstanceId", "Value": instance_id}],
                StartTime=start_time,
                EndTime=end_time,
                Period=period,
                Statistics=["Average"],
            )
            return sorted(response.get("Datapoints", []), key=lambda point: point["Timestamp"])

        cpu_points = fetch_metric("CPUUtilization")
        net_in_points = fetch_metric("NetworkIn")
        net_out_points = fetch_metric("NetworkOut")

        timeline = {}

        for point in cpu_points:
            key = point["Timestamp"].replace(minute=0, second=0, microsecond=0)
            timeline.setdefault(key, {})["cpu"] = round(point.get("Average", 0), 2)
            timeline[key]["time"] = key.strftime("%H:%M")

        for point in net_in_points:
            key = point["Timestamp"].replace(minute=0, second=0, microsecond=0)
            timeline.setdefault(key, {})["netIn"] = round(point.get("Average", 0) / (1024 * 1024), 2)
            timeline[key]["time"] = key.strftime("%H:%M")

        for point in net_out_points:
            key = point["Timestamp"].replace(minute=0, second=0, microsecond=0)
            timeline.setdefault(key, {})["netOut"] = round(point.get("Average", 0) / (1024 * 1024), 2)
            timeline[key]["time"] = key.strftime("%H:%M")

        values = []
        for _, point in sorted(timeline.items(), key=lambda item: item[0]):
            values.append(
                {
                    "time": point["time"],
                    "cpu": point.get("cpu"),
                    "mem": None,
                    "netIn": point.get("netIn"),
                    "netOut": point.get("netOut"),
                    "read": None,
                    "write": None,
                }
            )

        return values
    except (ClientError, BotoCoreError):
        return None


def _frontend_telemetry(timeframe: str = "24h") -> List[dict]:
    _ensure_live_aws_state()
    first_node = _db()["nodes"][0] if _db()["nodes"] else None
    if not first_node or is_demo_mode or not _build_aws_session():
        return _normalize_telemetry_points()
    live = _live_instance_telemetry(first_node["instance_id"], timeframe)
    return live or _normalize_telemetry_points()


def _frontend_spend() -> List[dict]:
    """
    Returns cached daily spend from the shared store without making uncached
    Cost Explorer (`ce:GetCostAndUsage`) calls on dashboard page loads ($0.01/request).
    """
    _ensure_live_aws_state()
    db = _db()
    if is_demo_mode or not _build_aws_session():
        return db.get("spend", []) or db.get("daily_spend", [])

    daily_spend = db.get("daily_spend") or []
    if daily_spend:
        normalized_rows = []
        for item in daily_spend:
            if not isinstance(item, dict):
                continue
            day = item.get("day") or item.get("date")
            if not day:
                continue
            aws_amount = item.get("aws")
            if aws_amount is None:
                aws_amount = item.get("amount", 0.0)
            normalized_rows.append(
                {
                    "day": day,
                    "aws": round(float(aws_amount or 0.0), 2),
                    "gcp": round(float(item.get("gcp", 0.0) or 0.0), 2),
                    "azure": round(float(item.get("azure", 0.0) or 0.0), 2),
                }
            )
        if normalized_rows:
            return normalized_rows

    return db.get("spend", [])


def _frontend_alerts() -> List[dict]:
    _ensure_live_aws_state()
    db = _db()
    alerts = []

    for sg in db["security_groups"]:
        if sg["is_publicly_exposed"]:
            alerts.append(
                {
                    "id": f"sg-{sg['group_id']}",
                    "title": f"Public security group: {sg['group_name']}",
                    "desc": f"Ports {', '.join(map(str, sg['exposed_ports']))} are exposed to the internet.",
                    "tone": "red",
                    "tag": "Security",
                }
            )

    for eip in db["elastic_ips"]:
        if eip["is_unattached"]:
            alerts.append(
                {
                    "id": f"eip-{eip['public_ip']}",
                    "title": f"Unattached Elastic IP {eip['public_ip']}",
                    "desc": "Release the address to stop paying idle public IP charges.",
                    "tone": "amber",
                    "tag": "Cost",
                }
            )

    for vol in db["ebs_volumes"]:
        if vol.get("is_orphaned"):
            alerts.append(
                {
                    "id": f"vol-{vol['volume_id']}",
                    "title": f"Orphaned EBS volume {vol['volume_id']}",
                    "desc": "Volume is detached and can likely be deleted after validation.",
                    "tone": "amber",
                    "tag": "Storage",
                }
            )

    return alerts


def _frontend_optimizations() -> List[dict]:
    _ensure_live_aws_state()
    db = _db()
    analysis = FinOpsAnalyzer.evaluate(db)
    recommendations = []

    for f in analysis.get("findings", []):
        ai_rationale = f.get("ai_rationale")
        if not ai_rationale and len(recommendations) < 3 and llm_engine and llm_engine.is_available():
            try:
                ai_rationale = llm_engine.generate_recommendation_rationale(f)
                f["ai_rationale"] = ai_rationale
            except Exception:
                ai_rationale = f.get("description", "")

        recommendations.append(
            {
                "id": f["id"],
                "type": f.get("type", "Cost Optimization"),
                "title": f["title"],
                "desc": f.get("description", ""),
                "save": f"${f.get('monthly_savings', 0.0):.2f}/mo",
                "savings": f.get("monthly_savings", 0.0),
                "effort": f.get("effort", "Low"),
                "action": f.get("action", ""),
                "is_alternative": f.get("is_alternative", False),
                "conflict_note": f.get("conflict_note", ""),
                "alternative_to": f.get("alternative_to"),
                "ai_rationale": ai_rationale or f.get("description", ""),
            }
        )

    return recommendations

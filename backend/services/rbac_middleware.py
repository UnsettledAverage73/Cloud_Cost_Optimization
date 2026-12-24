"""
CloudPulse Enterprise Role-Based Access Control (RBAC) & Security Middleware
Supports:
1. OIDC / JWT Bearer verification (HS256 internal secret or RS256 JWKS)
2. Hashed API keys stored in PostgreSQL / SQLite operational DB
3. FastAPI Depends(require_permission(...)) authorization helpers
4. Controlled dev/test fallback when CLOUDPULSE_AUTH_MODE=optional
"""

import hashlib
import logging
import os
import secrets
from datetime import datetime, timedelta, timezone
from enum import Enum
from typing import Any, Callable, Dict, List, Optional

import jwt
from fastapi import Depends, Header, HTTPException, Request, status

logger = logging.getLogger("cloudpulse.rbac")


class FinOpsRole(str, Enum):
    FINOPS_ADMIN = "FINOPS_ADMIN"
    FINOPS_ANALYST = "FINOPS_ANALYST"
    SECURITY_AUDITOR = "SECURITY_AUDITOR"
    VIEWER = "VIEWER"


class FinOpsPermission(str, Enum):
    READ_DASHBOARDS = "read:dashboards"
    QUERY_COPILOT = "query:copilot"
    VIEW_ANOMALIES = "view:anomalies"
    VIEW_FORECAST = "view:forecast"
    TRIGGER_SCAN = "trigger:scan"
    GITOPS_APPLY = "gitops:apply"
    VIEW_AUDIT_LOG = "view:audit_log"
    MANAGE_ACCOUNTS = "manage:accounts"
    MANAGE_SCHEDULES = "manage:schedules"
    APPROVE_GPU_EXCEPTION = "approve:gpu_exception"


ROLE_PERMISSIONS: Dict[FinOpsRole, List[FinOpsPermission]] = {
    FinOpsRole.FINOPS_ADMIN: list(FinOpsPermission),
    FinOpsRole.FINOPS_ANALYST: [
        FinOpsPermission.READ_DASHBOARDS,
        FinOpsPermission.QUERY_COPILOT,
        FinOpsPermission.VIEW_ANOMALIES,
        FinOpsPermission.VIEW_FORECAST,
        FinOpsPermission.TRIGGER_SCAN,
        FinOpsPermission.VIEW_AUDIT_LOG,
        FinOpsPermission.MANAGE_SCHEDULES,
    ],
    FinOpsRole.SECURITY_AUDITOR: [
        FinOpsPermission.READ_DASHBOARDS,
        FinOpsPermission.VIEW_ANOMALIES,
        FinOpsPermission.VIEW_AUDIT_LOG,
    ],
    FinOpsRole.VIEWER: [
        FinOpsPermission.READ_DASHBOARDS,
        FinOpsPermission.VIEW_FORECAST,
    ],
}


def hash_api_key(raw_key: str) -> str:
    return hashlib.sha256(raw_key.encode("utf-8")).hexdigest()


class RBACSecurityManager:
    """Validates enterprise identity tokens (JWT/OIDC & hashed API keys) against RBAC rules."""

    DEMO_API_KEYS = {
        "cp-admin-key-999": {"role": FinOpsRole.FINOPS_ADMIN, "tenant_id": "org-enterprise-01", "user": "admin@enterprise.com"},
        "cp-analyst-key-123": {"role": FinOpsRole.FINOPS_ANALYST, "tenant_id": "org-enterprise-01", "user": "analyst@enterprise.com"},
        "cp-auditor-key-456": {"role": FinOpsRole.SECURITY_AUDITOR, "tenant_id": "org-enterprise-01", "user": "auditor@enterprise.com"},
        "cp-viewer-key-789": {"role": FinOpsRole.VIEWER, "tenant_id": "org-enterprise-01", "user": "viewer@enterprise.com"},
    }

    _jwks_client_cache: Dict[str, Any] = {}

    @classmethod
    def _is_strict_mode(cls) -> bool:
        explicit = os.getenv("CLOUDPULSE_AUTH_MODE", "").strip().lower()
        if explicit in ("strict", "optional"):
            return explicit == "strict"
        try:
            from core.config import settings
            return settings.auth_mode == "strict"
        except Exception:
            return False

    @classmethod
    def _allow_demo_keys(cls) -> bool:
        explicit = os.getenv("CLOUDPULSE_ALLOW_DEMO_KEYS")
        if explicit is not None:
            return explicit.strip().lower() in ("true", "1", "yes")
        return not cls._is_strict_mode()

    @classmethod
    def check_permission(cls, role: str, permission: str) -> bool:
        try:
            r = FinOpsRole(role)
            p = FinOpsPermission(permission)
            return p in ROLE_PERMISSIONS.get(r, [])
        except ValueError:
            return False

    @classmethod
    def issue_jwt(
        cls,
        user: str,
        role: str,
        tenant_id: str = "org-default",
        expires_minutes: int = 480,
        secret_key: Optional[str] = None,
    ) -> str:
        """Issues an HS256 JWT token for authenticated sessions."""
        key = secret_key or os.getenv("SECRET_KEY", "cloudpulse-dev-secret-change-in-prod")
        now = datetime.now(timezone.utc)
        payload = {
            "sub": user,
            "role": FinOpsRole(role).value,
            "tenant_id": tenant_id,
            "iat": int(now.timestamp()),
            "exp": int((now + timedelta(minutes=expires_minutes)).timestamp()),
        }
        return jwt.encode(payload, key, algorithm="HS256")

    @classmethod
    def authenticate_jwt(cls, token: str) -> Dict[str, Any]:
        """Validates an OIDC RS256 token via JWKS (if configured) or HS256 internal JWT."""
        jwks_url = os.getenv("OIDC_JWKS_URL", "").strip()
        issuer = os.getenv("OIDC_ISSUER", "").strip() or None
        audience = os.getenv("OIDC_AUDIENCE", "").strip() or None
        secret_key = os.getenv("SECRET_KEY", "cloudpulse-dev-secret-change-in-prod")

        try:
            header = jwt.get_unverified_header(token)
            alg = header.get("alg", "HS256")

            if jwks_url and alg.startswith("RS"):
                client = cls._jwks_client_cache.get(jwks_url)
                if client is None:
                    client = jwt.PyJWKClient(jwks_url)
                    cls._jwks_client_cache[jwks_url] = client
                signing_key = client.get_signing_key_from_jwt(token)
                decoded = jwt.decode(
                    token,
                    signing_key.key,
                    algorithms=["RS256", "RS384", "RS512"],
                    issuer=issuer,
                    audience=audience,
                    options={"verify_aud": bool(audience), "verify_iss": bool(issuer)},
                )
            else:
                decoded = jwt.decode(
                    token,
                    secret_key,
                    algorithms=["HS256"],
                    options={"verify_aud": False},
                )

            role_val = decoded.get("role") or decoded.get("https://cloudpulse.io/role") or FinOpsRole.VIEWER.value
            if role_val not in {r.value for r in FinOpsRole}:
                role_val = FinOpsRole.VIEWER.value

            return {
                "authenticated": True,
                "role": role_val,
                "tenant_id": decoded.get("tenant_id") or decoded.get("org_id") or "org-default",
                "user": decoded.get("sub") or decoded.get("email") or "jwt-user",
                "auth_method": "jwt_oidc" if jwks_url and alg.startswith("RS") else "jwt_hs256",
            }
        except jwt.ExpiredSignatureError:
            return {"authenticated": False, "role": None, "error": "JWT token expired"}
        except Exception as exc:
            return {"authenticated": False, "role": None, "error": f"Invalid JWT: {exc}"}

    @classmethod
    def create_db_api_key(
        cls,
        user_email: str,
        role: str,
        tenant_id: str = "org-default",
        expires_days: Optional[int] = 90,
    ) -> Dict[str, Any]:
        """Creates and persists a SHA-256 hashed API key. Returns plaintext key once."""
        raw_key = f"cp_{secrets.token_urlsafe(24)}"
        key_hash = hash_api_key(raw_key)
        expires_at = datetime.now(timezone.utc) + timedelta(days=expires_days) if expires_days else None

        try:
            from database.connection import SyncSessionLocal
            from database.models import APIKeyRecord
        except ImportError:
            from backend.database.connection import SyncSessionLocal
            from backend.database.models import APIKeyRecord

        with SyncSessionLocal() as session:
            rec = APIKeyRecord(
                key_hash=key_hash,
                key_prefix=raw_key[:10],
                tenant_id=tenant_id,
                user_email=user_email,
                role=FinOpsRole(role).value,
                is_active=True,
                expires_at=expires_at,
            )
            session.add(rec)
            session.commit()
            return {
                "id": str(rec.id),
                "api_key": raw_key,
                "key_prefix": rec.key_prefix,
                "role": rec.role,
                "tenant_id": rec.tenant_id,
                "user": rec.user_email,
                "expires_at": expires_at.isoformat() if expires_at else None,
            }

    @classmethod
    def _authenticate_db_key(cls, api_key: str) -> Optional[Dict[str, Any]]:
        try:
            try:
                from database.connection import SyncSessionLocal
                from database.models import APIKeyRecord
            except ImportError:
                from backend.database.connection import SyncSessionLocal
                from backend.database.models import APIKeyRecord

            digest = hash_api_key(api_key)
            with SyncSessionLocal() as session:
                rec = session.query(APIKeyRecord).filter_by(key_hash=digest, is_active=True).first()
                if not rec:
                    return None
                if rec.expires_at:
                    exp = rec.expires_at if rec.expires_at.tzinfo else rec.expires_at.replace(tzinfo=timezone.utc)
                    if datetime.now(timezone.utc) > exp:
                        return None
                return {
                    "authenticated": True,
                    "role": rec.role,
                    "tenant_id": rec.tenant_id,
                    "user": rec.user_email,
                    "auth_method": "api_key_db",
                }
        except Exception:
            return None

    @classmethod
    def authenticate_key(cls, api_key: Optional[str]) -> Dict[str, Any]:
        """Authenticates an API key against hashed DB keys and (when allowed) dev keys."""
        if not api_key:
            if cls._is_strict_mode():
                return {
                    "authenticated": False,
                    "role": None,
                    "error": "Authentication required: provide Authorization Bearer JWT or X-API-Key header.",
                }
            return {
                "authenticated": True,
                "role": FinOpsRole.FINOPS_ADMIN.value,
                "tenant_id": "org-default",
                "user": "local-dev@cloudpulse.io",
                "note": "Default dev authentication (set CLOUDPULSE_AUTH_MODE=strict in production)",
            }

        db_identity = cls._authenticate_db_key(api_key)
        if db_identity:
            return db_identity

        if cls._allow_demo_keys():
            identity = cls.DEMO_API_KEYS.get(api_key)
            if identity:
                return {
                    "authenticated": True,
                    "role": identity["role"].value,
                    "tenant_id": identity["tenant_id"],
                    "user": identity["user"],
                    "auth_method": "demo_api_key",
                }

        return {
            "authenticated": False,
            "role": None,
            "error": "Invalid API key",
        }

    @classmethod
    def authenticate_request(
        cls,
        authorization: Optional[str] = None,
        x_api_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        """Resolves request identity from Bearer JWT or X-API-Key header."""
        if authorization and authorization.lower().startswith("bearer "):
            token = authorization[7:].strip()
            return cls.authenticate_jwt(token)
        return cls.authenticate_key(x_api_key)


def get_current_identity(
    request: Request,
    authorization: Optional[str] = Header(default=None),
    x_api_key: Optional[str] = Header(default=None, alias="X-API-Key"),
) -> Dict[str, Any]:
    """FastAPI dependency returning authenticated caller identity."""
    api_key = x_api_key or request.query_params.get("api_key")
    identity = RBACSecurityManager.authenticate_request(authorization=authorization, x_api_key=api_key)
    if not identity.get("authenticated"):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail=identity.get("error", "Unauthorized"),
        )
    return identity


def require_permission(permission: FinOpsPermission) -> Callable[..., Dict[str, Any]]:
    """FastAPI dependency factory enforcing RBAC permission checks."""
    def _checker(identity: Dict[str, Any] = Depends(get_current_identity)) -> Dict[str, Any]:
        role = identity.get("role", "")
        if not RBACSecurityManager.check_permission(role, permission.value):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Forbidden: role '{role}' lacks required permission '{permission.value}'.",
            )
        return identity
    return _checker


# Global Singleton
rbac_manager = RBACSecurityManager()

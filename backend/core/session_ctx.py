"""
CloudPulse Request-Scoped Browser Session Context
Isolates connected cloud accounts, credentials, and live AWS inventory per browser/device
so one user's connection (e.g., on Laptop A) never leaks to another device (Phone B).
"""

import os
import re
from contextvars import ContextVar
from typing import Optional

_VALID_SESSION_RE = re.compile(r"^[A-Za-z0-9_-]{8,128}$")

current_session_id: ContextVar[Optional[str]] = ContextVar("cloudpulse_session_id", default=None)
is_http_request: ContextVar[bool] = ContextVar("cloudpulse_is_http_request", default=False)


def sanitize_session_id(raw: Optional[str]) -> Optional[str]:
    """Returns a validated session ID or None if missing/invalid."""
    if not raw:
        return None
    val = str(raw).strip()
    if _VALID_SESSION_RE.match(val):
        return val
    return None


def is_production_runtime() -> bool:
    """True when running in Render or explicit production environment."""
    env = os.getenv("ENVIRONMENT", os.getenv("CLOUDPULSE_ENVIRONMENT", "")).strip().lower()
    if env == "production":
        return True
    if os.getenv("RENDER", "").strip().lower() in ("true", "1", "yes"):
        return True
    return False

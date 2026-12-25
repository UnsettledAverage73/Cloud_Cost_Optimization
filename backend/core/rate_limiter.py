"""
CloudPulse Production SRE Sliding-Window Rate Limiter Middleware
Supports Redis-backed distributed sliding window across replicas with automatic
thread-safe in-memory fallback.
"""

import os
import time
import threading
from collections import deque
from typing import Dict, Tuple, Optional
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.requests import Request
from starlette.responses import Response, JSONResponse

DEFAULT_MAX_REQUESTS = int(os.getenv("RATE_LIMIT_DEFAULT_MAX", "120"))
HIGH_COMPUTE_MAX_REQUESTS = int(os.getenv("RATE_LIMIT_HIGH_COMPUTE_MAX", "40"))
WINDOW_SECONDS = int(os.getenv("RATE_LIMIT_WINDOW_SECONDS", "60"))
MAX_TRACKED_CLIENTS = int(os.getenv("RATE_LIMIT_MAX_CLIENTS", "10000"))

HIGH_COMPUTE_PREFIXES = (
    "/api/v2/copilot/chat",
    "/api/v2/copilot/rag",
    "/api/v2/architect/chat",
    "/api/v2/focus/query",
    "/api/v2/fleet/scan",
    "/api/v2/gitops/pr",
    "/api/v2/gitops/batch-pr",
)

EXCLUDED_PATHS = (
    "/healthz",
    "/readyz",
    "/metrics",
    "/docs",
    "/redoc",
    "/openapi.json",
)


class SlidingWindowRateLimiter:
    """Sliding-window log rate limiter with Redis backend + in-memory fallback."""

    def __init__(
        self,
        window_seconds: int = WINDOW_SECONDS,
        use_redis: bool = True,
        max_clients: int = MAX_TRACKED_CLIENTS,
    ):
        self.window_seconds = window_seconds
        self.use_redis = use_redis
        self.max_clients = max(100, int(max_clients))
        self._history: Dict[str, deque] = {}
        self._lock = threading.Lock()
        self._last_cleanup = time.time()

    def is_allowed(self, client_key: str, max_requests: int) -> Tuple[bool, int, int]:
        if self.use_redis:
            try:
                try:
                    from core.distributed import distributed_coordinator
                except ImportError:
                    from backend.core.distributed import distributed_coordinator
                redis_result = distributed_coordinator.sliding_window_allow(
                    client_key, max_requests, self.window_seconds
                )
                if redis_result is not None:
                    return redis_result
            except Exception:
                pass

        now = time.time()
        cutoff = now - self.window_seconds

        with self._lock:
            if now - self._last_cleanup > 120:
                self._cleanup_expired(cutoff)
                self._last_cleanup = now

            if client_key not in self._history:
                if len(self._history) >= self.max_clients:
                    self._cleanup_expired(cutoff)
                if len(self._history) >= self.max_clients:
                    # Bounded memory guard: evict oldest active bucket when saturated
                    oldest_key = min(
                        self._history.items(),
                        key=lambda item: item[1][-1] if item[1] else 0.0,
                    )[0]
                    del self._history[oldest_key]
                self._history[client_key] = deque()

            timestamps = self._history[client_key]
            while timestamps and timestamps[0] < cutoff:
                timestamps.popleft()

            if len(timestamps) >= max_requests:
                oldest = timestamps[0]
                retry_after = max(1, int(oldest + self.window_seconds - now))
                return False, 0, retry_after

            timestamps.append(now)
            remaining = max(0, max_requests - len(timestamps))
            return True, remaining, 0

    def _cleanup_expired(self, cutoff: float):
        stale_keys = [k for k, q in self._history.items() if not q or q[-1] < cutoff]
        for k in stale_keys:
            del self._history[k]

    def reset(self):
        with self._lock:
            self._history.clear()

    def get_stats(self) -> Dict[str, int]:
        with self._lock:
            return {
                "tracked_clients": len(self._history),
                "max_tracked_clients": self.max_clients,
                "window_seconds": self.window_seconds,
            }


rate_limiter = SlidingWindowRateLimiter()


class RateLimitMiddleware(BaseHTTPMiddleware):
    """FastAPI / Starlette middleware enforcing tiered rate limits per client IP."""

    def __init__(self, app, enabled: Optional[bool] = None):
        super().__init__(app)
        if enabled is not None:
            self.enabled = enabled
        else:
            self.enabled = os.getenv("RATE_LIMIT_ENABLED", "true").lower() in ("true", "1", "yes")

    async def dispatch(self, request: Request, call_next) -> Response:
        if request.method == "OPTIONS":
            return await call_next(request)

        if not self.enabled:
            return await call_next(request)

        path = request.url.path
        if path.startswith(EXCLUDED_PATHS):
            return await call_next(request)

        forwarded = request.headers.get("X-Forwarded-For")
        raw_ip = forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else "unknown")
        client_ip = (raw_ip[:64] or "unknown")

        if path.startswith(HIGH_COMPUTE_PREFIXES):
            max_limit = HIGH_COMPUTE_MAX_REQUESTS
            tier_key = f"{client_ip}:high_compute"
        else:
            max_limit = DEFAULT_MAX_REQUESTS
            tier_key = f"{client_ip}:default"

        allowed, remaining, retry_after = rate_limiter.is_allowed(tier_key, max_limit)

        if not allowed:
            try:
                from core.metrics import record_rate_limit_metric
                record_rate_limit_metric(path)
            except Exception:
                try:
                    from backend.core.metrics import record_rate_limit_metric
                    record_rate_limit_metric(path)
                except Exception:
                    pass

            return JSONResponse(
                status_code=429,
                content={
                    "error": "Too Many Requests",
                    "detail": f"Rate limit exceeded. Maximum {max_limit} requests per minute allowed.",
                    "retry_after_seconds": retry_after,
                },
                headers={
                    "Retry-After": str(retry_after),
                    "X-RateLimit-Limit": str(max_limit),
                    "X-RateLimit-Remaining": "0",
                    "X-RateLimit-Reset": str(int(time.time() + retry_after)),
                },
            )

        response = await call_next(request)
        response.headers["X-RateLimit-Limit"] = str(max_limit)
        response.headers["X-RateLimit-Remaining"] = str(remaining)
        return response

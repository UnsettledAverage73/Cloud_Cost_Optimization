"""
CloudPulse Distributed Coordination Layer (Redis + In-Process Fallback)
Provides leader locks for single-shot scheduled ticks, atomic sliding-window rate
limiting, shared response caching, and async singleflight request coalescing.
"""

import asyncio
import json
import logging
import os
import threading
import time
import uuid
from contextlib import contextmanager
from typing import Any, Awaitable, Callable, Dict, Optional, Tuple

logger = logging.getLogger("cloudpulse.core.distributed")


class DistributedCoordinator:
    """
    Hybrid Redis + local thread-safe coordinator.
    Uses Redis when reachable for multi-replica coordination; degrades cleanly
    to process-local state when running single-node or in tests.
    """

    def __init__(self, redis_url: Optional[str] = None):
        self.redis_url = redis_url or os.getenv("REDIS_URL", "redis://localhost:6379/0")
        self._redis = None
        self._redis_checked_at = 0.0
        self._local_lock = threading.Lock()
        self._local_locks: Dict[str, Tuple[str, float]] = {}
        self._local_cache: Dict[str, Tuple[Any, float]] = {}
        self._inflight: Dict[str, asyncio.Future] = {}
        self._inflight_lock: Optional[asyncio.Lock] = None

    def get_redis(self):
        """Lazily checks Redis connectivity with a 30s negative-cache cooldown."""
        if os.getenv("DISABLE_REDIS", "").lower() in ("true", "1", "yes"):
            return None
        now = time.time()
        if self._redis is not None:
            return self._redis
        if now - self._redis_checked_at < 30.0:
            return None

        self._redis_checked_at = now
        try:
            import redis

            client = redis.Redis.from_url(
                self.redis_url,
                socket_connect_timeout=0.5,
                socket_timeout=0.5,
                decode_responses=True,
            )
            client.ping()
            self._redis = client
            logger.info("Connected to Redis distributed coordinator.")
            return self._redis
        except Exception:
            self._redis = None
            return None

    def acquire_lock(self, name: str, ttl_seconds: int = 55) -> Optional[str]:
        """Attempts to acquire a named leader lock. Returns lock token or None."""
        token = str(uuid.uuid4())
        r = self.get_redis()
        if r is not None:
            try:
                ok = r.set(f"cloudpulse:lock:{name}", token, nx=True, ex=ttl_seconds)
                return token if ok else None
            except Exception:
                pass

        now = time.time()
        with self._local_lock:
            existing = self._local_locks.get(name)
            if existing and existing[1] > now:
                return None
            self._local_locks[name] = (token, now + ttl_seconds)
            return token

    def release_lock(self, name: str, token: Optional[str]):
        """Releases a previously acquired lock only if owned by token."""
        if not token:
            return
        r = self.get_redis()
        if r is not None:
            try:
                key = f"cloudpulse:lock:{name}"
                cur = r.get(key)
                if cur == token:
                    r.delete(key)
                return
            except Exception:
                pass

        with self._local_lock:
            existing = self._local_locks.get(name)
            if existing and existing[0] == token:
                del self._local_locks[name]

    @contextmanager
    def leader_lock(self, name: str, ttl_seconds: int = 55):
        token = self.acquire_lock(name, ttl_seconds=ttl_seconds)
        try:
            yield token is not None
        finally:
            if token:
                self.release_lock(name, token)

    def cache_get(self, key: str) -> Optional[Any]:
        r = self.get_redis()
        if r is not None:
            try:
                raw = r.get(f"cloudpulse:cache:{key}")
                if raw is not None:
                    return json.loads(raw)
                return None
            except Exception:
                pass

        now = time.time()
        with self._local_lock:
            item = self._local_cache.get(key)
            if not item:
                return None
            val, expires_at = item
            if expires_at < now:
                del self._local_cache[key]
                return None
            return val

    def cache_set(self, key: str, value: Any, ttl_seconds: int = 600):
        r = self.get_redis()
        if r is not None:
            try:
                r.setex(f"cloudpulse:cache:{key}", ttl_seconds, json.dumps(value, default=str))
                return
            except Exception:
                pass

        with self._local_lock:
            self._local_cache[key] = (value, time.time() + ttl_seconds)

    def cache_clear_prefix(self, prefix: str):
        r = self.get_redis()
        if r is not None:
            try:
                for k in r.scan_iter(match=f"cloudpulse:cache:{prefix}*"):
                    r.delete(k)
            except Exception:
                pass

        with self._local_lock:
            for k in [k for k in self._local_cache if k.startswith(prefix)]:
                del self._local_cache[k]

    def sliding_window_allow(
        self,
        key: str,
        max_requests: int,
        window_seconds: int,
    ) -> Optional[Tuple[bool, int, int]]:
        """
        Redis-backed sliding window rate limit check.
        Returns None if Redis is unavailable so caller can use local fallback.
        """
        r = self.get_redis()
        if r is None:
            return None

        now = time.time()
        cutoff = now - window_seconds
        redis_key = f"cloudpulse:ratelimit:{key}"
        member = f"{now}:{uuid.uuid4().hex[:8]}"
        try:
            pipe = r.pipeline()
            pipe.zremrangebyscore(redis_key, 0, cutoff)
            pipe.zcard(redis_key)
            _, current_count = pipe.execute()

            if int(current_count) >= max_requests:
                oldest = r.zrange(redis_key, 0, 0, withscores=True)
                oldest_ts = oldest[0][1] if oldest else now
                retry_after = max(1, int(oldest_ts + window_seconds - now))
                return False, 0, retry_after

            pipe2 = r.pipeline()
            pipe2.zadd(redis_key, {member: now})
            pipe2.expire(redis_key, window_seconds + 5)
            pipe2.execute()
            remaining = max(0, max_requests - (int(current_count) + 1))
            return True, remaining, 0
        except Exception:
            return None

    async def coalesce_async(self, key: str, coro_factory: Callable[[], Awaitable[Any]]) -> Tuple[Any, bool]:
        """
        Async singleflight coalescing: concurrent callers sharing `key` share one execution.
        Returns (result, was_coalesced).
        """
        if self._inflight_lock is None:
            self._inflight_lock = asyncio.Lock()

        loop = asyncio.get_running_loop()
        is_owner = False
        async with self._inflight_lock:
            fut = self._inflight.get(key)
            if fut is None:
                fut = loop.create_future()
                self._inflight[key] = fut
                is_owner = True

        if not is_owner:
            result = await asyncio.shield(fut)
            return result, True

        try:
            result = await coro_factory()
            if not fut.done():
                fut.set_result(result)
            return result, False
        except Exception as exc:
            if not fut.done():
                fut.set_exception(exc)
            raise
        finally:
            async with self._inflight_lock:
                if self._inflight.get(key) is fut:
                    del self._inflight[key]


distributed_coordinator = DistributedCoordinator()

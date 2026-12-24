"""
CloudPulse Real-Time Event Bus (Persistent TCP WebSocket Broadcast Hub)
Pushes live EC2/cloud instance state transitions (running <-> stopping <-> stopped <-> pending),
webhook events from AWS EventBridge/SNS, and automated shutdown confirmations to all matching
connected browser sessions over persistent full-duplex TCP WebSocket connections.
"""

import asyncio
import logging
import threading
import time
from collections import defaultdict, deque
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Set, Tuple
from fastapi import WebSocket

logger = logging.getLogger("cloudpulse.event_bus")


class RealtimeEventBus:
    """Thread-safe, session-aware WebSocket pub/sub hub over persistent TCP connections."""

    def __init__(self):
        self._lock = threading.Lock()
        # (WebSocket, session_id or None)
        self._clients: Set[Tuple[WebSocket, Optional[str]]] = set()
        # Recent event ring buffer keyed by session_id (or "__global__" for non-session callers)
        self._recent_events: Dict[str, deque] = defaultdict(lambda: deque(maxlen=100))
        self._loop: Optional[asyncio.AbstractEventLoop] = None

    def set_event_loop(self, loop: Optional[asyncio.AbstractEventLoop]):
        if loop is not None:
            self._loop = loop

    async def register(self, websocket: WebSocket, session_id: Optional[str] = None):
        """Accepts a persistent TCP WebSocket connection and sends recent state history."""
        await websocket.accept()
        try:
            self._loop = asyncio.get_running_loop()
        except RuntimeError:
            pass
        with self._lock:
            self._clients.add((websocket, session_id))
            history_key = session_id or "__global__"
            recent = list(self._recent_events.get(history_key, []))[-20:]
        try:
            await websocket.send_json({
                "type": "CONNECTED",
                "protocol": "websocket/tcp",
                "heartbeat_interval_sec": 25,
                "session_scoped": bool(session_id),
                "recent_events": recent,
                "timestamp": datetime.now(timezone.utc).isoformat(),
            })
        except Exception:
            self.unregister(websocket, session_id)

    def unregister(self, websocket: WebSocket, session_id: Optional[str] = None):
        with self._lock:
            self._clients.discard((websocket, session_id))

    def get_recent_events(self, session_id: Optional[str] = None, limit: int = 50) -> List[Dict[str, Any]]:
        key = session_id or "__global__"
        with self._lock:
            events = list(self._recent_events.get(key, []))
            if session_id is None and not events:
                # Aggregate for non-HTTP local debugging calls only
                combined: List[Dict[str, Any]] = []
                for q in self._recent_events.values():
                    combined.extend(list(q))
                combined.sort(key=lambda e: e.get("timestamp", ""), reverse=True)
                return combined[:limit]
        return list(reversed(events[-limit:]))

    def connected_client_count(self) -> int:
        with self._lock:
            return len(self._clients)

    async def broadcast(
        self,
        event: Dict[str, Any],
        target_session_ids: Optional[Set[Optional[str]]] = None,
    ) -> int:
        """
        Sends an event immediately over TCP WebSocket.
        If target_session_ids is None, broadcasts to all connected clients.
        Otherwise broadcasts only to matching session IDs (preserving cross-device isolation).
        """
        delivered = 0
        with self._lock:
            if target_session_ids is None:
                self._recent_events["__global__"].append(event)
                targets = list(self._clients)
            else:
                for sid in target_session_ids:
                    self._recent_events[sid or "__global__"].append(event)
                targets = [c for c in self._clients if c[1] in target_session_ids]

        dead: List[Tuple[WebSocket, Optional[str]]] = []
        for ws, sid in targets:
            try:
                await ws.send_json(event)
                delivered += 1
            except Exception:
                dead.append((ws, sid))

        if dead:
            with self._lock:
                for item in dead:
                    self._clients.discard(item)

        return delivered

    def publish_sync(
        self,
        event: Dict[str, Any],
        target_session_ids: Optional[Set[Optional[str]]] = None,
    ) -> bool:
        """
        Thread-safe publisher usable from synchronous boto3 executors or daemon timers.
        Schedules broadcast onto the ASGI event loop immediately over TCP WebSocket.
        """
        # Always persist into ring buffer right away even if no client is currently connected
        with self._lock:
            if target_session_ids is None:
                self._recent_events["__global__"].append(event)
            else:
                for sid in target_session_ids:
                    self._recent_events[sid or "__global__"].append(event)

        loop = self._loop
        if loop is None or loop.is_closed():
            try:
                loop = asyncio.get_running_loop()
            except RuntimeError:
                return False

        async def _send():
            dead: List[Tuple[WebSocket, Optional[str]]] = []
            with self._lock:
                if target_session_ids is None:
                    targets = list(self._clients)
                else:
                    targets = [c for c in self._clients if c[1] in target_session_ids]
            for ws, sid in targets:
                try:
                    await ws.send_json(event)
                except Exception:
                    dead.append((ws, sid))
            if dead:
                with self._lock:
                    for item in dead:
                        self._clients.discard(item)

        try:
            current_loop = asyncio.get_running_loop()
            if current_loop is loop:
                loop.create_task(_send())
                return True
        except RuntimeError:
            pass

        try:
            asyncio.run_coroutine_threadsafe(_send(), loop)
            return True
        except Exception as exc:
            logger.debug(f"Event bus thread-safe dispatch note: {exc}")
            return False

    def build_instance_state_event(
        self,
        instance_id: str,
        state: str,
        previous_state: Optional[str] = None,
        region: Optional[str] = None,
        account_id: Optional[str] = None,
        source: str = "aws_webhook",
    ) -> Dict[str, Any]:
        clean_state = str(state).lower().strip()
        prev_clean = str(previous_state).lower().strip() if previous_state else None
        return {
            "type": "INSTANCE_STATE_CHANGED",
            "event": "EC2_STATE_CHANGE",
            "instance_id": instance_id,
            "instanceId": instance_id,
            "state": clean_state,
            "previous_state": prev_clean,
            "region": region,
            "account_id": account_id,
            "source": source,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "epoch_ms": int(time.time() * 1000),
        }

    def publish_instance_state_sync(
        self,
        instance_id: str,
        state: str,
        previous_state: Optional[str] = None,
        region: Optional[str] = None,
        account_id: Optional[str] = None,
        source: str = "backend",
        target_session_ids: Optional[Set[Optional[str]]] = None,
    ) -> Dict[str, Any]:
        event = self.build_instance_state_event(
            instance_id=instance_id,
            state=state,
            previous_state=previous_state,
            region=region,
            account_id=account_id,
            source=source,
        )
        self.publish_sync(event, target_session_ids=target_session_ids)
        return event


realtime_event_bus = RealtimeEventBus()

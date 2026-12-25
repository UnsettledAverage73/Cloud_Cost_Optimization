import { useState, useEffect, useRef, useCallback } from 'react';
import { getClientSessionId } from '@/lib/session';
import { wsUrl as buildWsUrl } from '@/lib/formatters';

export interface TelemetryDatapoint {
  timestamp: string;
  cpu: number | null;
  mem: number | null;
  disk: number | null;
  net_in_bytes: number | null;
  net_out_bytes: number | null;
  packets_in: number | null;
  packets_out: number | null;
  cpu_credits?: number | null;
  is_guest_agent?: boolean;
  is_real_cloudwatch?: boolean;
  source?: string;
}

export type TelemetrySource = 'cloudwatch' | 'guest_agent' | 'stopped' | 'no_data';
export type TelemetryTimeframe = '1h' | '3h' | '12h' | '1d' | '3d' | '1w';

interface CachedTelemetrySnapshot {
  points: TelemetryDatapoint[];
  source: TelemetrySource;
  instanceState: string | null;
  hasGuestAgent: boolean;
  lastSyncedAt: string | null;
  savedAtMs: number;
}

const SNAPSHOT_CACHE_MAX = 40;
const SNAPSHOT_CACHE_TTL_MS = 5 * 60 * 1000;
const telemetrySnapshotCache = new Map<string, CachedTelemetrySnapshot>();

function cacheKey(instanceId: string, tf: TelemetryTimeframe): string {
  const sid = typeof window !== 'undefined' ? getClientSessionId() : 'ssr';
  return `${sid}::${instanceId}::${tf}`;
}

function readSnapshotCache(instanceId: string, tf: TelemetryTimeframe): CachedTelemetrySnapshot | null {
  const entry = telemetrySnapshotCache.get(cacheKey(instanceId, tf));
  if (!entry) return null;
  if (Date.now() - entry.savedAtMs > SNAPSHOT_CACHE_TTL_MS) {
    telemetrySnapshotCache.delete(cacheKey(instanceId, tf));
    return null;
  }
  return entry;
}

function writeSnapshotCache(instanceId: string, tf: TelemetryTimeframe, snapshot: CachedTelemetrySnapshot) {
  if (telemetrySnapshotCache.size >= SNAPSHOT_CACHE_MAX) {
    const oldestKey = telemetrySnapshotCache.keys().next().value;
    if (oldestKey) telemetrySnapshotCache.delete(oldestKey);
  }
  telemetrySnapshotCache.set(cacheKey(instanceId, tf), snapshot);
}

export function clearTelemetrySessionCache() {
  telemetrySnapshotCache.clear();
}

export function useRealtimeTelemetry(
  instanceId: string | null | undefined,
  maxPoints = 60,
  apiUrl?: (p: string) => string,
  onStateChange?: (state: string) => void,
) {
  const [points, setPoints] = useState<TelemetryDatapoint[]>([]);
  const [isLive, setIsLive] = useState(false);
  const [connectionMode, setConnectionMode] = useState<'websocket' | 'rest_polling' | 'disconnected'>('disconnected');
  const [dataSource, setDataSource] = useState<TelemetrySource>('no_data');
  const [instanceState, setInstanceState] = useState<string | null>(null);
  const [hasGuestAgent, setHasGuestAgent] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [timeframe, setTimeframe] = useState<TelemetryTimeframe>('1h');

  const wsRef = useRef<WebSocket | null>(null);
  const restAbortRef = useRef<AbortController | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollingIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const heartbeatIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const reconnectAttemptRef = useRef(0);
  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;

  const hoursForTimeframe = (tf: TelemetryTimeframe) => {
    switch (tf) {
      case '3h': return 3;
      case '12h': return 12;
      case '1d': return 24;
      case '3d': return 72;
      case '1w': return 168;
      default: return 2;
    }
  };

  const applySnapshot = useCallback((msg: any, targetId?: string) => {
    const nextPts: TelemetryDatapoint[] = Array.isArray(msg?.datapoints)
      ? msg.datapoints.slice(-maxPoints)
      : [];
    const nextSource: TelemetrySource =
      msg?.source === 'cloudwatch' || msg?.source === 'guest_agent' || msg?.source === 'stopped'
        ? msg.source
        : nextPts.some((p) => p?.is_guest_agent)
          ? 'guest_agent'
          : nextPts.length > 0
            ? 'cloudwatch'
            : 'no_data';
    const nextState = msg?.instance_state ? String(msg.instance_state).toLowerCase() : null;
    const nextGuest = Boolean(msg?.has_guest_agent || nextPts.some((p) => p?.is_guest_agent));
    const syncedAt = msg?.last_synced || new Date().toISOString();

    setPoints(nextPts);
    setDataSource(nextSource);
    setHasGuestAgent(nextGuest);
    setLastSyncedAt(syncedAt);
    if (nextState) {
      setInstanceState(nextState);
      onStateChangeRef.current?.(nextState);
    }
    setIsLive(nextPts.length > 0 && nextSource !== 'stopped');

    const cacheTarget = targetId || instanceId;
    if (cacheTarget) {
      writeSnapshotCache(cacheTarget, timeframe, {
        points: nextPts,
        source: nextSource,
        instanceState: nextState,
        hasGuestAgent: nextGuest,
        lastSyncedAt: syncedAt,
        savedAtMs: Date.now(),
      });
    }
  }, [maxPoints, instanceId, timeframe]);

  // Abortable REST snapshot fetcher (prevents stale responses from overwriting newer selections)
  const fetchRestSnapshot = useCallback(async (id: string) => {
    restAbortRef.current?.abort();
    const controller = new AbortController();
    restAbortRef.current = controller;

    try {
      const hrs = hoursForTimeframe(timeframe);
      const path = `/api/v2/telemetry/${encodeURIComponent(id)}/live?hours=${hrs}`;
      const endpoint = apiUrl ? apiUrl(path) : path;
      const res = await fetch(endpoint, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (res.ok) {
        const data = await res.json();
        if (controller.signal.aborted) return;
        applySnapshot(data, id);
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
          setConnectionMode('rest_polling');
        }
      }
    } catch (err: any) {
      if (err?.name === 'AbortError' || controller.signal.aborted) return;
      if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
        setConnectionMode('disconnected');
      }
    }
  }, [apiUrl, applySnapshot, timeframe]);

  useEffect(() => {
    if (!instanceId) {
      setPoints([]);
      setIsLive(false);
      setDataSource('no_data');
      setInstanceState(null);
      setHasGuestAgent(false);
      setLastSyncedAt(null);
      setReconnectAttempt(0);
      setConnectionMode('disconnected');
      return;
    }

    const currentId = instanceId;
    let isSubscribed = true;
    reconnectAttemptRef.current = 0;
    setReconnectAttempt(0);

    // Hydrate instantly from session-scoped cache to avoid blank flashes on tab switch
    const cached = readSnapshotCache(currentId, timeframe);
    if (cached) {
      setPoints(cached.points.slice(-maxPoints));
      setDataSource(cached.source);
      setInstanceState(cached.instanceState);
      setHasGuestAgent(cached.hasGuestAgent);
      setLastSyncedAt(cached.lastSyncedAt);
      setIsLive(cached.points.length > 0 && cached.source !== 'stopped');
    }

    // Fetch authoritative snapshot via REST first (carries X-CloudPulse-Session header)
    void fetchRestSnapshot(currentId);

    const stopPolling = () => {
      if (pollingIntervalRef.current) {
        clearInterval(pollingIntervalRef.current);
        pollingIntervalRef.current = null;
      }
    };

    const startPolling = () => {
      if (pollingIntervalRef.current || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) {
        return;
      }
      pollingIntervalRef.current = setInterval(() => {
        if (typeof document === 'undefined' || document.visibilityState === 'visible') {
          void fetchRestSnapshot(currentId);
        }
      }, 15000);
    };

    const stopHeartbeat = () => {
      if (heartbeatIntervalRef.current) {
        clearInterval(heartbeatIntervalRef.current);
        heartbeatIntervalRef.current = null;
      }
    };

    const scheduleReconnect = () => {
      if (!isSubscribed || reconnectTimeoutRef.current) return;
      const attempt = reconnectAttemptRef.current + 1;
      reconnectAttemptRef.current = attempt;
      setReconnectAttempt(attempt);
      const baseDelay = Math.min(30000, 2000 * Math.pow(2, Math.min(attempt - 1, 4)));
      const jitter = Math.floor(Math.random() * 600);
      reconnectTimeoutRef.current = setTimeout(() => {
        reconnectTimeoutRef.current = null;
        if (isSubscribed && (typeof document === 'undefined' || document.visibilityState !== 'hidden')) {
          connectWs();
        }
      }, baseDelay + jitter);
    };

    function connectWs() {
      if (!isSubscribed) return;

      try {
        const sid = getClientSessionId();
        const wsEndpoint = buildWsUrl(`/ws/telemetry/${encodeURIComponent(currentId)}`, {
          session_id: sid || undefined,
        });
        const ws = new WebSocket(wsEndpoint);
        wsRef.current = ws;

        ws.onopen = () => {
          if (!isSubscribed) {
            ws.close();
            return;
          }
          reconnectAttemptRef.current = 0;
          setReconnectAttempt(0);
          setConnectionMode('websocket');
          stopPolling();
          stopHeartbeat();
          heartbeatIntervalRef.current = setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              try {
                ws.send('PING');
              } catch {}
            }
          }, 25000);
        };

        ws.onmessage = (event) => {
          if (!isSubscribed) return;
          try {
            const msg = JSON.parse(event.data);
            if (msg.type === 'PONG') {
              return;
            }
            if (msg.type === 'HISTORY') {
              applySnapshot(msg, currentId);
            } else if (msg.type === 'TICK' && msg.datapoint) {
              const nowIso = new Date().toISOString();
              setLastSyncedAt(nowIso);
              setPoints((prev) => {
                const updated = [...prev, msg.datapoint];
                return updated.length > maxPoints ? updated.slice(updated.length - maxPoints) : updated;
              });
              if (msg.datapoint.is_guest_agent) {
                setHasGuestAgent(true);
                setDataSource('guest_agent');
              }
              if (msg.instance_state) {
                const nextState = String(msg.instance_state).toLowerCase();
                setInstanceState(nextState);
                onStateChangeRef.current?.(nextState);
              }
              setIsLive(true);
            }
          } catch {
            // ignore malformed JSON frames
          }
        };

        ws.onclose = () => {
          if (!isSubscribed) return;
          stopHeartbeat();
          setIsLive(false);
          setConnectionMode('rest_polling');
          startPolling();
          scheduleReconnect();
        };

        ws.onerror = () => {
          try {
            ws.close();
          } catch {}
        };
      } catch {
        setConnectionMode('rest_polling');
        startPolling();
        scheduleReconnect();
      }
    }

    const handleVisibilityChange = () => {
      if (!isSubscribed) return;
      if (document.visibilityState === 'hidden') {
        stopPolling();
        return;
      }
      // Tab became visible again — refresh immediately and ensure WS is alive
      void fetchRestSnapshot(currentId);
      if (!wsRef.current || wsRef.current.readyState === WebSocket.CLOSED) {
        connectWs();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    connectWs();

    return () => {
      isSubscribed = false;
      restAbortRef.current?.abort();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
      stopHeartbeat();
      stopPolling();
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      if (wsRef.current) {
        const socket = wsRef.current;
        wsRef.current = null;
        if (socket.readyState === WebSocket.OPEN) {
          try { socket.close(); } catch {}
        } else if (socket.readyState === WebSocket.CONNECTING) {
          socket.onopen = () => { try { socket.close(); } catch {} };
          socket.onmessage = null;
          socket.onerror = null;
          socket.onclose = null;
        }
      }
    };
  }, [instanceId, maxPoints, timeframe, fetchRestSnapshot, applySnapshot]);

  return {
    points,
    isLive,
    connectionMode,
    dataSource,
    instanceState,
    hasGuestAgent,
    lastSyncedAt,
    reconnectAttempt,
    timeframe,
    setTimeframe,
    latestPoint: points.length > 0 ? points[points.length - 1] : null,
    refresh: () => {
      if (instanceId) void fetchRestSnapshot(instanceId);
    },
  };
}

import { useState, useEffect, useRef, useCallback } from 'react';
import { getClientSessionId } from '@/lib/session';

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
  const [timeframe, setTimeframe] = useState<'1h' | '3h' | '12h' | '1d' | '3d' | '1w'>('1h');

  const wsRef = useRef<WebSocket | null>(null);
  const reconnectTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const pollingIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const onStateChangeRef = useRef(onStateChange);
  onStateChangeRef.current = onStateChange;

  const hoursForTimeframe = (tf: string) => {
    switch (tf) {
      case '3h': return 3;
      case '12h': return 12;
      case '1d': return 24;
      case '3d': return 72;
      case '1w': return 168;
      default: return 2;
    }
  };

  const applySnapshot = useCallback((msg: any) => {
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

    setPoints(nextPts);
    setDataSource(nextSource);
    setHasGuestAgent(Boolean(msg?.has_guest_agent || nextPts.some((p) => p?.is_guest_agent)));
    if (msg?.instance_state) {
      setInstanceState(String(msg.instance_state).toLowerCase());
      onStateChangeRef.current?.(String(msg.instance_state).toLowerCase());
    }
    setIsLive(nextPts.length > 0 && nextSource !== 'stopped');
  }, [maxPoints]);

  // Real REST fetcher if WebSocket is unavailable
  const fetchRestSnapshot = useCallback(async (id: string) => {
    try {
      const hrs = hoursForTimeframe(timeframe);
      const path = `/api/v2/telemetry/${encodeURIComponent(id)}/live?hours=${hrs}`;
      const endpoint = apiUrl ? apiUrl(path) : path;
      const res = await fetch(endpoint);
      if (res.ok) {
        const data = await res.json();
        applySnapshot(data);
        setConnectionMode('rest_polling');
      }
    } catch {
      setConnectionMode('disconnected');
    }
  }, [apiUrl, applySnapshot, timeframe]);

  useEffect(() => {
    if (!instanceId) {
      setPoints([]);
      setIsLive(false);
      setDataSource('no_data');
      setInstanceState(null);
      setHasGuestAgent(false);
      setConnectionMode('disconnected');
      return;
    }

    const currentId = instanceId;
    let isSubscribed = true;

    // Fetch authoritative snapshot via REST first (carries X-CloudPulse-Session header)
    fetchRestSnapshot(currentId);

    function connectWs() {
      if (!isSubscribed) return;

      try {
        const protocol = typeof window !== 'undefined' && window.location.protocol === 'https:' ? 'wss:' : 'ws:';
        let wsHost = typeof window !== 'undefined' ? window.location.host : 'localhost:8000';
        if (process.env.NEXT_PUBLIC_WS_URL) {
          wsHost = process.env.NEXT_PUBLIC_WS_URL.replace(/^https?:\/\//, '').replace(/^wss?:\/\//, '');
        } else if (process.env.NEXT_PUBLIC_API_URL) {
          wsHost = process.env.NEXT_PUBLIC_API_URL.replace(/^https?:\/\//, '').replace(/^wss?:\/\//, '');
        }

        const sid = getClientSessionId();
        const sidQuery = sid ? `?session_id=${encodeURIComponent(sid)}` : '';
        const wsUrl = `${protocol}//${wsHost}/ws/telemetry/${encodeURIComponent(currentId)}${sidQuery}`;
        const ws = new WebSocket(wsUrl);
        wsRef.current = ws;

        ws.onopen = () => {
          if (!isSubscribed) {
            ws.close();
            return;
          }
          setConnectionMode('websocket');
          if (pollingIntervalRef.current) {
            clearInterval(pollingIntervalRef.current);
            pollingIntervalRef.current = null;
          }
        };

        ws.onmessage = (event) => {
          if (!isSubscribed) return;
          try {
            const msg = JSON.parse(event.data);
            if (msg.type === 'HISTORY') {
              applySnapshot(msg);
            } else if (msg.type === 'TICK' && msg.datapoint) {
              setPoints((prev) => {
                const updated = [...prev, msg.datapoint];
                return updated.length > maxPoints ? updated.slice(updated.length - maxPoints) : updated;
              });
              if (msg.datapoint.is_guest_agent) {
                setHasGuestAgent(true);
                setDataSource('guest_agent');
              }
              if (msg.instance_state) {
                setInstanceState(String(msg.instance_state).toLowerCase());
                onStateChangeRef.current?.(String(msg.instance_state).toLowerCase());
              }
              setIsLive(true);
            }
          } catch {
            // ignore malformed JSON frames
          }
        };

        ws.onclose = () => {
          if (!isSubscribed) return;
          setIsLive(false);
          setConnectionMode('rest_polling');
          if (!pollingIntervalRef.current) {
            pollingIntervalRef.current = setInterval(() => fetchRestSnapshot(currentId), 15000);
          }
          reconnectTimeoutRef.current = setTimeout(() => {
            if (isSubscribed) connectWs();
          }, 15000);
        };

        ws.onerror = () => {
          ws.close();
        };
      } catch {
        setConnectionMode('rest_polling');
        if (!pollingIntervalRef.current) {
          pollingIntervalRef.current = setInterval(() => fetchRestSnapshot(currentId), 15000);
        }
      }
    }

    connectWs();

    return () => {
      isSubscribed = false;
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
      if (reconnectTimeoutRef.current) {
        clearTimeout(reconnectTimeoutRef.current);
        reconnectTimeoutRef.current = null;
      }
      if (pollingIntervalRef.current) {
        clearInterval(pollingIntervalRef.current);
        pollingIntervalRef.current = null;
      }
    };
  }, [instanceId, maxPoints, fetchRestSnapshot, applySnapshot]);

  return {
    points,
    isLive,
    connectionMode,
    dataSource,
    instanceState,
    hasGuestAgent,
    timeframe,
    setTimeframe,
    latestPoint: points.length > 0 ? points[points.length - 1] : null,
    refresh: () => {
      if (instanceId) fetchRestSnapshot(instanceId);
    },
  };
}

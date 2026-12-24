import { useEffect, useRef } from 'react'
import { getClientSessionId } from '@/lib/session'

export interface InstanceStateEvent {
  type: 'INSTANCE_STATE_CHANGED' | 'EC2_STATE_CHANGE'
  instance_id: string
  state: string
  previous_state?: string | null
  region?: string | null
  account_id?: string | null
  source?: string
  timestamp?: string
}

interface UseRealtimeEventStreamOptions {
  enabled: boolean
  onStateChange: (event: InstanceStateEvent) => void
  onConnectionChange?: (connected: boolean) => void
  onReconnect?: () => void
}

const DEFAULT_PROD_WS_URL = 'wss://cloud-cost-optimization.onrender.com/ws/instances'

/**
 * Persistent full-duplex TCP WebSocket connection to `/ws/instances`.
 * Sends a `"ping"` keep-alive every 25s, auto-reconnects with exponential backoff,
 * and handles both `EC2_STATE_CHANGE` and `INSTANCE_STATE_CHANGED` live events.
 */
export function useRealtimeEventStream({
  enabled,
  onStateChange,
  onConnectionChange,
  onReconnect,
}: UseRealtimeEventStreamOptions) {
  const onStateRef = useRef(onStateChange)
  const onConnRef = useRef(onConnectionChange)
  const onReconnectRef = useRef(onReconnect)
  onStateRef.current = onStateChange
  onConnRef.current = onConnectionChange
  onReconnectRef.current = onReconnect

  useEffect(() => {
    if (!enabled || typeof window === 'undefined') {
      onConnRef.current?.(false)
      return
    }

    let cancelled = false
    let ws: WebSocket | null = null
    let hbTimer: ReturnType<typeof setInterval> | null = null
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null
    let retryMs = 1000
    let hasConnectedOnce = false

    const clearTimers = () => {
      if (hbTimer) {
        clearInterval(hbTimer)
        hbTimer = null
      }
      if (reconnectTimer) {
        clearTimeout(reconnectTimer)
        reconnectTimer = null
      }
    }

    const resolveWsUrl = () => {
      const apiBase = (process.env.NEXT_PUBLIC_API_URL || '').trim().replace(/\/+$/, '')
      const wsBase = (process.env.NEXT_PUBLIC_WS_URL || '').trim().replace(/\/+$/, '')
      let url: string
      if (wsBase) {
        const norm = wsBase.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:')
        url = norm.endsWith('/ws/instances') || norm.endsWith('/ws/events') ? norm : `${norm}/ws/instances`
      } else if (apiBase) {
        url = `${apiBase.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:')}/ws/instances`
      } else if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
        url = 'ws://localhost:8000/ws/instances'
      } else {
        url = DEFAULT_PROD_WS_URL
      }
      const sid = getClientSessionId()
      return sid ? `${url}?session_id=${encodeURIComponent(sid)}` : url
    }

    const handleStateMessage = (msg: any) => {
      const instanceId = msg?.instance_id || msg?.instanceId || msg?.detail?.['instance-id']
      const nextState = msg?.state || msg?.detail?.state
      const isMatch =
        msg?.type === 'EC2_STATE_CHANGE' ||
        msg?.type === 'INSTANCE_STATE_CHANGED' ||
        msg?.event === 'EC2_STATE_CHANGE'
      if (isMatch && instanceId && nextState) {
        onStateRef.current({
          type: 'EC2_STATE_CHANGE',
          instance_id: String(instanceId),
          state: String(nextState).toLowerCase(),
          previous_state: msg.previous_state ?? null,
          region: msg.region ?? null,
          account_id: msg.account_id ?? null,
          source: msg.source || 'ws/instances',
          timestamp: msg.timestamp,
        })
      }
    }

    const connect = () => {
      if (cancelled) return
      try {
        ws = new WebSocket(resolveWsUrl())
      } catch {
        onConnRef.current?.(false)
        reconnectTimer = setTimeout(connect, retryMs)
        retryMs = Math.min(15000, retryMs * 2)
        return
      }

      ws.onopen = () => {
        if (cancelled) {
          ws?.close()
          return
        }
        onConnRef.current?.(true)
        const wasReconnect = hasConnectedOnce
        hasConnectedOnce = true
        retryMs = 1000
        if (wasReconnect) {
          onReconnectRef.current?.()
        }
        hbTimer = setInterval(() => {
          if (ws && ws.readyState === WebSocket.OPEN) {
            try {
              ws.send('ping')
            } catch {}
          }
        }, 25000)
      }

      ws.onmessage = (evt) => {
        if (cancelled) return
        if (typeof evt.data === 'string' && evt.data.trim().toLowerCase() === 'pong') {
          return
        }
        try {
          const msg = JSON.parse(evt.data)
          if (msg?.type === 'CONNECTED' && Array.isArray(msg.recent_events)) {
            msg.recent_events.forEach(handleStateMessage)
          } else {
            handleStateMessage(msg)
          }
        } catch {
          // ignore non-JSON frames
        }
      }

      ws.onclose = () => {
        clearTimers()
        if (cancelled) return
        onConnRef.current?.(false)
        reconnectTimer = setTimeout(connect, retryMs)
        retryMs = Math.min(15000, retryMs * 2)
      }

      ws.onerror = () => {
        try {
          if (ws && ws.readyState === WebSocket.OPEN) ws.close()
        } catch {}
      }
    }

    connect()

    return () => {
      cancelled = true
      clearTimers()
      onConnRef.current?.(false)
      if (ws) {
        const socket = ws
        ws = null
        if (socket.readyState === WebSocket.OPEN) {
          try {
            socket.close()
          } catch {}
        } else if (socket.readyState === WebSocket.CONNECTING) {
          socket.onopen = () => {
            try {
              socket.close()
            } catch {}
          }
          socket.onmessage = null
          socket.onerror = null
          socket.onclose = null
        }
      }
    }
  }, [enabled])
}

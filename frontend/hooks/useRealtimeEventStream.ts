import { useEffect, useRef } from 'react'
import { getClientSessionId } from '@/lib/session'

export interface InstanceStateEvent {
  type: 'INSTANCE_STATE_CHANGED'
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

/**
 * Maintains a persistent full-duplex TCP WebSocket connection to `/ws/events`
 * so AWS EventBridge/SNS webhooks, Slack Turn-Off actions, and auto-shutdowns
 * update the dashboard instantly without polling or manual refresh.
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
      let base: string
      if (wsBase) {
        base = wsBase.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:')
      } else if (apiBase) {
        base = apiBase.replace(/^http:/, 'ws:').replace(/^https:/, 'wss:')
      } else {
        const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
        base = `${protocol}//${window.location.host}`
      }
      const sid = getClientSessionId()
      const query = sid ? `?session_id=${encodeURIComponent(sid)}` : ''
      return `${base}/ws/events${query}`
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
              ws.send(JSON.stringify({ type: 'PING' }))
            } catch {}
          }
        }, 25000)
      }

      ws.onmessage = (evt) => {
        if (cancelled) return
        try {
          const msg = JSON.parse(evt.data)
          if (msg?.type === 'INSTANCE_STATE_CHANGED' && msg.instance_id && msg.state) {
            onStateRef.current(msg as InstanceStateEvent)
          } else if (msg?.type === 'CONNECTED' && Array.isArray(msg.recent_events)) {
            msg.recent_events.forEach((ev: any) => {
              if (ev?.type === 'INSTANCE_STATE_CHANGED' && ev.instance_id && ev.state) {
                onStateRef.current(ev as InstanceStateEvent)
              }
            })
          }
        } catch {
          // ignore malformed frames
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
          ws?.close()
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
          // Close cleanly after handshake completes to avoid "closed before established" console errors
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

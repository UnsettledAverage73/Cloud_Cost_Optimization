export const SESSION_STORAGE_KEY = 'cloudpulse_session_id'
export const SESSION_HEADER_NAME = 'X-CloudPulse-Session'

function generateSessionId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `cp-${crypto.randomUUID()}`
  }
  const rand = Math.random().toString(36).slice(2) + Date.now().toString(36)
  return `cp-${rand}`
}

export function getClientSessionId(): string {
  if (typeof window === 'undefined') return ''
  try {
    let existing = window.localStorage.getItem(SESSION_STORAGE_KEY)
    if (!existing || !/^[A-Za-z0-9_-]{8,128}$/.test(existing)) {
      existing = generateSessionId()
      window.localStorage.setItem(SESSION_STORAGE_KEY, existing)
    }
    return existing
  } catch {
    return generateSessionId()
  }
}

let fetchPatched = false

function shouldAttachSessionHeader(input: RequestInfo | URL): boolean {
  try {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    if (rawUrl.startsWith('/api/')) return true
    const configuredBase = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '')
    if (configuredBase && rawUrl.startsWith(configuredBase)) return true
    if (typeof window !== 'undefined') {
      const parsed = new URL(rawUrl, window.location.origin)
      if (parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/')) return true
      if (
        (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1') &&
        parsed.port === '8000'
      ) {
        return true
      }
      if (parsed.hostname.endsWith('.onrender.com') && parsed.pathname.startsWith('/api/')) {
        return true
      }
    }
  } catch {
    return false
  }
  return false
}

export function installSessionFetchInterceptor(): void {
  if (typeof window === 'undefined' || fetchPatched) return
  fetchPatched = true
  const originalFetch = window.fetch.bind(window)
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    if (!shouldAttachSessionHeader(input)) {
      return originalFetch(input, init)
    }
    const sid = getClientSessionId()
    if (!sid) return originalFetch(input, init)

    const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined))
    if (!headers.has(SESSION_HEADER_NAME)) {
      headers.set(SESSION_HEADER_NAME, sid)
    }
    return originalFetch(input, { ...init, headers })
  }
}

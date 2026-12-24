import { apiUrl as defaultApiUrl } from '@/lib/formatters'
import { getClientSessionId, SESSION_HEADER_NAME } from '@/lib/session'

export type UrlResolver = (path: string) => string

export interface ApiRequestOptions extends Omit<RequestInit, 'body'> {
  /** Request body; plain objects/arrays are JSON-serialized automatically. */
  body?: unknown
  /** Per-request timeout in milliseconds (default: 25_000). Set to 0 to disable. */
  timeoutMs?: number
  /** Custom URL resolver (falls back to centralized formatters.apiUrl). */
  resolveUrl?: UrlResolver
}

export class ApiError extends Error {
  readonly status: number
  readonly url: string
  readonly body: unknown

  constructor(message: string, status: number, url: string, body?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.url = url
    this.body = body
  }
}

export function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const name = (error as { name?: unknown }).name
  return name === 'AbortError'
}

export function extractErrorMessage(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const record = body as Record<string, unknown>
    if (typeof record.detail === 'string' && record.detail.trim()) return record.detail
    if (typeof record.message === 'string' && record.message.trim()) return record.message
    if (typeof record.error === 'string' && record.error.trim()) return record.error
  }
  return fallback
}

function isBodyInit(value: unknown): value is BodyInit {
  if (typeof value === 'string') return true
  if (typeof Blob !== 'undefined' && value instanceof Blob) return true
  if (typeof FormData !== 'undefined' && value instanceof FormData) return true
  if (typeof URLSearchParams !== 'undefined' && value instanceof URLSearchParams) return true
  if (typeof ArrayBuffer !== 'undefined' && (value instanceof ArrayBuffer || ArrayBuffer.isView(value))) return true
  return false
}

/**
 * Composes an optional caller AbortSignal with an optional timeout into one AbortController.
 * Always call `cleanup()` in a `finally` block to prevent leaked timers and listeners.
 */
function createLinkedController(externalSignal: AbortSignal | null | undefined, timeoutMs: number) {
  const controller = new AbortController()
  let timedOut = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason)
  }

  if (externalSignal) {
    if (externalSignal.aborted) {
      controller.abort(externalSignal.reason)
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true })
    }
  }

  if (timeoutMs > 0 && !controller.signal.aborted) {
    timer = setTimeout(() => {
      timedOut = true
      controller.abort(new DOMException(`Timed out after ${Math.round(timeoutMs / 1000)}s`, 'AbortError'))
    }, timeoutMs)
  }

  const cleanup = () => {
    if (timer !== undefined) clearTimeout(timer)
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort)
    }
  }

  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup,
  }
}

export async function apiRequest<T = unknown>(
  path: string,
  options: ApiRequestOptions = {}
): Promise<T> {
  const {
    body,
    timeoutMs = 25_000,
    resolveUrl = defaultApiUrl,
    headers: initHeaders,
    signal: externalSignal,
    ...rest
  } = options

  const resolvedUrl = resolveUrl(path)
  const headers = new Headers(initHeaders)

  if (typeof window !== 'undefined' && !headers.has(SESSION_HEADER_NAME)) {
    const sid = getClientSessionId()
    if (sid) headers.set(SESSION_HEADER_NAME, sid)
  }

  let serializedBody: BodyInit | undefined
  if (body !== undefined && body !== null) {
    if (isBodyInit(body)) {
      serializedBody = body
    } else {
      serializedBody = JSON.stringify(body)
      if (!headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json')
      }
    }
  }

  const linked = createLinkedController(externalSignal, timeoutMs)

  try {
    const response = await fetch(resolvedUrl, {
      ...rest,
      headers,
      body: serializedBody,
      signal: linked.signal,
    })

    if (response.status === 204) {
      return undefined as T
    }

    const parsedBody = await response.json().catch(() => null)

    if (!response.ok) {
      const message = extractErrorMessage(parsedBody, `Request failed (${response.status})`)
      throw new ApiError(message, response.status, resolvedUrl, parsedBody)
    }

    return parsedBody as T
  } catch (error) {
    if (linked.didTimeout()) {
      throw new ApiError(
        `Request timed out after ${Math.round(timeoutMs / 1000)}s`,
        408,
        resolvedUrl
      )
    }
    throw error
  } finally {
    linked.cleanup()
  }
}

export interface ApiClient {
  request: <T = unknown>(path: string, options?: ApiRequestOptions) => Promise<T>
  get: <T = unknown>(path: string, options?: Omit<ApiRequestOptions, 'method' | 'body'>) => Promise<T>
  post: <T = unknown>(path: string, body?: unknown, options?: Omit<ApiRequestOptions, 'method' | 'body'>) => Promise<T>
  put: <T = unknown>(path: string, body?: unknown, options?: Omit<ApiRequestOptions, 'method' | 'body'>) => Promise<T>
  patch: <T = unknown>(path: string, body?: unknown, options?: Omit<ApiRequestOptions, 'method' | 'body'>) => Promise<T>
  delete: <T = unknown>(path: string, options?: Omit<ApiRequestOptions, 'method' | 'body'>) => Promise<T>
}

export function createApiClient(resolveUrl: UrlResolver = defaultApiUrl): ApiClient {
  const safeResolve: UrlResolver = (path) => (typeof resolveUrl === 'function' ? resolveUrl(path) : defaultApiUrl(path))
  return {
    request: <T = unknown>(path: string, options: ApiRequestOptions = {}) =>
      apiRequest<T>(path, { ...options, resolveUrl: safeResolve }),
    get: <T = unknown>(path: string, options: Omit<ApiRequestOptions, 'method' | 'body'> = {}) =>
      apiRequest<T>(path, { ...options, method: 'GET', resolveUrl: safeResolve }),
    post: <T = unknown>(path: string, body?: unknown, options: Omit<ApiRequestOptions, 'method' | 'body'> = {}) =>
      apiRequest<T>(path, { ...options, method: 'POST', body, resolveUrl: safeResolve }),
    put: <T = unknown>(path: string, body?: unknown, options: Omit<ApiRequestOptions, 'method' | 'body'> = {}) =>
      apiRequest<T>(path, { ...options, method: 'PUT', body, resolveUrl: safeResolve }),
    patch: <T = unknown>(path: string, body?: unknown, options: Omit<ApiRequestOptions, 'method' | 'body'> = {}) =>
      apiRequest<T>(path, { ...options, method: 'PATCH', body, resolveUrl: safeResolve }),
    delete: <T = unknown>(path: string, options: Omit<ApiRequestOptions, 'method' | 'body'> = {}) =>
      apiRequest<T>(path, { ...options, method: 'DELETE', resolveUrl: safeResolve }),
  }
}

export const apiClient = createApiClient()

import { describe, it, expect, afterEach, vi } from 'vitest'
import { ApiError, apiRequest, createApiClient, extractErrorMessage, isAbortError } from '@/lib/api-client'

describe('api-client', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('serializes JSON bodies and attaches Content-Type for POST requests', async () => {
    const mockFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () => Promise.resolve({ id: 'job-1' }),
    })
    global.fetch = mockFetch as unknown as typeof fetch

    const client = createApiClient((p) => `http://localhost:8000${p}`)
    const data = await client.post<{ id: string }>('/api/v2/jobs', { env: 'dev' })

    expect(data).toEqual({ id: 'job-1' })
    expect(mockFetch).toHaveBeenCalledTimes(1)
    const [url, init] = mockFetch.mock.calls[0]
    expect(url).toBe('http://localhost:8000/api/v2/jobs')
    expect(init.method).toBe('POST')
    expect(init.body).toBe(JSON.stringify({ env: 'dev' }))
    expect(new Headers(init.headers).get('Content-Type')).toBe('application/json')
  })

  it('throws typed ApiError with backend detail message on non-2xx responses', async () => {
    global.fetch = vi.fn().mockResolvedValue({
      ok: false,
      status: 422,
      json: () => Promise.resolve({ detail: 'Invalid cron expression' }),
    }) as unknown as typeof fetch

    await expect(
      apiRequest('/api/v2/scheduler/schedules', { resolveUrl: (p) => `http://localhost:8000${p}` })
    ).rejects.toMatchObject({
      name: 'ApiError',
      status: 422,
      message: 'Invalid cron expression',
    })
  })

  it('handles 204 No Content without attempting JSON parse', async () => {
    const jsonSpy = vi.fn()
    global.fetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 204,
      json: jsonSpy,
    }) as unknown as typeof fetch

    const res = await apiRequest<void>('/api/v2/resource/1', {
      method: 'DELETE',
      resolveUrl: (p) => `http://localhost:8000${p}`,
    })
    expect(res).toBeUndefined()
    expect(jsonSpy).not.toHaveBeenCalled()
  })

  it('aborts in-flight requests cleanly when external AbortSignal fires', async () => {
    const controller = new AbortController()
    global.fetch = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'))
        })
      })
    }) as unknown as typeof fetch

    const promise = apiRequest('/api/v2/slow', {
      signal: controller.signal,
      timeoutMs: 0,
      resolveUrl: (p) => `http://localhost:8000${p}`,
    })

    controller.abort()
    let caught: unknown
    try {
      await promise
    } catch (err) {
      caught = err
    }
    expect(isAbortError(caught)).toBe(true)
  })

  it('converts timeout aborts into ApiError(408)', async () => {
    vi.useFakeTimers()
    global.fetch = vi.fn().mockImplementation((_url: string, init?: RequestInit) => {
      return new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          reject(new DOMException('Aborted', 'AbortError'))
        })
      })
    }) as unknown as typeof fetch

    const promise = apiRequest('/api/v2/timeout', {
      timeoutMs: 5000,
      resolveUrl: (p) => `http://localhost:8000${p}`,
    })

    const assertion = expect(promise).rejects.toBeInstanceOf(ApiError)
    const statusAssertion = expect(promise).rejects.toMatchObject({
      status: 408,
      message: 'Request timed out after 5s',
    })

    await vi.advanceTimersByTimeAsync(5000)
    await assertion
    await statusAssertion
  })

  it('extracts detail, message, or error strings safely', () => {
    expect(extractErrorMessage({ detail: 'bad' }, 'fallback')).toBe('bad')
    expect(extractErrorMessage({ message: 'oops' }, 'fallback')).toBe('oops')
    expect(extractErrorMessage({ error: 'denied' }, 'fallback')).toBe('denied')
    expect(extractErrorMessage(null, 'fallback')).toBe('fallback')
    expect(isAbortError(new Error('other'))).toBe(false)
    expect(isAbortError(null)).toBe(false)
  })
})

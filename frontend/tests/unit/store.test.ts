import { describe, it, expect, beforeEach, vi } from 'vitest'
import { useDashboardStore } from '@/stores/useDashboardStore'

describe('Zustand Dashboard Store & Caching Orchestrator', () => {
  beforeEach(() => {
    // Reset store state
    useDashboardStore.setState({
      view: 'overview',
      currency: 'USD',
      provider: 'all',
      search: '',
      status: 'all',
      connectionState: { connected: false, status: 'disconnected', message: '' },
      connectionReady: false,
      nodes: [],
      summary: null,
      dataSources: {},
      lastFetchedAt: null,
      syncing: false,
      loading: true,
      dataError: '',
    })
  })

  it('updates view, currency, and search query', () => {
    const { setView, setCurrency, setSearch } = useDashboardStore.getState()

    setView('fleet')
    expect(useDashboardStore.getState().view).toBe('fleet')

    setCurrency('INR')
    expect(useDashboardStore.getState().currency).toBe('INR')

    setSearch('i-012345')
    expect(useDashboardStore.getState().search).toBe('i-012345')
  })

  it('invalidates cache when cloud provider changes', () => {
    useDashboardStore.setState({ lastFetchedAt: Date.now() })
    expect(useDashboardStore.getState().lastFetchedAt).not.toBeNull()

    const { setProvider } = useDashboardStore.getState()
    setProvider('AWS')

    expect(useDashboardStore.getState().provider).toBe('AWS')
    expect(useDashboardStore.getState().lastFetchedAt).toBeNull()
  })

  it('does not fetch live data when disconnected and sets guidance message', async () => {
    useDashboardStore.setState({ connectionReady: true, connectionState: { connected: false, status: 'disconnected', message: '' } })
    const { fetchData } = useDashboardStore.getState()

    const mockApiUrl = vi.fn()
    await fetchData(mockApiUrl)

    expect(mockApiUrl).not.toHaveBeenCalled()
    expect(useDashboardStore.getState().dataError).toContain('Connect an AWS account')
  })

  it('handles graceful fallback summary when backend summary fails but nodes/spend succeed', async () => {
    useDashboardStore.setState({
      connectionReady: true,
      connectionState: { connected: true, status: 'success', message: '' },
    })

    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/v1/dashboard/summary')) {
        return Promise.reject(new Error('Summary API down'))
      }
      if (url.includes('/api/nodes')) {
        return Promise.resolve([
          { instance_id: 'i-1', state: 'running' },
          { instance_id: 'i-2', state: 'stopped' },
        ])
      }
      if (url.includes('/api/spend')) {
        return Promise.resolve([{ date: '2026-03-20', aws: 150.0 }])
      }
      return Promise.resolve([])
    })

    // Mock global fetch
    global.fetch = vi.fn().mockImplementation((url: string) => {
      return mockFetch(url).then(
        (data: any) => ({
          ok: true,
          json: () => Promise.resolve(data),
        }),
        (err: any) => ({
          ok: false,
          json: () => Promise.resolve({ detail: err.message }),
        })
      )
    }) as any

    const apiUrl = (path: string) => `http://localhost:8000${path}`
    await useDashboardStore.getState().fetchData(apiUrl, true)

    const summary = useDashboardStore.getState().summary
    expect(summary).not.toBeNull()
    expect(summary?.total_nodes).toBe(2)
    expect(summary?.running_nodes).toBe(1)
    expect(summary?.partial).toBe(true)

    const dataSources = useDashboardStore.getState().dataSources
    expect(dataSources['summary']?.status).toBe('partial')
    expect(dataSources['nodes']?.status).toBe('ready')
  })

  it('toggles autoRefresh and updates state properly', () => {
    useDashboardStore.setState({ autoRefresh: false })
    const { toggleAutoRefresh, setAutoRefresh } = useDashboardStore.getState()

    toggleAutoRefresh()
    expect(useDashboardStore.getState().autoRefresh).toBe(true)

    toggleAutoRefresh()
    expect(useDashboardStore.getState().autoRefresh).toBe(false)

    setAutoRefresh(true)
    expect(useDashboardStore.getState().autoRefresh).toBe(true)
  })

  it('clears connection state and data when disconnectAccount is called', () => {
    useDashboardStore.setState({
      connectionReady: true,
      connectionState: { connected: true, status: 'success', message: 'Connected' },
      nodes: [{ instance_id: 'i-123', state: 'running' } as any],
    })

    const { disconnectAccount } = useDashboardStore.getState()
    disconnectAccount()

    expect(useDashboardStore.getState().connectionState.connected).toBe(false)
    expect(useDashboardStore.getState().connectionReady).toBe(false)
    expect(useDashboardStore.getState().nodes).toEqual([])
  })

  it('preserves existing nodes (stale-while-revalidate) if background refresh errors', async () => {
    const existingNodes = [{ instance_id: 'i-preserved-1', state: 'running' } as any]
    useDashboardStore.setState({
      connectionReady: true,
      connectionState: { connected: true, status: 'success', message: 'Connected' },
      nodes: existingNodes,
    })

    // Simulate backend throwing 500 on all endpoints
    global.fetch = vi.fn().mockImplementation(() =>
      Promise.resolve({
        ok: false,
        json: () => Promise.resolve({ detail: 'Temporary network breakdown' }),
      })
    ) as any

    const apiUrl = (path: string) => `http://localhost:8000${path}`
    await useDashboardStore.getState().fetchData(apiUrl, true)

    // Verify existing nodes were NOT wiped
    expect(useDashboardStore.getState().nodes).toEqual(existingNodes)
  })

  it('fetches and stores Free Tier and Complete Multi-Region Inventory data gracefully', async () => {
    useDashboardStore.setState({
      connectionReady: true,
      connectionState: { connected: true, status: 'success', message: 'Connected' },
      freeTierData: null,
      completeInventory: null,
    })

    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/v1/cloud/free-tier')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              free_tier_usage: [
                {
                  service: 'AmazonEC2',
                  usage_type: 'BoxUsage:t2.micro',
                  limit: 750,
                  actual_usage: 120,
                  unit: 'Hrs',
                  free_tier_type: '12MonthsFree',
                },
              ],
              account_plan: { account_plan_type: 'FREE', plan_label: 'AWS Free Plan' },
              budgets: [{ name: 'Zero-Spend', limit: 1, actual_spend: 0 }],
              free_tier_safe_mode: true,
              cost_explorer_enabled: false,
            }),
        })
      }
      if (url.includes('/api/v1/cloud/inventory/complete')) {
        return Promise.resolve({
          ok: true,
          json: () =>
            Promise.resolve({
              scanned_regions: ['us-east-1', 'ap-south-1'],
              universal_inventory: [{ service: 's3', name: 'my-bucket', region: 'us-east-1' }],
              lambda_functions: [{ function_name: 'fn-cost-alert', runtime: 'python3.12', region: 'us-east-1' }],
              dynamodb_tables: [{ table_name: 'sessions', region: 'ap-south-1' }],
              ecs_clusters: [],
              cloudfront_distributions: [],
              route53_zones: [{ id: 'Z123', name: 'example.com' }],
            }),
        })
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) })
    }) as any

    const apiUrl = (path: string) => `http://localhost:8000${path}`
    await useDashboardStore.getState().fetchData(apiUrl, true)

    const state = useDashboardStore.getState()
    expect(state.freeTierData?.account_plan?.account_plan_type).toBe('FREE')
    expect(state.freeTierData?.free_tier_usage).toHaveLength(1)
    expect(state.freeTierData?.budgets).toHaveLength(1)
    expect(state.completeInventory?.scanned_regions).toEqual(['us-east-1', 'ap-south-1'])
    expect(state.completeInventory?.lambda_functions).toHaveLength(1)
    expect(state.completeInventory?.dynamodb_tables).toHaveLength(1)
    expect(state.completeInventory?.route53_zones).toHaveLength(1)
    expect(state.dataSources['free_tier']?.status).toBe('ready')
    expect(state.dataSources['complete_inventory']?.status).toBe('ready')
  })

  it('degrades gracefully when free-tier or complete inventory endpoints return 404', async () => {
    useDashboardStore.setState({
      connectionReady: true,
      connectionState: { connected: true, status: 'success', message: 'Connected' },
      freeTierData: null,
      completeInventory: null,
    })

    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/v1/cloud/free-tier') || url.includes('/api/v1/cloud/inventory/complete')) {
        return Promise.resolve({
          ok: false,
          status: 404,
          json: () => Promise.resolve({ detail: 'Not found' }),
        })
      }
      if (url.includes('/api/v1/dashboard/summary')) {
        return Promise.resolve({
          ok: true,
          json: () => Promise.resolve({ monthly_spend: 0, running_nodes: 0, total_nodes: 0, wasted_monthly_spend: 0, critical_security_risks: 0 }),
        })
      }
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) })
    }) as any

    const apiUrl = (path: string) => `http://localhost:8000${path}`
    await useDashboardStore.getState().fetchData(apiUrl, true)

    const state = useDashboardStore.getState()
    expect(state.dataSources['summary']?.status).toBe('ready')
    expect(state.dataSources['free_tier']?.status).toBe('partial')
    expect(state.dataSources['complete_inventory']?.status).toBe('partial')
  })

  it('resets stale local session cleanly when /api/v1/connect-cloud/state reports connected=false (no 401 storm)', async () => {
    useDashboardStore.setState({
      connectionReady: true,
      connectionState: { connected: true, status: 'success', message: 'Connected' },
      nodes: [{ instance_id: 'i-stale-1', state: 'running' } as any],
      realtimeConnected: true,
    })

    const mockFetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/v1/connect-cloud/state')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ connected: false, status: 'disconnected' }),
        })
      }
      return Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({ detail: 'Unauthorized' }) })
    })
    global.fetch = mockFetch as any

    await useDashboardStore.getState().fetchData((path: string) => `http://localhost:8000${path}`, true)

    const state = useDashboardStore.getState()
    expect(state.connectionState.connected).toBe(false)
    expect(state.realtimeConnected).toBe(false)
    expect(state.nodes).toEqual([])
    expect(state.dataError).toContain('session expired')
    // Only the single state check should have been called — zero 401 data fetches
    expect(mockFetch).toHaveBeenCalledTimes(1)
  })

  it('discards out-of-order stale fetchData responses when a newer request resolves first', async () => {
    useDashboardStore.setState({
      connectionReady: true,
      connectionState: { connected: true, status: 'success', message: 'Connected' },
      nodes: [],
    })

    let resolveFirstNodes!: (val: any) => void
    let callCount = 0

    global.fetch = vi.fn().mockImplementation((url: string) => {
      if (url.includes('/api/v1/connect-cloud/state')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ connected: true, status: 'success' }),
        })
      }
      if (url.includes('/api/nodes')) {
        callCount += 1
        if (callCount === 1) {
          return new Promise((resolve) => {
            resolveFirstNodes = resolve
          })
        }
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve([{ instance_id: 'i-fresh-2', state: 'running' }]),
        })
      }
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve([]) })
    }) as any

    const apiUrl = (path: string) => `http://localhost:8000${path}`
    const first = useDashboardStore.getState().fetchData(apiUrl, true)
    // Yield so the first request passes the /state check and pauses at /api/nodes
    await Promise.resolve()
    await Promise.resolve()
    await Promise.resolve()

    const second = useDashboardStore.getState().fetchData(apiUrl, true)
    await second
    expect(useDashboardStore.getState().nodes).toEqual([{ instance_id: 'i-fresh-2', state: 'running' }])

    // Now resolve the older slower first request — it must NOT overwrite newer data
    resolveFirstNodes({
      ok: true,
      status: 200,
      json: () => Promise.resolve([{ instance_id: 'i-stale-1', state: 'stopped' }]),
    })
    await first

    expect(useDashboardStore.getState().nodes).toEqual([{ instance_id: 'i-fresh-2', state: 'running' }])
    expect(useDashboardStore.getState().syncing).toBe(false)
  })

  it('completeConnection atomically updates state and localStorage', () => {
    const storageMap = new Map<string, string>()
    const prevWindow = (globalThis as any).window
    ;(globalThis as any).window = {
      localStorage: {
        getItem: (k: string) => storageMap.get(k) ?? null,
        setItem: (k: string, v: string) => {
          storageMap.set(k, v)
        },
        removeItem: (k: string) => {
          storageMap.delete(k)
        },
      },
    }

    try {
      useDashboardStore.getState().completeConnection({
        connectionState: {
          connected: true,
          status: 'success',
          message: 'Connected',
          provider: 'AWS',
          account_name: 'AtomicAcct',
          region: 'us-east-1',
          auth_method: 'iam_role',
          role_arn: 'arn:aws:iam::123456789012:role/AtomicRole',
        },
        connectedAccounts: [
          {
            provider: 'AWS',
            account_name: 'AtomicAcct',
            region: 'us-east-1',
            role_arn: 'arn:aws:iam::123456789012:role/AtomicRole',
            active: true,
          },
        ],
      })

      const state = useDashboardStore.getState()
      expect(state.connectionState.connected).toBe(true)
      expect(state.connectionReady).toBe(true)
      expect(state.connectedAccounts).toHaveLength(1)
      expect(state.selectedAccountKey).toContain('AtomicAcct')
      expect(state.lastFetchedAt).toBeNull()
      expect(state.dataError).toBe('')
      expect(storageMap.get('cloudpulse_connection')).toContain('AtomicAcct')
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as any).window
      } else {
        ;(globalThis as any).window = prevWindow
      }
    }
  })

  it('attempts bounded silent IAM role restore when /api/v1/connect-cloud/state reports connected=false', async () => {
    useDashboardStore.getState().completeConnection({
      connectionState: {
        connected: true,
        status: 'success',
        message: 'Connected',
        provider: 'AWS',
        account_name: 'IamRoleAcct',
        region: 'us-east-1',
        auth_method: 'iam_role',
        role_arn: 'arn:aws:iam::123456789012:role/AutoRestoreRole',
      },
      connectedAccounts: [],
    })

    const mockFetch = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.includes('/api/v1/connect-cloud/state')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ connected: false, status: 'disconnected' }),
        })
      }
      if (url.includes('/api/v1/connect-cloud') && init?.method === 'POST') {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () =>
            Promise.resolve({
              connected: true,
              status: 'success',
              account_name: 'IamRoleAcct',
              region: 'us-east-1',
              auth_method: 'iam_role',
              role_arn: 'arn:aws:iam::123456789012:role/AutoRestoreRole',
            }),
        })
      }
      if (url.includes('/api/v1/dashboard/summary')) {
        return Promise.resolve({
          ok: true,
          status: 200,
          json: () => Promise.resolve({ total_nodes: 2, running_nodes: 2, stopped_nodes: 0, monthly_spend: 12 }),
        })
      }
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve([]) })
    })
    global.fetch = mockFetch as any

    await useDashboardStore.getState().fetchData((path: string) => `http://localhost:8000${path}`, true)

    const state = useDashboardStore.getState()
    expect(state.connectionState.connected).toBe(true)
    expect(state.summary?.total_nodes).toBe(2)
    expect(mockFetch).toHaveBeenCalledWith(
      'http://localhost:8000/api/v1/connect-cloud',
      expect.objectContaining({ method: 'POST' })
    )
  })
})

import { create } from 'zustand'
import { apiUrl } from '@/lib/formatters'
import { connectionKey } from '@/lib/constants'
import { getClientSessionId, SESSION_HEADER_NAME } from '@/lib/session'
import type {
  SyncState,
  AccessMode,
  Currency,
  CloudProvider,
  Timeframe,
  ViewType,
  ComputeNode,
  TelemetryPoint,
  SpendPoint,
  CloudAlert,
  OptimizationRecommendation,
  SecurityAudit,
  DashboardSummary,
  ConnectionState,
  ConnectedAccount,
  CloudProfile,
  DataSourceCoverage,
  FreeTierOverviewData,
  CompleteInventoryData,
} from '@/types/dashboard'

export const PROFILE_STORAGE_KEY = 'cloudpulse_remembered_profile'
export const CONNECTION_STORAGE_KEY = 'cloudpulse_connection'
export const AUTOREFRESH_STORAGE_KEY = 'cloudpulse_auto_refresh'
export const THEME_STORAGE_KEY = 'cloudpulse_theme'

export function getStoredTheme(): boolean {
  if (typeof window === 'undefined') return true
  try {
    const raw = window.localStorage.getItem(THEME_STORAGE_KEY)
    if (raw === null) return true // Default to white/light dashboard
    return raw === 'light' || raw === 'true'
  } catch {
    return true
  }
}

export function getStoredConnection(): ConnectionState | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(CONNECTION_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw)
    if (parsed && typeof parsed === 'object') {
      return {
        connected: Boolean(parsed.connected),
        status: parsed.status || (parsed.connected ? 'success' : 'disconnected'),
        message: parsed.message || '',
        provider: parsed.provider,
        account_id: parsed.account_id,
        account_name: parsed.account_name,
        region: parsed.region,
        role_arn: parsed.role_arn,
        external_id: parsed.external_id,
        auth_method: parsed.auth_method,
        sso_start_url: parsed.sso_start_url,
        sso_region: parsed.sso_region,
        free_tier_safe_mode: parsed.free_tier_safe_mode,
        include_all_regions: parsed.include_all_regions,
        enable_cost_explorer: parsed.enable_cost_explorer,
        access_mode: parsed.access_mode || 'live',
        warning: parsed.warning || '',
      }
    }
  } catch {
    // ignore parsing failure
  }
  return null
}

export function getStoredAccounts(): ConnectedAccount[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(CONNECTION_STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed?.connected_accounts) ? parsed.connected_accounts : []
  } catch {
    return []
  }
}

export function getStoredProfile(): CloudProfile | null {
  if (typeof window === 'undefined') return null
  try {
    const raw = window.localStorage.getItem(PROFILE_STORAGE_KEY)
    if (!raw) return null
    return JSON.parse(raw)
  } catch {
    return null
  }
}

export function getStoredAutoRefresh(): boolean {
  if (typeof window === 'undefined') return false
  try {
    const raw = window.localStorage.getItem(AUTOREFRESH_STORAGE_KEY)
    return raw === 'true'
  } catch {
    return false
  }
}

export interface DashboardStoreState {
  // Navigation & UI Layout
  view: ViewType
  setView: (view: ViewType) => void
  collapsed: boolean
  setCollapsed: (collapsed: boolean) => void
  mobileNavOpen: boolean
  setMobileNavOpen: (open: boolean) => void
  light: boolean
  setLight: (light: boolean) => void
  connectOpen: boolean
  setConnectOpen: (open: boolean) => void

  // Auto-Refresh & Background Polling Controls
  autoRefresh: boolean
  setAutoRefresh: (autoRefresh: boolean) => void
  toggleAutoRefresh: () => void
  autoRefreshIntervalSec: number
  setAutoRefreshIntervalSec: (interval: number) => void

  // Filters & Controls
  provider: CloudProvider
  setProvider: (provider: CloudProvider) => void
  currency: Currency
  setCurrency: (currency: Currency) => void
  search: string
  setSearch: (search: string) => void
  status: string
  setStatus: (status: string) => void
  securityTab: string
  setSecurityTab: (tab: string) => void
  timeframe: Timeframe
  setTimeframe: (timeframe: Timeframe) => void

  // Connection & Auth
  connectionState: ConnectionState
  setConnectionState: (state: ConnectionState | ((prev: ConnectionState) => ConnectionState)) => void
  connectedAccounts: ConnectedAccount[]
  setConnectedAccounts: (accounts: ConnectedAccount[]) => void
  rememberedProfile: CloudProfile | null
  setRememberedProfile: (profile: CloudProfile | null) => void
  selectedAccountKey: string
  setSelectedAccountKey: (key: string) => void
  connectionReady: boolean
  setConnectionReady: (ready: boolean) => void
  completeConnection: (payload: {
    connectionState: ConnectionState
    connectedAccounts?: ConnectedAccount[]
    rememberedProfile?: CloudProfile | null
  }) => void
  initCrossTabSync: () => () => void
  disconnectAccount: () => void

  // Cloud Data & Metrics
  summary: DashboardSummary | null
  setSummary: (summary: DashboardSummary | null) => void
  nodes: ComputeNode[]
  setNodes: (nodes: ComputeNode[]) => void
  telemetry: TelemetryPoint[]
  setTelemetry: (telemetry: TelemetryPoint[]) => void
  spend: SpendPoint[]
  setSpend: (spend: SpendPoint[]) => void
  alerts: CloudAlert[]
  setAlerts: (alerts: CloudAlert[]) => void
  optimizations: OptimizationRecommendation[]
  setOptimizations: (optimizations: OptimizationRecommendation[]) => void
  securityAudit: SecurityAudit | null
  setSecurityAudit: (audit: SecurityAudit | null) => void
  applied: string[]
  setApplied: (applied: string[] | ((prev: string[]) => string[])) => void
  freeTierData: FreeTierOverviewData | null
  setFreeTierData: (data: FreeTierOverviewData | null) => void
  completeInventory: CompleteInventoryData | null
  setCompleteInventory: (data: CompleteInventoryData | null) => void

  // Selected Node Details
  selectedNode: ComputeNode | null
  setSelectedNode: (node: ComputeNode | null) => void
  selectedNodeDetail: any
  setSelectedNodeDetail: (detail: any) => void
  selectedNodeTelemetry: any[]
  setSelectedNodeTelemetry: (telemetry: any[]) => void
  selectedNodeLoading: boolean
  setSelectedNodeLoading: (loading: boolean) => void

  // Data Source & Sync State
  dataSources: DataSourceCoverage
  updateDataSource: (key: string, patch: { status: SyncState; error?: string }) => void
  syncing: boolean
  setSyncing: (syncing: boolean) => void
  loading: boolean
  setLoading: (loading: boolean) => void
  dataError: string
  setDataError: (err: string) => void

  // Caching mechanism & real-time TCP event stream status
  lastFetchedAt: number | null
  cacheTtlMs: number
  realtimeConnected: boolean
  setRealtimeConnected: (connected: boolean) => void
  applyInstanceStateUpdate: (instanceId: string, state: string, meta?: { region?: string | null }) => void
  invalidateCache: () => void
  revokeSecurityGroupLocally: (groupId: string) => void

  // Async Data Fetching & Caching Orchestration
  fetchData: (apiUrl: (path: string) => string, force?: boolean) => Promise<void>
}

const DATA_SOURCE_KEYS = [
  'summary',
  'nodes',
  'telemetry',
  'spend',
  'alerts',
  'optimizations',
  'security',
  'applied',
]

let activeFetchGeneration = 0
let inFlightFetchPromise: Promise<void> | null = null
let inFlightFetchGeneration = 0
let silentRestoreAttempted = false
const CROSS_TAB_CHANNEL = 'cloudpulse_state_sync'

type CrossTabMessage =
  | {
      type: 'SESSION_CONNECTED'
      connectionState: ConnectionState
      connectedAccounts: ConnectedAccount[]
      rememberedProfile?: CloudProfile | null
      selectedAccountKey: string
    }
  | { type: 'SESSION_DISCONNECTED' }

function broadcastCrossTab(message: CrossTabMessage) {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') return
  try {
    const channel = new BroadcastChannel(CROSS_TAB_CHANNEL)
    channel.postMessage(message)
    channel.close()
  } catch {}
}

export const useDashboardStore = create<DashboardStoreState>((set, get) => {
  const initialConnection = getStoredConnection()
  const initialAccounts = getStoredAccounts()
  const initialProfile = getStoredProfile()
  const initialAutoRefresh = getStoredAutoRefresh()
  const initialTheme = getStoredTheme()

  return {
    // Navigation & UI Layout
    view: 'inventory',
    setView: (view) => set({ view }),
    collapsed: false,
    setCollapsed: (collapsed) => set({ collapsed }),
    mobileNavOpen: false,
    setMobileNavOpen: (mobileNavOpen) => set({ mobileNavOpen }),
    light: initialTheme,
    setLight: (light) => {
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(THEME_STORAGE_KEY, light ? 'light' : 'dark')
        } catch {}
      }
      set({ light })
    },
    connectOpen: false,
    setConnectOpen: (connectOpen) => set({ connectOpen }),

    // Auto-Refresh & Background Polling Controls
    autoRefresh: initialAutoRefresh,
    setAutoRefresh: (autoRefresh) => {
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(AUTOREFRESH_STORAGE_KEY, String(autoRefresh))
        } catch {}
      }
      set({ autoRefresh })
    },
    toggleAutoRefresh: () => {
      const next = !get().autoRefresh
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(AUTOREFRESH_STORAGE_KEY, String(next))
        } catch {}
      }
      set({ autoRefresh: next })
    },
    autoRefreshIntervalSec: 60,
    setAutoRefreshIntervalSec: (autoRefreshIntervalSec) => set({ autoRefreshIntervalSec }),

    // Filters & Controls
    provider: 'all',
    setProvider: (provider) => {
      set({ provider })
      get().invalidateCache()
    },
    currency: 'USD',
    setCurrency: (currency) => set({ currency }),
    search: '',
    setSearch: (search) => set({ search }),
    status: 'all',
    setStatus: (status) => set({ status }),
    securityTab: 'groups',
    setSecurityTab: (securityTab) => set({ securityTab }),
    timeframe: '24h',
    setTimeframe: (timeframe) => {
      set({ timeframe })
      get().invalidateCache()
    },

    // Connection & Auth
    connectionState: initialConnection || { connected: false, status: 'disconnected', message: '' },
    setConnectionState: (state) =>
      set((prev) => {
        const next = typeof state === 'function' ? state(prev.connectionState) : state
        if (typeof window !== 'undefined' && next) {
          if (next.connected) {
            try {
              const raw = window.localStorage.getItem(CONNECTION_STORAGE_KEY)
              const current = raw ? JSON.parse(raw) : {}
              window.localStorage.setItem(
                CONNECTION_STORAGE_KEY,
                JSON.stringify({
                  ...current,
                  ...next,
                  connected_accounts: prev.connectedAccounts || current.connected_accounts || [],
                })
              )
            } catch {}
          }
        }
        return { connectionState: next }
      }),
    connectedAccounts: initialAccounts || [],
    setConnectedAccounts: (connectedAccounts) =>
      set((prev) => {
        if (typeof window !== 'undefined') {
          try {
            const raw = window.localStorage.getItem(CONNECTION_STORAGE_KEY)
            const current = raw ? JSON.parse(raw) : {}
            window.localStorage.setItem(
              CONNECTION_STORAGE_KEY,
              JSON.stringify({
                ...current,
                connected_accounts: connectedAccounts,
              })
            )
          } catch {}
        }
        return { connectedAccounts }
      }),
    rememberedProfile: initialProfile || null,
    setRememberedProfile: (rememberedProfile) => {
      if (typeof window !== 'undefined' && rememberedProfile) {
        try {
          window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(rememberedProfile))
        } catch {}
      }
      set({ rememberedProfile })
    },
    selectedAccountKey: '',
    setSelectedAccountKey: (selectedAccountKey) => set({ selectedAccountKey }),
    connectionReady: Boolean(initialConnection?.connected),
    setConnectionReady: (connectionReady) => set({ connectionReady }),
    completeConnection: ({ connectionState, connectedAccounts, rememberedProfile }) => {
      silentRestoreAttempted = false
      const accounts = connectedAccounts || get().connectedAccounts || []
      const matched = accounts.find((a) => a.active) || accounts[0]
      const nextKey = matched ? connectionKey(matched) : connectionKey(connectionState)
      const nextProfile = rememberedProfile !== undefined ? rememberedProfile : get().rememberedProfile

      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(
            CONNECTION_STORAGE_KEY,
            JSON.stringify({
              ...connectionState,
              connected: true,
              connected_accounts: accounts,
            })
          )
        } catch {}
        if (nextProfile) {
          try {
            window.localStorage.setItem(PROFILE_STORAGE_KEY, JSON.stringify(nextProfile))
          } catch {}
        }
      }

      set({
        connectionState: { ...connectionState, connected: true },
        connectedAccounts: accounts,
        rememberedProfile: nextProfile,
        selectedAccountKey: nextKey,
        connectionReady: true,
        lastFetchedAt: null,
        dataError: '',
      })

      broadcastCrossTab({
        type: 'SESSION_CONNECTED',
        connectionState: { ...connectionState, connected: true },
        connectedAccounts: accounts,
        rememberedProfile: nextProfile,
        selectedAccountKey: nextKey,
      })
    },
    initCrossTabSync: () => {
      if (typeof window === 'undefined') return () => {}

      const applyDisconnected = (message: string) => {
        activeFetchGeneration += 1
        inFlightFetchPromise = null
        set({
          connectionState: { connected: false, status: 'disconnected', message, access_mode: null, warning: null },
          connectedAccounts: [],
          selectedAccountKey: '',
          connectionReady: false,
          realtimeConnected: false,
          lastFetchedAt: null,
          loading: false,
          syncing: false,
          summary: null,
          nodes: [],
          telemetry: [],
          spend: [],
          alerts: [],
          optimizations: [],
          securityAudit: null,
          applied: [],
          freeTierData: null,
          completeInventory: null,
          dataSources: {},
          dataError: message,
        })
      }

      let channel: BroadcastChannel | null = null
      if (typeof BroadcastChannel !== 'undefined') {
        try {
          channel = new BroadcastChannel(CROSS_TAB_CHANNEL)
          channel.onmessage = (event: MessageEvent<CrossTabMessage>) => {
            const msg = event?.data
            if (!msg || typeof msg !== 'object') return
            if (msg.type === 'SESSION_CONNECTED') {
              silentRestoreAttempted = false
              set({
                connectionState: msg.connectionState,
                connectedAccounts: msg.connectedAccounts || [],
                rememberedProfile: msg.rememberedProfile ?? get().rememberedProfile,
                selectedAccountKey: msg.selectedAccountKey || '',
                connectionReady: true,
                lastFetchedAt: null,
                dataError: '',
              })
            } else if (msg.type === 'SESSION_DISCONNECTED') {
              applyDisconnected('Account disconnected in another tab.')
            }
          }
        } catch {}
      }

      const onStorage = (event: StorageEvent) => {
        if (event.key !== CONNECTION_STORAGE_KEY) return
        if (!event.newValue) {
          applyDisconnected('Account disconnected in another tab.')
          return
        }
        try {
          const parsed = JSON.parse(event.newValue)
          if (parsed && parsed.connected) {
            const accounts = Array.isArray(parsed.connected_accounts) ? parsed.connected_accounts : []
            const matched = accounts.find((a: ConnectedAccount) => a.active) || accounts[0]
            set({
              connectionState: parsed,
              connectedAccounts: accounts,
              selectedAccountKey: matched ? connectionKey(matched) : connectionKey(parsed),
              connectionReady: true,
              lastFetchedAt: null,
              dataError: '',
            })
          }
        } catch {}
      }

      window.addEventListener('storage', onStorage)
      return () => {
        window.removeEventListener('storage', onStorage)
        if (channel) {
          try {
            channel.close()
          } catch {}
        }
      }
    },
    disconnectAccount: () => {
      // Cancel any in-flight fetchData generations so stale responses never repopulate post-disconnect state
      activeFetchGeneration += 1
      inFlightFetchPromise = null
      silentRestoreAttempted = false
      if (typeof window !== 'undefined') {
        try {
          window.localStorage.removeItem(CONNECTION_STORAGE_KEY)
        } catch {}
        try {
          const sid = getClientSessionId()
          fetch(apiUrl('/api/v1/connect-cloud/disconnect'), {
            method: 'POST',
            headers: sid ? { [SESSION_HEADER_NAME]: sid } : undefined,
          }).catch(() => {})
        } catch {}
      }
      broadcastCrossTab({ type: 'SESSION_DISCONNECTED' })
      set({
        connectionState: { connected: false, status: 'disconnected', message: '', access_mode: null, warning: null },
        connectedAccounts: [],
        selectedAccountKey: '',
        connectionReady: false,
        realtimeConnected: false,
        lastFetchedAt: null,
        loading: false,
        syncing: false,
        summary: null,
        nodes: [],
        telemetry: [],
        spend: [],
        alerts: [],
        optimizations: [],
        securityAudit: null,
        applied: [],
        freeTierData: null,
        completeInventory: null,
        dataSources: {},
        dataError: 'Account disconnected.',
      })
    },

    // Cloud Data & Metrics
    summary: null,
    setSummary: (summary) => set({ summary }),
    nodes: [],
    setNodes: (nodes) => set({ nodes }),
    telemetry: [],
    setTelemetry: (telemetry) => set({ telemetry }),
    spend: [],
    setSpend: (spend) => set({ spend }),
    alerts: [],
    setAlerts: (alerts) => set({ alerts }),
    optimizations: [],
    setOptimizations: (optimizations) => set({ optimizations }),
    securityAudit: null,
    setSecurityAudit: (securityAudit) => set({ securityAudit }),
    applied: [],
    setApplied: (applied) =>
      set((prev) => ({
        applied: typeof applied === 'function' ? applied(prev.applied) : applied,
      })),
    freeTierData: null,
    setFreeTierData: (freeTierData) => set({ freeTierData }),
    completeInventory: null,
    setCompleteInventory: (completeInventory) => set({ completeInventory }),

    // Selected Node Details
    selectedNode: null,
    setSelectedNode: (selectedNode) => set({ selectedNode }),
    selectedNodeDetail: null,
    setSelectedNodeDetail: (selectedNodeDetail) => set({ selectedNodeDetail }),
    selectedNodeTelemetry: [],
    setSelectedNodeTelemetry: (selectedNodeTelemetry) => set({ selectedNodeTelemetry }),
    selectedNodeLoading: false,
    setSelectedNodeLoading: (selectedNodeLoading) => set({ selectedNodeLoading }),

    // Data Source & Sync State
    dataSources: {},
    updateDataSource: (key, patch) =>
      set((prev) => ({
        dataSources: {
          ...prev.dataSources,
          [key]: patch,
        },
      })),
    syncing: false,
    setSyncing: (syncing) => set({ syncing }),
    loading: !initialConnection?.connected,
    setLoading: (loading) => set({ loading }),
    dataError: '',
    setDataError: (dataError) => set({ dataError }),

    // Caching & real-time TCP event stream status
    lastFetchedAt: null,
    cacheTtlMs: 20000, // 20s caching to prevent rapid duplicate fetches
    realtimeConnected: false,
    setRealtimeConnected: (realtimeConnected) => set({ realtimeConnected }),
    applyInstanceStateUpdate: (instanceId, nextState) =>
      set((prev) => {
        const cleanState = String(nextState).toLowerCase().trim()
        let changed = false
        const updatedNodes = prev.nodes.map((node) => {
          if (node.instance_id === instanceId) {
            if (node.state !== cleanState) changed = true
            return { ...node, state: cleanState }
          }
          return node
        })

        const runningCount = updatedNodes.filter((n) => String(n.state || '').toLowerCase() === 'running').length
        const updatedSummary = prev.summary
          ? {
              ...prev.summary,
              total_nodes: updatedNodes.length,
              running_nodes: runningCount,
              stopped_nodes: Math.max(0, updatedNodes.length - runningCount),
              last_synced: new Date().toISOString(),
            }
          : prev.summary

        const updatedSelectedNode =
          prev.selectedNode && prev.selectedNode.instance_id === instanceId
            ? { ...prev.selectedNode, state: cleanState }
            : prev.selectedNode

        const updatedSelectedDetail =
          prev.selectedNodeDetail && prev.selectedNodeDetail.instance_id === instanceId
            ? { ...prev.selectedNodeDetail, state: cleanState }
            : prev.selectedNodeDetail

        const updatedComplete = prev.completeInventory
          ? {
              ...prev.completeInventory,
              ec2_instances: Array.isArray(prev.completeInventory.ec2_instances)
                ? prev.completeInventory.ec2_instances.map((inst: any) =>
                    inst?.instance_id === instanceId ? { ...inst, state: cleanState } : inst
                  )
                : prev.completeInventory.ec2_instances,
              universal_inventory: Array.isArray(prev.completeInventory.universal_inventory)
                ? prev.completeInventory.universal_inventory.map((item: any) =>
                    item?.resource_id === instanceId || item?.instance_id === instanceId
                      ? { ...item, state: cleanState }
                      : item
                  )
                : prev.completeInventory.universal_inventory,
            }
          : prev.completeInventory

        if (!changed && !updatedSelectedNode && !updatedComplete) return prev
        return {
          nodes: updatedNodes,
          summary: updatedSummary,
          selectedNode: updatedSelectedNode,
          selectedNodeDetail: updatedSelectedDetail,
          completeInventory: updatedComplete,
        }
      }),
    invalidateCache: () => set({ lastFetchedAt: null }),
    revokeSecurityGroupLocally: (groupId: string) => {
      set((prev) => {
        const currentAudit = prev.securityAudit
        const updatedExposed = (currentAudit?.exposed_security_groups || []).filter(
          (sg: any) => sg.group_id !== groupId
        )
        const updatedAll = (currentAudit?.all_security_groups || []).map((sg: any) =>
          sg.group_id === groupId
            ? { ...sg, is_publicly_exposed: false, exposed_ports: [], inbound_rules_count: 0 }
            : sg
        )
        const updatedAudit = currentAudit
          ? {
              ...currentAudit,
              exposed_security_groups: updatedExposed,
              all_security_groups: updatedAll,
            }
          : currentAudit

        const currentSummary = prev.summary
        const updatedSummary = currentSummary
          ? {
              ...currentSummary,
              critical_security_risks: Math.max(0, updatedExposed.length),
            }
          : currentSummary

        const currentDetail = prev.selectedNodeDetail
        let updatedDetail = currentDetail
        if (currentDetail) {
          const updateSgList = (list: any[]) =>
            list.map((sg) =>
              sg.group_id === groupId
                ? { ...sg, is_publicly_exposed: false, exposed_ports: [] }
                : sg
            )
          updatedDetail = {
            ...currentDetail,
            security_groups_detail: Array.isArray(currentDetail.security_groups_detail)
              ? updateSgList(currentDetail.security_groups_detail)
              : currentDetail.security_groups_detail,
            security_groups: Array.isArray(currentDetail.security_groups)
              ? updateSgList(currentDetail.security_groups)
              : currentDetail.security_groups,
          }
        }

        return {
          securityAudit: updatedAudit,
          summary: updatedSummary,
          selectedNodeDetail: updatedDetail,
          lastFetchedAt: null,
        }
      })
    },

    // Data Fetching & Caching Orchestrator with Stale-While-Revalidate
    fetchData: async (apiUrl, force = false) => {
      const { connectionState, lastFetchedAt, cacheTtlMs, provider, timeframe } = get()

      if (!connectionState?.connected) {
        set({
          summary: null,
          nodes: [],
          telemetry: [],
          spend: [],
          alerts: [],
          optimizations: [],
          securityAudit: null,
          applied: [],
          freeTierData: null,
          completeInventory: null,
          dataSources: {},
          dataError: 'Connect an AWS account to load live data.',
          loading: false,
          syncing: false,
        })
        return
      }

      // Check cache freshness
      const now = Date.now()
      if (!force && lastFetchedAt && now - lastFetchedAt < cacheTtlMs) {
        return
      }

      if (!force && inFlightFetchPromise) {
        return inFlightFetchPromise
      }

      // Monotonic request generation prevents older slow responses from overwriting newer state
      const generation = ++activeFetchGeneration
      const isStale = () => generation !== activeFetchGeneration

      const runFetch = (async () => {
        const clearStaleLocalSession = (message: string) => {
          if (typeof window !== 'undefined') {
            try {
              window.localStorage.removeItem(CONNECTION_STORAGE_KEY)
            } catch {}
          }
          set({
            connectionState: { connected: false, status: 'disconnected', message },
            connectedAccounts: [],
            selectedAccountKey: '',
            connectionReady: false,
            realtimeConnected: false,
            summary: null,
            nodes: [],
            telemetry: [],
            spend: [],
            alerts: [],
            optimizations: [],
            securityAudit: null,
            applied: [],
            freeTierData: null,
            completeInventory: null,
            dataSources: {},
            lastFetchedAt: null,
            dataError: message,
            loading: false,
            syncing: false,
          })
        }

        // Monotonic request generation prevents older slow responses from overwriting newer state
        const trySilentIamRoleRestore = async (): Promise<boolean> => {
          if (silentRestoreAttempted) return false
          const currentConn = get().connectionState
          const profile = get().rememberedProfile
          const authMethod = (currentConn?.auth_method || profile?.auth_method || '').toLowerCase()
          const roleArn = (currentConn?.role_arn || profile?.role_arn || '').trim()
          if (authMethod !== 'iam_role' || !roleArn) return false

          silentRestoreAttempted = true
          try {
            const sid = typeof window !== 'undefined' ? getClientSessionId() : ''
            const restoreRes = await fetch(apiUrl('/api/v1/connect-cloud'), {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                ...(sid ? { [SESSION_HEADER_NAME]: sid } : {}),
              },
              body: JSON.stringify({
                provider: currentConn?.provider || profile?.provider || 'AWS',
                account_name: currentConn?.account_name || profile?.account_name || 'AWS Account',
                region: currentConn?.region || profile?.region || 'us-east-1',
                auth_method: 'iam_role',
                role_arn: roleArn,
                external_id: profile?.external_id || undefined,
                free_tier_safe_mode: currentConn?.free_tier_safe_mode ?? profile?.free_tier_safe_mode ?? true,
                include_all_regions: currentConn?.include_all_regions ?? profile?.include_all_regions ?? true,
                enable_cost_explorer: currentConn?.enable_cost_explorer ?? profile?.enable_cost_explorer ?? false,
              }),
            })
            if (isStale() || !restoreRes.ok) return false
            const restored = await restoreRes.json().catch(() => null)
            if (isStale() || !restored || !restored.connected) return false
            get().completeConnection({
              connectionState: { ...currentConn, ...restored, connected: true },
              connectedAccounts: Array.isArray(restored.connected_accounts)
                ? restored.connected_accounts
                : get().connectedAccounts,
            })
            return true
          } catch {
            return false
          }
        }

        // Check backend session state FIRST so a Render restart never triggers 10x 401 console errors
        try {
          const sid = typeof window !== 'undefined' ? getClientSessionId() : ''
          const stateRes = await fetch(apiUrl('/api/v1/connect-cloud/state'), {
            headers: sid ? { [SESSION_HEADER_NAME]: sid } : undefined,
          })
          if (isStale()) return
          if (stateRes.ok) {
            const stateBody = await stateRes.json().catch(() => null)
            if (isStale()) return
            if (stateBody && typeof stateBody === 'object' && !Array.isArray(stateBody) && stateBody.connected === false) {
              const recovered = await trySilentIamRoleRestore()
              if (isStale()) return
              if (!recovered) {
                clearStaleLocalSession(
                  'Your cloud session expired (for example after a server restart). Reconnect your AWS account to resume live monitoring.'
                )
                return
              }
            }
          }
        } catch {
          if (isStale()) return
          // Ignore pre-check transport failures and fall through to normal error/stale handling
        }

      // Preserve existing ready statuses during background sync so UI doesn't flicker
      const currentSources = get().dataSources
      const initialSources: DataSourceCoverage = { ...currentSources }
      DATA_SOURCE_KEYS.forEach((key) => {
        if (!currentSources[key] || currentSources[key]?.status !== 'ready') {
          initialSources[key] = { status: 'loading' }
        }
      })

      set({ syncing: true, dataError: '', dataSources: initialSources })

      let sessionExpired = false
      const fetchLive = async (url: string, timeoutMs = 25000) => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
          const sid = typeof window !== 'undefined' ? getClientSessionId() : ''
          const res = await fetch(apiUrl(url), {
            signal: controller.signal,
            headers: sid ? { [SESSION_HEADER_NAME]: sid } : undefined,
          })
          const responseBody = await res.json().catch(() => ({}))
          if (res.status === 401) {
            sessionExpired = true
          }
          if (!res.ok) {
            throw new Error(responseBody?.detail || `Live data request failed (${res.status})`)
          }
          return responseBody
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            throw new Error(`Timed out after ${Math.round(timeoutMs / 1000)}s`)
          }
          throw err
        } finally {
          clearTimeout(timer)
        }
      }

      const requests = {
        summary: fetchLive('/api/v1/dashboard/summary'),
        nodes: fetchLive(`/api/nodes?provider=${provider}`),
        telemetry: fetchLive(`/api/telemetry?timeframe=${timeframe}`),
        spend: fetchLive(`/api/spend?provider=${provider}`),
        alerts: fetchLive('/api/alerts'),
        optimizations: fetchLive('/api/v1/optimizations'),
        security: fetchLive('/api/v1/security/audit'),
        applied: fetchLive('/api/optimizations/applied'),
        free_tier: fetchLive('/api/v1/cloud/free-tier'),
        complete_inventory: fetchLive('/api/v1/cloud/inventory/complete'),
      }

      try {
        const results = await Promise.allSettled(
          Object.entries(requests).map(async ([key, promise]) => [key, await promise] as const)
        )
        if (isStale()) return

        const resolved = Object.fromEntries(
          results.flatMap((result) => {
            if (result.status === 'fulfilled') return [result.value]
            return []
          })
        ) as Record<string, any>

        // If requests returned 401, verify backend session state before wiping local session
        if (sessionExpired && Object.keys(resolved).length === 0) {
          let backendConfirmedDisconnected = true
          try {
            const sid = typeof window !== 'undefined' ? getClientSessionId() : ''
            const verifyRes = await fetch(apiUrl('/api/v1/connect-cloud/state'), {
              headers: sid ? { [SESSION_HEADER_NAME]: sid } : undefined,
            })
            if (isStale()) return
            if (verifyRes.ok) {
              const verifyBody = await verifyRes.json().catch(() => null)
              if (verifyBody && verifyBody.connected === true) {
                backendConfirmedDisconnected = false
              }
            }
          } catch {
            backendConfirmedDisconnected = false
          }

          if (backendConfirmedDisconnected) {
            const recovered = await trySilentIamRoleRestore()
            if (isStale()) return
            if (!recovered) {
              clearStaleLocalSession(
                'Your cloud session expired (for example after a server restart). Reconnect your AWS account to resume live monitoring.'
              )
              return
            }
          } else {
            set({ dataError: 'Temporary authorization hiccup while syncing. Retrying shortly.' })
            return
          }
        }

        const failed = results
          .map((result, index) => ({ result, key: Object.keys(requests)[index] }))
          .filter((item): item is { key: string; result: PromiseRejectedResult } => item.result.status === 'rejected')
          .map((item) => ({
            key: item.key,
            error: item.result.reason instanceof Error ? item.result.reason.message : String(item.result.reason),
          }))

        const updatedSources: DataSourceCoverage = {}

        // Summary handling with graceful fallback & stale preservation
        if (resolved.summary) {
          set({ summary: resolved.summary })
          updatedSources['summary'] = { status: 'ready' }
        } else if (get().summary && !get().summary?.partial) {
          updatedSources['summary'] = { status: 'ready' }
        } else {
          const currentNodes = resolved.nodes || get().nodes || []
          const nodeCount = Array.isArray(currentNodes) ? currentNodes.length : 0
          const runningCount = Array.isArray(currentNodes)
            ? currentNodes.filter((node: any) => node?.state === 'running').length
            : 0
          const currentSpend = resolved.spend || get().spend || []
          const currentSecurity = resolved.security || get().securityAudit
          set({
            summary: {
              monthly_spend: Array.isArray(currentSpend)
                ? currentSpend.reduce((sum: number, row: any) => sum + Number(row?.aws ?? 0), 0)
                : (get().summary?.monthly_spend || 0),
              total_nodes: nodeCount || (get().summary?.total_nodes || 0),
              running_nodes: runningCount || (get().summary?.running_nodes || 0),
              stopped_nodes: Math.max(nodeCount - runningCount, 0),
              wasted_monthly_spend: get().summary?.wasted_monthly_spend || 0,
              critical_security_risks: Array.isArray(currentSecurity?.exposed_security_groups)
                ? currentSecurity.exposed_security_groups.length
                : (get().summary?.critical_security_risks || 0),
              last_synced: new Date().toISOString(),
              partial: true,
            },
          })
          updatedSources['summary'] = { status: 'partial', error: 'Summary rebuilt from partial results.' }
        }

        // Nodes: Stale-while-revalidate preservation
        if (Array.isArray(resolved.nodes)) {
          set({ nodes: resolved.nodes })
          updatedSources['nodes'] = { status: 'ready' }
        } else if (get().nodes && get().nodes.length > 0) {
          updatedSources['nodes'] = { status: 'ready' }
        } else {
          set({ nodes: [] })
          updatedSources['nodes'] = { status: 'error' }
        }

        // Telemetry
        if (Array.isArray(resolved.telemetry)) {
          set({ telemetry: resolved.telemetry })
          updatedSources['telemetry'] = { status: 'ready' }
        } else if (get().telemetry && get().telemetry.length > 0) {
          updatedSources['telemetry'] = { status: 'ready' }
        } else {
          set({ telemetry: [] })
          updatedSources['telemetry'] = { status: 'error' }
        }

        // Spend
        if (Array.isArray(resolved.spend)) {
          set({ spend: resolved.spend })
          updatedSources['spend'] = { status: 'ready' }
        } else if (get().spend && get().spend.length > 0) {
          updatedSources['spend'] = { status: 'ready' }
        } else {
          set({ spend: [] })
          updatedSources['spend'] = { status: 'error' }
        }

        // Alerts
        if (Array.isArray(resolved.alerts)) {
          set({ alerts: resolved.alerts })
          updatedSources['alerts'] = { status: 'ready' }
        } else if (get().alerts && get().alerts.length > 0) {
          updatedSources['alerts'] = { status: 'ready' }
        } else {
          set({ alerts: [] })
          updatedSources['alerts'] = { status: 'error' }
        }

        // Optimizations
        if (Array.isArray(resolved.optimizations?.recommendations)) {
          set({ optimizations: resolved.optimizations.recommendations })
          updatedSources['optimizations'] = { status: 'ready' }
        } else if (get().optimizations && get().optimizations.length > 0) {
          updatedSources['optimizations'] = { status: 'ready' }
        } else {
          set({ optimizations: [] })
          updatedSources['optimizations'] = { status: 'error' }
        }

        // Security Audit
        if (resolved.security) {
          set({ securityAudit: resolved.security })
          updatedSources['security'] = { status: 'ready' }
        } else if (get().securityAudit) {
          updatedSources['security'] = { status: 'ready' }
        } else {
          set({ securityAudit: null })
          updatedSources['security'] = { status: 'error' }
        }

        // Applied Fixes
        if (Array.isArray(resolved.applied?.applied)) {
          set({ applied: resolved.applied.applied })
          updatedSources['applied'] = { status: 'ready' }
        } else if (get().applied && get().applied.length > 0) {
          updatedSources['applied'] = { status: 'ready' }
        } else {
          set({ applied: [] })
          updatedSources['applied'] = { status: 'error' }
        }

        // AWS Free Tier & Budgets (graceful optional support)
        if (resolved.free_tier && typeof resolved.free_tier === 'object') {
          set({
            freeTierData: {
              free_tier_usage: Array.isArray(resolved.free_tier.free_tier_usage)
                ? resolved.free_tier.free_tier_usage
                : [],
              account_plan: resolved.free_tier.account_plan || null,
              budgets: Array.isArray(resolved.free_tier.budgets)
                ? resolved.free_tier.budgets
                : [],
              free_tier_safe_mode: resolved.free_tier.free_tier_safe_mode,
              cost_explorer_enabled: resolved.free_tier.cost_explorer_enabled,
              service_errors: resolved.free_tier.service_errors,
              metadata: resolved.free_tier.metadata,
            },
          })
          updatedSources['free_tier'] = { status: 'ready' }
        } else if (get().freeTierData) {
          updatedSources['free_tier'] = { status: 'ready' }
        } else {
          set({ freeTierData: null })
          updatedSources['free_tier'] = { status: 'partial' }
        }

        // Complete Multi-Region Cloud Inventory (graceful optional support)
        if (resolved.complete_inventory && typeof resolved.complete_inventory === 'object') {
          set({
            completeInventory: {
              scanned_regions: Array.isArray(resolved.complete_inventory.scanned_regions)
                ? resolved.complete_inventory.scanned_regions
                : [],
              universal_inventory: Array.isArray(resolved.complete_inventory.universal_inventory)
                ? resolved.complete_inventory.universal_inventory
                : [],
              lambda_functions: Array.isArray(resolved.complete_inventory.lambda_functions)
                ? resolved.complete_inventory.lambda_functions
                : [],
              dynamodb_tables: Array.isArray(resolved.complete_inventory.dynamodb_tables)
                ? resolved.complete_inventory.dynamodb_tables
                : [],
              ecs_clusters: Array.isArray(resolved.complete_inventory.ecs_clusters)
                ? resolved.complete_inventory.ecs_clusters
                : [],
              cloudfront_distributions: Array.isArray(resolved.complete_inventory.cloudfront_distributions)
                ? resolved.complete_inventory.cloudfront_distributions
                : [],
              route53_zones: Array.isArray(resolved.complete_inventory.route53_zones)
                ? resolved.complete_inventory.route53_zones
                : [],
              s3_buckets: Array.isArray(resolved.complete_inventory.s3_buckets)
                ? resolved.complete_inventory.s3_buckets
                : [],
              ec2_instances: Array.isArray(resolved.complete_inventory.ec2_instances)
                ? resolved.complete_inventory.ec2_instances
                : [],
              ebs_volumes: Array.isArray(resolved.complete_inventory.ebs_volumes)
                ? resolved.complete_inventory.ebs_volumes
                : [],
              rds_instances: Array.isArray(resolved.complete_inventory.rds_instances)
                ? resolved.complete_inventory.rds_instances
                : [],
              load_balancers: Array.isArray(resolved.complete_inventory.load_balancers)
                ? resolved.complete_inventory.load_balancers
                : [],
              nat_gateways: Array.isArray(resolved.complete_inventory.nat_gateways)
                ? resolved.complete_inventory.nat_gateways
                : [],
              summary: resolved.complete_inventory.summary || {},
              service_errors: resolved.complete_inventory.service_errors,
            },
          })
          updatedSources['complete_inventory'] = { status: 'ready' }
        } else if (get().completeInventory) {
          updatedSources['complete_inventory'] = { status: 'ready' }
        } else {
          set({ completeInventory: null })
          updatedSources['complete_inventory'] = { status: 'partial' }
        }

        // Record any errors without overwriting valid or gracefully degraded data
        failed.forEach((item) => {
          if (updatedSources[item.key]?.status === 'partial') {
            updatedSources[item.key].error = item.error
            return
          }
          if (updatedSources[item.key]?.status !== 'ready') {
            updatedSources[item.key] = { status: 'error', error: item.error }
          }
        })

        set((prev) => ({
          dataSources: { ...prev.dataSources, ...updatedSources },
          lastFetchedAt: Date.now(),
        }))
      } finally {
        if (inFlightFetchGeneration === generation) {
          inFlightFetchPromise = null
        }
        if (!isStale()) {
          set({ syncing: false, loading: false })
        }
      }
      })()

      inFlightFetchGeneration = generation
      inFlightFetchPromise = runFetch
      return runFetch
    },
  }
})

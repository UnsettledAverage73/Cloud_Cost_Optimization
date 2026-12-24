import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createApiClient, isAbortError } from '@/lib/api-client'
import type {
  CommitmentPortfolio,
  CurSyncResult,
  EnrollAccountPayload,
  FinOpsPolicy,
  FleetAccount,
  FleetAccountsResponse,
  FleetDiscoverResponse,
  FleetScanFeedback,
  FleetSummary,
  PoliciesResponse,
  PolicyEvaluationResult,
  PolicyRemediationResult,
  WorkloadTree,
} from './types'

export function useFleetData(apiUrl: (path: string) => string) {
  const client = useMemo(() => createApiClient(apiUrl), [apiUrl])
  const fleetAbortRef = useRef<AbortController | null>(null)
  const portfolioAbortRef = useRef<AbortController | null>(null)

  const [loading, setLoading] = useState(true)
  const [summary, setSummary] = useState<FleetSummary | null>(null)
  const [accounts, setAccounts] = useState<FleetAccount[]>([])
  const [workloadTree, setWorkloadTree] = useState<WorkloadTree | null>(null)
  const [policies, setPolicies] = useState<FinOpsPolicy[]>([])

  const [discovering, setDiscovering] = useState(false)
  const [discoverResult, setDiscoverResult] = useState<string | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanFeedback, setScanFeedback] = useState<FleetScanFeedback | null>(null)
  const [scanningAccId, setScanningAccId] = useState<string | null>(null)

  const [curSyncing, setCurSyncing] = useState(false)
  const [curSyncResult, setCurSyncResult] = useState<CurSyncResult | null>(null)

  const [policyEval, setPolicyEval] = useState<PolicyEvaluationResult | null>(null)
  const [evaluatingPolicies, setEvaluatingPolicies] = useState(false)
  const [remediatingPolicyId, setRemediatingPolicyId] = useState<string | null>(null)
  const [remediationData, setRemediationData] = useState<PolicyRemediationResult | null>(null)

  const [portfolio, setPortfolio] = useState<CommitmentPortfolio | null>(null)
  const [loadingPortfolio, setLoadingPortfolio] = useState(false)
  const [enrolling, setEnrolling] = useState(false)

  const fetchFleet = useCallback(async () => {
    fleetAbortRef.current?.abort()
    const controller = new AbortController()
    fleetAbortRef.current = controller

    setLoading(true)
    try {
      const [sumRes, accRes, treeRes, polRes] = await Promise.allSettled([
        client.get<FleetSummary>('/api/v2/fleet/summary', { signal: controller.signal }),
        client.get<FleetAccountsResponse>('/api/v2/fleet/accounts', { signal: controller.signal }),
        client.get<WorkloadTree>('/api/v2/workloads/tree', { signal: controller.signal }),
        client.get<PoliciesResponse>('/api/v2/policies', { signal: controller.signal }),
      ])
      if (controller.signal.aborted) return

      if (sumRes.status === 'fulfilled') setSummary(sumRes.value)
      if (accRes.status === 'fulfilled') {
        setAccounts(Array.isArray(accRes.value?.accounts) ? accRes.value.accounts : [])
      }
      if (treeRes.status === 'fulfilled') setWorkloadTree(treeRes.value)
      if (polRes.status === 'fulfilled') {
        setPolicies(Array.isArray(polRes.value?.policies) ? polRes.value.policies : [])
      }
    } catch (err) {
      if (!isAbortError(err)) {
        console.error('Failed to load fleet data:', err)
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [client])

  useEffect(() => {
    void fetchFleet()
    return () => {
      fleetAbortRef.current?.abort()
      portfolioAbortRef.current?.abort()
    }
  }, [fetchFleet])

  const fetchPortfolio = useCallback(
    async (target: number) => {
      portfolioAbortRef.current?.abort()
      const controller = new AbortController()
      portfolioAbortRef.current = controller

      setLoadingPortfolio(true)
      try {
        const data = await client.get<CommitmentPortfolio>(
          `/api/v2/commitments/portfolio?coverage_target=${target}`,
          { signal: controller.signal }
        )
        if (!controller.signal.aborted) {
          setPortfolio(data)
        }
      } catch (err) {
        if (!isAbortError(err)) {
          console.error('Failed to fetch commitment portfolio:', err)
        }
      } finally {
        if (!controller.signal.aborted) setLoadingPortfolio(false)
      }
    },
    [client]
  )

  const discoverAccounts = useCallback(async () => {
    setDiscovering(true)
    setDiscoverResult(null)
    try {
      const data = await client.post<FleetDiscoverResponse>('/api/v2/fleet/discover', {
        role_name: 'CloudPulseReadOnlyRole',
      })
      setDiscoverResult(
        `✅ Successfully auto-discovered ${data.discovered_count ?? 0} member accounts via AWS Organizations API!`
      )
      await fetchFleet()
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Could not reach AWS Organizations'
      setDiscoverResult(`❌ Discovery error: ${message}`)
    } finally {
      setDiscovering(false)
    }
  }, [client, fetchFleet])

  const scanFleet = useCallback(
    async (specificIds?: string[]) => {
      if (specificIds?.length === 1) {
        setScanningAccId(specificIds[0])
      } else {
        setScanning(true)
      }
      setScanFeedback(null)
      try {
        const data = await client.post<FleetScanFeedback>('/api/v2/fleet/scan', {
          account_ids: specificIds,
        })
        setScanFeedback(data)
        await fetchFleet()
      } catch (err) {
        console.error('Parallel fleet scan failed:', err)
      } finally {
        setScanning(false)
        setScanningAccId(null)
      }
    },
    [client, fetchFleet]
  )

  const syncCur = useCallback(async () => {
    setCurSyncing(true)
    setCurSyncResult(null)
    try {
      const data = await client.post<CurSyncResult>('/api/v2/cur/sync', {})
      setCurSyncResult(data)
      await fetchFleet()
    } catch (err) {
      console.error('CUR sync error:', err)
    } finally {
      setCurSyncing(false)
    }
  }, [client, fetchFleet])

  const evaluatePolicies = useCallback(
    async (simulateHyperscale: boolean) => {
      setEvaluatingPolicies(true)
      try {
        const data = await client.post<PolicyEvaluationResult>(
          `/api/v2/policies/evaluate?simulate=${simulateHyperscale}`
        )
        setPolicyEval(data)
      } catch (err) {
        console.error('Policy evaluation failed:', err)
      } finally {
        setEvaluatingPolicies(false)
      }
    },
    [client]
  )

  const remediatePolicy = useCallback(
    async (policyId: string, resourceId?: string): Promise<boolean> => {
      setRemediatingPolicyId(policyId)
      try {
        const data = await client.post<PolicyRemediationResult>(`/api/v2/policies/${policyId}/remediate`, {
          resource_id: resourceId,
        })
        setRemediationData(data)
        return true
      } catch (err) {
        console.error('Failed to remediate policy:', err)
        return false
      } finally {
        setRemediatingPolicyId(null)
      }
    },
    [client]
  )

  const togglePolicy = useCallback(
    async (policyId: string, currentEnabled: boolean) => {
      try {
        await client.post(`/api/v2/policies/${policyId}/toggle`, { is_enabled: !currentEnabled })
        setPolicies((prev) =>
          prev.map((p) => (p.id === policyId ? { ...p, is_enabled: !currentEnabled } : p))
        )
      } catch (err) {
        console.error('Failed to toggle policy:', err)
      }
    },
    [client]
  )

  const enrollAccount = useCallback(
    async (payload: EnrollAccountPayload): Promise<{ ok: boolean; error?: string }> => {
      setEnrolling(true)
      try {
        await client.post('/api/v2/fleet/accounts', payload)
        await fetchFleet()
        return { ok: true }
      } catch (err) {
        return {
          ok: false,
          error: err instanceof Error ? err.message : 'Enrollment rejected by API',
        }
      } finally {
        setEnrolling(false)
      }
    },
    [client, fetchFleet]
  )

  return {
    loading,
    summary,
    accounts,
    workloadTree,
    policies,
    discovering,
    discoverResult,
    scanning,
    scanFeedback,
    setScanFeedback,
    scanningAccId,
    curSyncing,
    curSyncResult,
    setCurSyncResult,
    policyEval,
    evaluatingPolicies,
    remediatingPolicyId,
    remediationData,
    portfolio,
    loadingPortfolio,
    enrolling,
    fetchFleet,
    fetchPortfolio,
    discoverAccounts,
    scanFleet,
    syncCur,
    evaluatePolicies,
    remediatePolicy,
    togglePolicy,
    enrollAccount,
  }
}

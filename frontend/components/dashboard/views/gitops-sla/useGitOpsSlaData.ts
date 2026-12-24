import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiError, createApiClient, isAbortError } from '@/lib/api-client'
import type { OptimizationRecommendation } from '@/types/dashboard'
import type {
  BatchPrResult,
  EvalFeedback,
  GitOpsAuditEntry,
  GitOpsAuditLogResponse,
  PostmortemResponse,
  RollbackPrPackage,
  SlaEvaluateResponse,
  SlaRollbackResponse,
  SlaWatch,
  SlaWatchesResponse,
  SreCanaryAnalysis,
  SreErrorBudget,
  SreGoldenSignals,
  SrePostmortem,
} from './types'

interface UseGitOpsSlaDataOptions {
  apiUrl: (path: string) => string
  items: OptimizationRecommendation[]
}

export function useGitOpsSlaData({ apiUrl, items }: UseGitOpsSlaDataOptions) {
  const client = useMemo(() => createApiClient(apiUrl), [apiUrl])
  const slaAbortRef = useRef<AbortController | null>(null)
  const sreAbortRef = useRef<AbortController | null>(null)

  const [watches, setWatches] = useState<SlaWatch[]>([])
  const [auditLog, setAuditLog] = useState<GitOpsAuditEntry[]>([])
  const [loading, setLoading] = useState(true)

  const [sreSignals, setSreSignals] = useState<SreGoldenSignals | null>(null)
  const [sreBudget, setSreBudget] = useState<SreErrorBudget | null>(null)
  const [sreCanary, setSreCanary] = useState<SreCanaryAnalysis | null>(null)
  const [sreLoading, setSreLoading] = useState(false)

  const [postmortemLoading, setPostmortemLoading] = useState(false)
  const [postmortemData, setPostmortemData] = useState<SrePostmortem | null>(null)

  const [enrolling, setEnrolling] = useState(false)
  const [evaluatingId, setEvaluatingId] = useState<string | null>(null)
  const [evalFeedback, setEvalFeedback] = useState<EvalFeedback | null>(null)

  const [rollingBack, setRollingBack] = useState(false)
  const [rollbackPackage, setRollbackPackage] = useState<RollbackPrPackage | null>(null)

  const [batchGenerating, setBatchGenerating] = useState(false)
  const [batchResult, setBatchResult] = useState<BatchPrResult | null>(null)

  const fetchSlaData = useCallback(async () => {
    slaAbortRef.current?.abort()
    const controller = new AbortController()
    slaAbortRef.current = controller

    setLoading(true)
    try {
      const [watchesRes, auditRes] = await Promise.allSettled([
        client.get<SlaWatchesResponse>('/api/v2/sla/watches', { signal: controller.signal }),
        client.get<GitOpsAuditLogResponse>('/api/v2/gitops/audit-log', { signal: controller.signal }),
      ])
      if (controller.signal.aborted) return

      if (watchesRes.status === 'fulfilled') {
        setWatches(Array.isArray(watchesRes.value?.watches) ? watchesRes.value.watches : [])
      }
      if (auditRes.status === 'fulfilled') {
        setAuditLog(Array.isArray(auditRes.value?.audit_trail) ? auditRes.value.audit_trail : [])
      }
    } catch (err) {
      if (!isAbortError(err)) {
        console.error('Failed to load SLA watchdog data:', err)
      }
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false)
      }
    }
  }, [client])

  const fetchSreData = useCallback(async () => {
    sreAbortRef.current?.abort()
    const controller = new AbortController()
    sreAbortRef.current = controller

    setSreLoading(true)
    try {
      const [sigRes, budRes, canRes] = await Promise.allSettled([
        client.get<SreGoldenSignals>('/api/v2/sre/golden-signals', { signal: controller.signal }),
        client.get<SreErrorBudget>('/api/v2/sre/error-budget', { signal: controller.signal }),
        client.get<SreCanaryAnalysis>('/api/v2/sre/canary-analysis', { signal: controller.signal }),
      ])
      if (controller.signal.aborted) return

      if (sigRes.status === 'fulfilled') setSreSignals(sigRes.value)
      if (budRes.status === 'fulfilled') setSreBudget(budRes.value)
      if (canRes.status === 'fulfilled') setSreCanary(canRes.value)
    } catch (err) {
      if (!isAbortError(err)) {
        console.error('Failed to load SRE telemetry:', err)
      }
    } finally {
      if (!controller.signal.aborted) {
        setSreLoading(false)
      }
    }
  }, [client])

  useEffect(() => {
    fetchSlaData()
    fetchSreData()
    return () => {
      slaAbortRef.current?.abort()
      sreAbortRef.current?.abort()
    }
  }, [fetchSlaData, fetchSreData])

  const enrollWatch = useCallback(
    async (resourceId: string, action: string): Promise<boolean> => {
      const trimmed = resourceId.trim()
      if (!trimmed) return false
      setEnrolling(true)
      try {
        const isStorage = trimmed.startsWith('vol-') || action.includes('gp3')
        await client.post('/api/v2/sla/watch', {
          resource_id: trimmed,
          remediation_action: action,
          file_path: isStorage ? 'terraform/storage.tf' : 'terraform/compute.tf',
          previous_config: isStorage
            ? { volume_type: 'gp2', monthly_cost: 8.0 }
            : { instance_type: 't3.large', monthly_cost: 60.8 },
          applied_config: isStorage
            ? { volume_type: 'gp3', monthly_cost: 6.4 }
            : { instance_type: 't4g.large', monthly_cost: 48.64 },
          baseline_metrics: isStorage
            ? { p95_latency_ms: 6.5, error_rate_pct: 0.0, cpu_utilization_avg: 0.0 }
            : { p95_latency_ms: 38.0, error_rate_pct: 0.0, cpu_utilization_avg: 4.5 },
          duration_minutes: 60,
          max_latency_increase_pct: 15.0,
        })
        setEvalFeedback({
          id: 'enroll-success',
          type: 'success',
          message: `Successfully registered 60-Minute SLA Watchdog for ${trimmed}. Active CloudWatch monitoring initiated.`,
        })
        await fetchSlaData()
        return true
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to enroll resource in SLA Watchdog'
        setEvalFeedback({ id: 'enroll-error', type: 'error', message })
        return false
      } finally {
        setEnrolling(false)
      }
    },
    [client, fetchSlaData]
  )

  const evaluateWatch = useCallback(
    async (watchId: string) => {
      setEvaluatingId(watchId)
      setEvalFeedback(null)
      try {
        const data = await client.post<SlaEvaluateResponse>(`/api/v2/sla/watches/${watchId}/evaluate`)
        const status = data?.status || data?.evaluation?.status
        if (status === 'ROLLED_BACK') {
          setEvalFeedback({
            id: watchId,
            type: 'error',
            message: '🚨 SLA Breach Detected! Latency degraded > 15%. Autonomous safe git revert rollback PR triggered.',
          })
        } else if (status === 'DEGRADED') {
          setEvalFeedback({
            id: watchId,
            type: 'warning',
            message: '⚠️ Moderate latency degradation detected above baseline, continuing active 60-min watchdog.',
          })
        } else {
          setEvalFeedback({
            id: watchId,
            type: 'success',
            message: '✅ CloudWatch SLA Healthy: P95 latency and error rates remain well within the 15% safety threshold.',
          })
        }
        await fetchSlaData()
      } catch (err) {
        const message =
          err instanceof ApiError
            ? err.message
            : err instanceof Error
            ? err.message
            : 'Evaluation error'
        setEvalFeedback({ id: watchId, type: 'error', message })
      } finally {
        setEvaluatingId(null)
      }
    },
    [client, fetchSlaData]
  )

  const triggerRollback = useCallback(
    async (watch: SlaWatch) => {
      setRollingBack(true)
      try {
        const data = await client.post<SlaRollbackResponse>(
          `/api/v2/sla/watches/${watch.watch_id}/rollback`,
          { reasons: ['Manual operator rollback triggered from CloudPulse Dashboard'] }
        )
        if (data?.rollback_pr) {
          setRollbackPackage(data.rollback_pr)
          await fetchSlaData()
        }
      } catch (err) {
        console.error('Failed to trigger rollback:', err)
      } finally {
        setRollingBack(false)
      }
    },
    [client, fetchSlaData]
  )

  const generateBatchPr = useCallback(async () => {
    setBatchGenerating(true)
    setBatchResult(null)
    try {
      const data = await client.post<BatchPrResult>('/api/v2/gitops/batch-pr', {
        findings: items.map((i) => ({
          resource_id: i.resource_id || i.id,
          action: i.type?.toLowerCase().includes('storage') ? 'gp3_upgrade' : 'downsize',
          monthly_savings: Number(i.savings ?? 0),
          resource_type: i.type?.toLowerCase().includes('storage') ? 'ebs' : 'ec2',
        })),
        environment: 'production',
        repo_name: 'infrastructure/aws-workloads',
      })
      setBatchResult(data)
      await fetchSlaData()
    } catch (err) {
      console.error('Batch generation failed:', err)
    } finally {
      setBatchGenerating(false)
    }
  }, [client, fetchSlaData, items])

  const generatePostmortem = useCallback(
    async (params: { incidentId: string; title: string; severity: string }) => {
      setPostmortemLoading(true)
      try {
        const data = await client.post<PostmortemResponse>('/api/v2/sre/postmortem/generate', {
          incident_id: params.incidentId.trim() || undefined,
          title: params.title.trim() || 'P95 Tail Latency Regression on Downsized EC2 Cluster',
          severity: params.severity,
          duration_minutes: 24,
          lead_sre: 'CloudPulse Autopilot SRE',
        })
        if (data?.postmortem) {
          setPostmortemData(data.postmortem)
        }
      } catch (err) {
        console.error('Failed to generate postmortem:', err)
      } finally {
        setPostmortemLoading(false)
      }
    },
    [client]
  )

  return {
    watches,
    auditLog,
    loading,
    sreSignals,
    sreBudget,
    sreCanary,
    sreLoading,
    postmortemLoading,
    postmortemData,
    enrolling,
    evaluatingId,
    evalFeedback,
    rollingBack,
    rollbackPackage,
    setRollbackPackage,
    batchGenerating,
    batchResult,
    fetchSlaData,
    fetchSreData,
    enrollWatch,
    evaluateWatch,
    triggerRollback,
    generateBatchPr,
    generatePostmortem,
  }
}

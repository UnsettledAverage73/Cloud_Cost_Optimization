import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createApiClient, isAbortError } from '@/lib/api-client'
import { useOptimisticToast } from '@/components/ui/optimistic-toast'
import { useDashboardStore } from '@/stores/useDashboardStore'
import type {
  CreateSchedulePayload,
  EnvironmentPolicy,
  InstanceSchedule,
  JobsResponse,
  ManualTriggerResponse,
  OverrideResponse,
  PoliciesResponse,
  PolicyWaveExecution,
  PredictiveRecommendation,
  PredictiveResponse,
  RdsAlertsResponse,
  RdsRestartAlert,
  SchedulerFeedback,
  SchedulerJob,
  SchedulesResponse,
  StrategyArtifact,
  TurnOnStrategiesResponse,
  TurnOnStrategy,
  WakeupLease,
  WakeupsResponse,
  WavesResponse,
} from './types'

export function useSchedulerData(apiUrl: (path: string) => string) {
  const { toast } = useOptimisticToast()
  const client = useMemo(() => createApiClient(apiUrl), [apiUrl])
  const fetchAbortRef = useRef<AbortController | null>(null)

  const [schedules, setSchedules] = useState<InstanceSchedule[]>([])
  const [jobs, setJobs] = useState<SchedulerJob[]>([])
  const [envPolicies, setEnvPolicies] = useState<EnvironmentPolicy[]>([])
  const [waves, setWaves] = useState<PolicyWaveExecution[]>([])
  const [rdsAlerts, setRdsAlerts] = useState<RdsRestartAlert[]>([])
  const [turnOnStrategies, setTurnOnStrategies] = useState<TurnOnStrategy[]>([])
  const [wakeups, setWakeups] = useState<WakeupLease[]>([])
  const [selectedStrategyArtifact, setSelectedStrategyArtifact] = useState<StrategyArtifact | null>(null)
  const [predictiveRecommendation, setPredictiveRecommendation] = useState<PredictiveRecommendation | null>(null)

  const [loading, setLoading] = useState(true)
  const [evaluating, setEvaluating] = useState(false)
  const [waking, setWaking] = useState(false)
  const [triggering, setTriggering] = useState(false)
  const [analyzingTelemetry, setAnalyzingTelemetry] = useState(false)
  const [feedback, setFeedback] = useState<SchedulerFeedback | null>(null)

  const fetchSchedulerData = useCallback(
    async (isInitial = false) => {
      fetchAbortRef.current?.abort()
      const controller = new AbortController()
      fetchAbortRef.current = controller

      if (isInitial) setLoading(true)
      try {
        const [sRes, jRes, pRes, wRes, rRes, tRes, wkRes] = await Promise.allSettled([
          client.get<SchedulesResponse>('/api/v2/schedules', { signal: controller.signal }),
          client.get<JobsResponse>('/api/v2/schedules/jobs?limit=50', { signal: controller.signal }),
          client.get<PoliciesResponse>('/api/v2/schedules/policies', { signal: controller.signal }),
          client.get<WavesResponse>('/api/v2/schedules/waves?limit=20', { signal: controller.signal }),
          client.get<RdsAlertsResponse>('/api/v2/schedules/rds-7day-alerts', { signal: controller.signal }),
          client.get<TurnOnStrategiesResponse>('/api/v2/schedules/turn-on/strategies', { signal: controller.signal }),
          client.get<WakeupsResponse>('/api/v2/schedules/turn-on/wakeups', { signal: controller.signal }),
        ])
        if (controller.signal.aborted) return

        if (sRes.status === 'fulfilled') {
          setSchedules(Array.isArray(sRes.value?.schedules) ? sRes.value.schedules : [])
        }
        if (jRes.status === 'fulfilled') {
          setJobs(Array.isArray(jRes.value?.jobs) ? jRes.value.jobs : [])
        }
        if (pRes.status === 'fulfilled') {
          setEnvPolicies(Array.isArray(pRes.value?.policies) ? pRes.value.policies : [])
        }
        if (wRes.status === 'fulfilled') {
          setWaves(Array.isArray(wRes.value?.waves) ? wRes.value.waves : [])
        }
        if (rRes.status === 'fulfilled') {
          setRdsAlerts(Array.isArray(rRes.value?.alerts) ? rRes.value.alerts : [])
        }
        if (tRes.status === 'fulfilled') {
          setTurnOnStrategies(Array.isArray(tRes.value?.strategies) ? tRes.value.strategies : [])
        }
        if (wkRes.status === 'fulfilled') {
          setWakeups(Array.isArray(wkRes.value?.wakeups) ? wkRes.value.wakeups : [])
        }
      } catch (err) {
        if (!isAbortError(err)) {
          console.error('Failed to load scheduler data:', err)
        }
      } finally {
        if (isInitial && !controller.signal.aborted) setLoading(false)
      }
    },
    [client]
  )

  useEffect(() => {
    void fetchSchedulerData(true)
    const interval = setInterval(() => void fetchSchedulerData(false), 30000)
    return () => {
      clearInterval(interval)
      fetchAbortRef.current?.abort()
    }
  }, [fetchSchedulerData])

  const saveSchedule = useCallback(
    async (payload: CreateSchedulePayload): Promise<boolean> => {
      try {
        await client.post('/api/v2/schedules', payload)
        setFeedback({ type: 'success', message: `Schedule created for ${payload.instance_id} successfully!` })
        await fetchSchedulerData()
        return true
      } catch (err) {
        setFeedback({
          type: 'error',
          message: err instanceof Error ? err.message : 'Failed to create schedule',
        })
        return false
      }
    },
    [client, fetchSchedulerData]
  )

  const deleteSchedule = useCallback(
    async (id: string) => {
      try {
        await client.delete(`/api/v2/schedules/${id}`)
        setFeedback({ type: 'success', message: 'Schedule removed successfully.' })
        await fetchSchedulerData()
      } catch (err) {
        setFeedback({
          type: 'error',
          message: err instanceof Error ? err.message : 'Failed to remove schedule',
        })
      }
    },
    [client, fetchSchedulerData]
  )

  const overrideJob = useCallback(
    async (jobId: string, action: 'KEEP_RUNNING' | 'STOP_NOW', hours = 2) => {
      setJobs((prev) =>
        prev.map((j) =>
          j.id === jobId ? { ...j, status: action === 'KEEP_RUNNING' ? 'OVERRIDDEN' : 'EXECUTING' } : j
        )
      )
      toast({
        title: action === 'KEEP_RUNNING' ? 'Instance Keep-Running Engaged' : 'Immediate Stop Dispatched',
        description:
          action === 'KEEP_RUNNING'
            ? `Extended schedule runtime by ${hours} hours. Auto-shutdown delayed.`
            : 'Immediate shutdown command issued.',
        type: 'info',
      })

      try {
        const data = await client.post<OverrideResponse>(`/api/v2/schedules/jobs/${jobId}/override`, {
          action,
          extension_hours: hours,
        })
        setFeedback({ type: 'success', message: data?.message || 'Override registered successfully!' })
        await fetchSchedulerData(false)
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Override failed'
        setFeedback({ type: 'error', message })
        toast({
          title: 'Override Sync Failed',
          description: message,
          type: 'error',
        })
      }
    },
    [client, fetchSchedulerData, toast]
  )

  const evaluateNow = useCallback(
    async (dryRun = true) => {
      setEvaluating(true)
      try {
        await client.post(`/api/v2/schedules/evaluate-now?dry_run=${dryRun}`)
        setFeedback({ type: 'success', message: 'Evaluation complete! Checked active operational schedules.' })
        await fetchSchedulerData()
      } catch (err) {
        setFeedback({
          type: 'error',
          message: err instanceof Error ? err.message : 'Evaluation failed',
        })
      } finally {
        setEvaluating(false)
      }
    },
    [client, fetchSchedulerData]
  )

  const triggerManualJob = useCallback(
    async (payload: { instance_id: string; action: string; dry_run: boolean }): Promise<boolean> => {
      setTriggering(true)
      try {
        const data = await client.post<ManualTriggerResponse>('/api/v2/schedules/jobs/manual-trigger', payload)
        const job = data.job
        if (job.status === 'BLOCKED') {
          setFeedback({ type: 'warning', message: `Guardian Blocked ${payload.action}: ${job.blocked_reason}` })
        } else {
          setFeedback({ type: 'success', message: `Job executed with status: ${job.status}` })
        }
        await fetchSchedulerData()
        return true
      } catch (err) {
        setFeedback({
          type: 'error',
          message: err instanceof Error ? err.message : 'Manual trigger failed',
        })
        return false
      } finally {
        setTriggering(false)
      }
    },
    [client, fetchSchedulerData]
  )

  const analyzeTelemetry = useCallback(
    async (targetId: string) => {
      if (!targetId) {
        setFeedback({
          type: 'warning',
          message: 'No EC2 instance selected. Please select an instance or enter an instance ID to analyze.',
        })
        return
      }
      setAnalyzingTelemetry(true)
      try {
        const data = await client.get<PredictiveResponse>(
          `/api/v2/schedules/predictive/recommendations?instance_id=${encodeURIComponent(targetId)}&days=14`
        )
        setPredictiveRecommendation(data?.recommendation ?? null)
        if ((data?.telemetry_points_analyzed ?? 0) === 0) {
          setFeedback({
            type: 'warning',
            message: data?.recommendation?.reason || `No CloudWatch telemetry available for ${targetId}.`,
          })
        } else {
          setFeedback({
            type: 'success',
            message: `Analyzed ${data.telemetry_points_analyzed} CloudWatch datapoints for ${targetId}. Pattern confidence: ${Math.round((data.recommendation?.confidence || 0) * 100)}%.`,
          })
        }
      } catch (err) {
        setFeedback({
          type: 'error',
          message: err instanceof Error ? err.message : 'Telemetry analysis failed',
        })
      } finally {
        setAnalyzingTelemetry(false)
      }
    },
    [client]
  )

  const applyPredictive = useCallback(async () => {
    if (!predictiveRecommendation) return
    try {
      await client.post('/api/v2/schedules/predictive/apply', {
        instance_id: predictiveRecommendation.instance_id,
        start_time: predictiveRecommendation.recommended_start_time,
        stop_time: predictiveRecommendation.recommended_stop_time,
        prewarm_minutes: predictiveRecommendation.prewarm_minutes,
      })
      setFeedback({
        type: 'success',
        message: `Predictive Pre-Warming schedule active! Starts at ${predictiveRecommendation.recommended_start_time}.`,
      })
      await fetchSchedulerData()
    } catch (err) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : 'Failed to apply predictive schedule',
      })
    }
  }, [client, fetchSchedulerData, predictiveRecommendation])

  const wakeEnvironment = useCallback(
    async (environment: string, ttlMinutes: number) => {
      setWaking(true)
      try {
        await client.post('/api/v2/schedules/turn-on/wake', {
          environment,
          ttl_minutes: ttlMinutes,
          dry_run: true,
        })
        setFeedback({
          type: 'success',
          message: `Wake-up queued for '${environment}' (auto-shutdown in ${ttlMinutes}m, dry-run).`,
        })
        await fetchSchedulerData()
      } catch (err) {
        setFeedback({
          type: 'warning',
          message: err instanceof Error ? err.message : 'No eligible non-prod resources matched.',
        })
      } finally {
        setWaking(false)
      }
    },
    [client, fetchSchedulerData]
  )

  const generateTurnOnTemplate = useCallback(
    async (strategyId: string, config: { tag_value: string; timezone: string; ttl_minutes: number }) => {
      try {
        const artifact = await client.post<StrategyArtifact>('/api/v2/schedules/turn-on/generate', {
          strategy_id: strategyId,
          config,
        })
        setSelectedStrategyArtifact(artifact)
      } catch (err) {
        setFeedback({
          type: 'error',
          message: err instanceof Error ? err.message : 'Failed to generate blueprint template',
        })
      }
    },
    [client]
  )

  const sleepWakeup = useCallback(
    async (wakeupId: string) => {
      try {
        await client.post(`/api/v2/schedules/turn-on/wakeups/${wakeupId}/sleep`)
        await fetchSchedulerData()
      } catch (err) {
        setFeedback({
          type: 'error',
          message: err instanceof Error ? err.message : 'Failed to put wakeup lease to sleep',
        })
      }
    },
    [client, fetchSchedulerData]
  )

  const createNonProdPolicy = useCallback(
    async (timezone: string) => {
      try {
        await client.post('/api/v2/schedules/policies', {
          name: 'Non-Prod Working Hours',
          target_selector: { env_in: ['dev', 'qa', 'staging'], exclude_tags: { Schedule: '24x7' } },
          resource_types: [
            'ec2',
            'rds_instance',
            'rds_cluster',
            'asg',
            'ecs_service',
            'eks_nodegroup',
            'k8s_namespace',
          ],
          timezone,
          start_time: '08:00',
          stop_time: '20:00',
          dry_run_only: true,
        })
        setFeedback({ type: 'success', message: 'Non-prod environment policy created (dry-run safe).' })
        await fetchSchedulerData()
      } catch (err) {
        setFeedback({
          type: 'error',
          message: err instanceof Error ? err.message : 'Failed to create environment policy',
        })
      }
    },
    [client, fetchSchedulerData]
  )

  const executePolicyWave = useCallback(
    async (policy: EnvironmentPolicy) => {
      try {
        await client.post(`/api/v2/schedules/policies/${policy.id}/execute-wave`, {
          direction: 'STOP',
          dry_run: true,
        })
        toast({
          title: 'Dry-Run Wave Executed',
          description: `Evaluated dependency waves for ${policy.name}.`,
          type: 'success',
        })
        await fetchSchedulerData()
      } catch (err) {
        setFeedback({
          type: 'error',
          message: err instanceof Error ? err.message : 'Failed to execute policy wave',
        })
      }
    },
    [client, fetchSchedulerData, toast]
  )

  const startInstance = useCallback(
    async (instanceId: string, ttlMinutes = 0, region?: string) => {
      if (!instanceId) return
      setWaking(true)
      try {
        const res = await client.post<{ state?: string; message?: string }>(
          `/api/v1/instances/${encodeURIComponent(instanceId)}/start`,
          {
            dry_run: false,
            region,
            ...(ttlMinutes > 0 ? { ttl_minutes: ttlMinutes } : {}),
          }
        )
        const nextState = res?.state || (ttlMinutes > 0 ? 'pending' : 'running')
        useDashboardStore.getState().applyInstanceStateUpdate(instanceId, nextState, { region })
        setFeedback({
          type: 'success',
          message:
            res?.message ||
            (ttlMinutes > 0
              ? `Instance ${instanceId} waking up with ${ttlMinutes}m auto-shutdown.`
              : `Instance ${instanceId} turned on.`),
        })
        toast({
          title: ttlMinutes > 0 ? 'Instance Waking (+TTL)' : 'Instance Turned On',
          description: res?.message || `${instanceId} is now ${nextState}.`,
          type: 'success',
        })
        await fetchSchedulerData()
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to turn on instance'
        setFeedback({ type: 'error', message })
      } finally {
        setWaking(false)
      }
    },
    [client, fetchSchedulerData, toast]
  )

  return {
    schedules,
    jobs,
    envPolicies,
    waves,
    rdsAlerts,
    turnOnStrategies,
    wakeups,
    selectedStrategyArtifact,
    setSelectedStrategyArtifact,
    predictiveRecommendation,
    loading,
    evaluating,
    waking,
    triggering,
    analyzingTelemetry,
    feedback,
    setFeedback,
    fetchSchedulerData,
    saveSchedule,
    deleteSchedule,
    overrideJob,
    evaluateNow,
    triggerManualJob,
    analyzeTelemetry,
    applyPredictive,
    wakeEnvironment,
    generateTurnOnTemplate,
    sleepWakeup,
    createNonProdPolicy,
    executePolicyWave,
    startInstance,
  }
}

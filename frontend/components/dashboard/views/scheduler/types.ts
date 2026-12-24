import type { ComputeNode, Currency } from '@/types/dashboard'

export type SchedulerTab = 'turnon' | 'schedules' | 'jobs' | 'policies'

export interface SchedulerNode extends ComputeNode {
  instance_state?: string
}

export interface SchedulerPrewarmViewProps {
  currency?: Currency
  apiUrl: (path: string) => string
  nodes?: SchedulerNode[]
}

export interface SchedulerDays {
  monday: boolean
  tuesday: boolean
  wednesday: boolean
  thursday: boolean
  friday: boolean
  saturday: boolean
  sunday: boolean
}

export interface InstanceSchedule extends SchedulerDays {
  id: string
  instance_id: string
  timezone: string
  start_time: string
  stop_time: string
  prewarm_minutes: number
  grace_period_minutes: number
  enabled?: boolean
}

export interface GuardianChecks {
  active_ssh?: boolean
  backup_running?: boolean
}

export interface SchedulerJob {
  id: string
  instance_id: string
  action: string
  status: string
  scheduled_at?: string
  reason?: string
  blocked_reason?: string
  execution_details?: {
    guardian_checks?: GuardianChecks
  }
}

export interface EnvironmentPolicy {
  id: string
  name: string
  start_time: string
  stop_time: string
  timezone: string
  resource_types?: string[]
  savings_estimate?: {
    estimated_compute_savings_pct?: number
  }
}

export interface PolicyWaveExecution {
  id: string
  direction: string
  policy_name?: string
  policy_id?: string
  status: string
}

export interface RdsRestartAlert {
  db_instance_identifier: string
  stopped_elapsed_days: number
  reason: string
}

export interface TurnOnStrategy {
  id: string
  name: string
  tagline: string
  decoupled_from_backend?: boolean
  idle_cost: string
  max_savings_profile: string
}

export interface StrategyArtifact {
  strategy?: { name?: string }
  artifacts?: Record<string, unknown>
}

export interface WakeupLease {
  id: string
  environment?: string
  resource_ids?: string[]
  requested_by?: string
  status: string
  remaining_seconds?: number
}

export interface PredictiveRecommendation {
  instance_id: string
  confidence: number
  reason: string
  detected_activity_start?: string
  recommended_start_time: string
  recommended_stop_time: string
  prewarm_minutes: number
  estimated_savings_percent?: number
}

export interface SchedulerFeedback {
  type: 'success' | 'error' | 'warning'
  message: string
}

export interface SchedulesResponse {
  schedules?: InstanceSchedule[]
}

export interface JobsResponse {
  jobs?: SchedulerJob[]
}

export interface PoliciesResponse {
  policies?: EnvironmentPolicy[]
}

export interface WavesResponse {
  waves?: PolicyWaveExecution[]
}

export interface RdsAlertsResponse {
  alerts?: RdsRestartAlert[]
}

export interface TurnOnStrategiesResponse {
  strategies?: TurnOnStrategy[]
}

export interface WakeupsResponse {
  wakeups?: WakeupLease[]
}

export interface OverrideResponse {
  message?: string
}

export interface ManualTriggerResponse {
  job: SchedulerJob
}

export interface PredictiveResponse {
  recommendation?: PredictiveRecommendation | null
  telemetry_points_analyzed?: number
}

export interface CreateSchedulePayload extends SchedulerDays {
  instance_id: string
  timezone: string
  start_time: string
  stop_time: string
  prewarm_minutes: number
  grace_period_minutes: number
  enabled: boolean
}

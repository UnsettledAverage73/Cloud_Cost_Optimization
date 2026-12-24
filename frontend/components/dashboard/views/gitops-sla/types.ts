import type { ComputeNode, Currency, OptimizationRecommendation } from '@/types/dashboard'

export type GitOpsSlaTab = 'watchdog' | 'audit' | 'sre'

export interface GitOpsSlaNode extends ComputeNode {
  instance_state?: string
}

export interface GitOpsSlaViewProps {
  currency?: Currency
  apiUrl: (path: string) => string
  items?: OptimizationRecommendation[]
  applied?: string[]
  setApplied?: (value: string[] | ((prev: string[]) => string[])) => void
  nodes?: GitOpsSlaNode[]
}

export interface WatchMetricsSnapshot {
  p95_latency_ms?: number
  error_rate_pct?: number
  cpu_utilization_avg?: number
}

export interface WatchConfigSnapshot {
  instance_type?: string
  volume_type?: string
  monthly_cost?: number
}

export interface RollbackPrPackage {
  branch_name?: string
  restored_config?: WatchConfigSnapshot
  revert_diff?: string
  diff?: string
  pull_request_url?: string
}

export interface SlaWatch {
  watch_id: string
  resource_id: string
  remediation_action?: string
  status?: string
  sla_breached?: boolean
  previous_config?: WatchConfigSnapshot
  applied_config?: WatchConfigSnapshot
  baseline_metrics?: WatchMetricsSnapshot
  current_metrics?: WatchMetricsSnapshot
  rollback_pr?: RollbackPrPackage
}

export interface SlaWatchesResponse {
  watches?: SlaWatch[]
}

export interface SlaEvaluateResponse {
  status?: string
  evaluation?: { status?: string }
  detail?: string
}

export interface SlaRollbackResponse {
  rollback_pr?: RollbackPrPackage
}

export interface GitOpsAuditEntry {
  pr_id?: string
  created_at?: number | string
  timestamp?: number | string
  title?: string
  pr_title?: string
  pull_request_url?: string
  resource_id?: string
  target_resource?: string
  findings_count?: number
  branch_name?: string
  repo_name?: string
  status?: string
  is_rollback?: boolean
  monthly_savings?: number
  estimated_monthly_savings?: number
  total_monthly_savings?: number
}

export interface GitOpsAuditLogResponse {
  audit_trail?: GitOpsAuditEntry[]
}

export interface BatchPrResult {
  branch_name?: string
  repo_name?: string
  target_branch?: string
  total_monthly_savings?: number
  total_annual_savings?: number
  diff?: string
  pull_request_url?: string
}

export interface SreGoldenSignals {
  overall_health?: string
  latency?: {
    unit?: string
    p50_ms?: number
    p90_ms?: number
    p95_ms?: number
    p99_ms?: number
  }
  traffic?: {
    rps?: number
    active_connections?: number
    iops?: number
  }
  errors?: {
    rate_pct?: number
    '5xx_count'?: number
    '4xx_count'?: number
  }
  saturation?: {
    headroom_pct?: number
    overall_saturation_pct?: number
    cpu_pct?: number
    memory_pct?: number
    disk_io_pct?: number
  }
}

export interface SreErrorBudget {
  slo_target_pct?: number
  current_availability_pct?: number
  budget_remaining_pct?: number
  budget_remaining_bad_events?: number
  budget_total_allowed_bad_events?: number
  burn_rate_1h?: number
  burn_rate_6h?: number
  burn_rate_24h?: number
  burn_rate_3d?: number
  deployment_freeze_recommended?: boolean
  alert_status?: {
    fast_burn_alert?: boolean
    slow_burn_alert?: boolean
  }
}

export interface SreCanaryAnalysis {
  decision?: string
  baseline_version?: string
  canary_version?: string
  score?: number
  metrics?: {
    latency_p95_delta_pct?: number
    error_rate_delta_pct?: number
    cpu_delta_pct?: number
    cost_reduction_pct?: number
  }
  reasons?: string[]
}

export interface PostmortemTimelineEvent {
  timestamp: string
  phase: string
  event: string
}

export interface PostmortemActionItem {
  priority: string
  action: string
  owner: string
  status: string
}

export interface SrePostmortem {
  incident_id?: string
  title?: string
  severity?: string
  lead_sre?: string
  duration_minutes?: number
  mttd_minutes?: number
  mttr_minutes?: number
  user_impact_summary?: string
  root_cause_5_whys?: string[]
  timeline?: PostmortemTimelineEvent[]
  action_items?: PostmortemActionItem[]
  lessons_learned?: {
    what_went_well?: string[]
    what_went_wrong?: string[]
    where_we_got_lucky?: string[]
  }
}

export interface PostmortemResponse {
  postmortem?: SrePostmortem
}

export interface EvalFeedback {
  id: string
  type: 'success' | 'warning' | 'error'
  message: string
}

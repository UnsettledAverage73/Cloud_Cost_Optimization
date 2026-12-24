import type { Currency } from '@/types/dashboard'

export type FleetTab = 'accounts' | 'workloads' | 'guardrails' | 'commitments'

export interface FleetViewProps {
  currency?: Currency
  apiUrl: (path: string) => string
}

export interface FleetSummary {
  total_fleet_monthly_spend?: number
  total_fleet_nodes?: number
  total_fleet_volumes?: number
  total_fleet_eips?: number
  total_wasted_monthly_spend?: number
}

export interface FleetAccount {
  account_id: string
  account_name: string
  region?: string
  auth_type?: string
  is_management_account?: boolean
}

export interface FleetAccountsResponse {
  accounts?: FleetAccount[]
}

export interface FleetDiscoverResponse {
  discovered_count?: number
  detail?: string
}

export interface FleetScanFeedback {
  scanned_accounts_count?: number
  accounts_scanned?: number
  total_fleet_monthly_spend?: number
}

export interface WorkloadItem {
  workload_name: string
  environment: string
  idle_nodes_count: number
  avg_cpu_utilization: number
  node_count: number
  total_spend: number
  potential_savings: number
}

export interface TeamWorkloadGroup {
  team_name: string
  node_count: number
  total_spend: number
  potential_savings: number
  workloads?: WorkloadItem[]
}

export interface AccountWorkloadGroup {
  account_id: string
  account_name: string
  total_spend: number
  potential_savings: number
  node_count: number
  teams?: TeamWorkloadGroup[]
}

export interface WorkloadTree {
  total_monthly_spend?: number
  total_nodes_managed?: number
  total_potential_savings?: number
  accounts?: AccountWorkloadGroup[]
}

export interface CurSyncResult {
  records_ingested?: number
  ingestion_latency_ms?: number
}

export interface FinOpsPolicy {
  id: string
  name: string
  severity: string
  category: string
  description: string
  condition: string
  action: string
  is_enabled: boolean
}

export interface PoliciesResponse {
  policies?: FinOpsPolicy[]
}

export interface MatchedPolicyResource {
  resource_id: string
  name: string
  metric: string
  recoverable_savings: number
}

export interface PolicyEvaluationItem {
  policy?: { id?: string }
  violation_count?: number
  potential_monthly_savings?: number
  matched_resources?: MatchedPolicyResource[]
}

export interface PolicyEvaluationResult {
  total_violations_detected?: number
  total_active_policies?: number
  total_recoverable_monthly_savings?: number
  execution_time_ms?: number
  policy_evaluations?: PolicyEvaluationItem[]
}

export interface PolicyRemediationResult {
  branch_name: string
  estimated_monthly_savings: number
  canary_watchdog_id: string
  policy_name: string
  terraform_hcl: string
}

export interface CommitmentPlan {
  plan_id: string
  term: string
  recommended?: boolean
  name: string
  discount_rate: number
  annual_savings: number
  monthly_savings: number
  risk_level: string
}

export interface CommitmentPortfolio {
  steady_state_monthly_compute: number
  recommended_hourly_commitment: number
  coverage_target_ratio: number
  covered_monthly_spend: number
  on_demand_exposed_monthly_spend: number
  plans?: CommitmentPlan[]
  iac_templates: {
    terraform: string
    aws_cli: string
  }
}

export interface EnrollAccountPayload {
  account_id: string
  account_name: string
  region: string
  is_management_account: boolean
  role_arn?: string
  external_id?: string
}

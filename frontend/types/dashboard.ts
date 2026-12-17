import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'

export type SyncState = 'idle' | 'loading' | 'ready' | 'partial' | 'error'
export type AccessMode = 'live' | 'read_only' | 'limited' | 'error'
export type Currency = 'USD' | 'INR'
export type CloudProvider = 'all' | 'AWS' | 'GCP' | 'Azure'
export type Timeframe = '24h' | '7d' | '30d' | '90d'

export type ViewType =
  | 'overview'
  | 'inventory'
  | 'telemetry'
  | 'security'
  | 'optimization'
  | 'scheduler'
  | 'gitops-sla'
  | 'fleet'
  | 'cicd'
  | 'kubernetes'
  | 'lakehouse'
  | 'copilot'
  | 'settings'
  | (string & {})

export interface ComputeNode {
  instance_id: string
  name?: string
  type?: string
  instance_type?: string
  state?: 'running' | 'stopped' | 'terminated' | string
  region?: string
  availability_zone?: string
  public_ip?: string
  private_ip?: string
  vpc_id?: string
  subnet_id?: string
  platform?: string
  os_family?: string
  os_distro?: string
  platform_details?: string
  department?: string
  team?: string
  role_group?: string
  environment?: string
  workload?: string
  aws_group_source?: string
  tag_compliant?: boolean
  architecture?: string
  lifecycle?: string
  key_name?: string
  image_id?: string
  launch_time?: string
  volumes?: number
  attached_volume_ids?: string[]
  cost?: number
  monthly_cost?: number
  wasted_cost?: number
  cpu_utilization?: number
  tags?: Record<string, string>
}

export interface TelemetryPoint {
  time: string
  cpu?: number
  memory?: number
  network?: number
  disk?: number
}

export interface SpendPoint {
  date: string
  aws?: number
  gcp?: number
  azure?: number
  total?: number
}

export interface CloudAlert {
  id?: string
  title: string
  severity?: 'critical' | 'high' | 'medium' | 'low' | 'info' | string
  message?: string
  tag?: string
  category?: string
  resource?: string
  timestamp?: string
}

export interface OptimizationRecommendation {
  id: string
  title: string
  category: string
  type?: string
  monthly_savings?: number
  savings?: number
  impact?: string
  severity?: string
  resource_id?: string
  description?: string
  action_type?: string
  details?: Record<string, unknown>
}

export interface SecurityAudit {
  score?: number
  exposed_security_groups?: Array<any>
  all_security_groups?: Array<any>
  unattached_elastic_ips?: Array<any>
  orphaned_ebs_volumes?: Array<any>
  findings?: Array<{
    id: string
    title: string
    severity: string
    resource: string
    description: string
  }>
  critical_count?: number
  [key: string]: any
}

export interface DashboardSummary {
  monthly_spend: number
  running_nodes: number
  total_nodes: number
  stopped_nodes?: number
  wasted_monthly_spend: number
  critical_security_risks: number
  last_synced?: string
  partial?: boolean
  currency?: string
}

export type AuthMethod = 'iam_role' | 'sso' | 'keys' | 'learner_lab' | 'builder_id'

export interface ConnectionState {
  connected: boolean
  status: 'disconnected' | 'connecting' | 'success' | 'limited' | 'error' | string
  message: string
  provider?: string | null
  account_id?: string | null
  aws_account_id?: string | null
  account_name?: string | null
  region?: string | null
  role_arn?: string | null
  external_id?: string | null
  auth_method?: AuthMethod | string | null
  sso_start_url?: string | null
  sso_region?: string | null
  free_tier_safe_mode?: boolean
  include_all_regions?: boolean
  enable_cost_explorer?: boolean
  access_mode?: AccessMode | null
  warning?: string | null
}

export interface ConnectedAccount {
  account_id?: string
  aws_account_id?: string
  account_name?: string
  provider?: string
  region?: string
  role_arn?: string
  external_id?: string
  auth_method?: AuthMethod | string
  sso_start_url?: string
  sso_region?: string
  active?: boolean
  access_key_last4?: string
}

export interface CloudProfile {
  provider: string
  account_name: string
  auth_method: string
  region: string
  role_arn?: string
  external_id?: string
  sso_start_url?: string
  sso_region?: string
  free_tier_safe_mode?: boolean
  include_all_regions?: boolean
  enable_cost_explorer?: boolean
  connected_at: string
}

export interface FreeTierUsageItem {
  service: string
  operation?: string
  usage_type?: string
  usageType?: string
  region?: string
  free_tier_type?: string
  freeTierType?: string
  unit?: string
  limit?: number
  actual_usage?: number
  actualUsageAmount?: number
  forecasted_usage?: number
  forecastedUsageAmount?: number
  utilization_pct?: number
  description?: string
}

export interface AccountPlan {
  account_id?: string
  plan_type?: string
  plan_status?: string
  remaining_credits?: {
    amount?: number
    unit?: string
  } | null
  expiration_date?: string | null
  account_plan_type?: string
  accountPlanType?: string
  account_plan_status?: string
  accountPlanStatus?: string
  plan_label?: string
  is_free_tier?: boolean
  supported?: boolean
  [key: string]: unknown
}

export type AccountPlanInfo = AccountPlan

export interface AwsBudget {
  budget_name?: string
  name?: string
  BudgetName?: string
  budget_type?: string
  BudgetType?: string
  time_unit?: string
  TimeUnit?: string
  limit_amount?: number
  limit?: number
  unit?: string
  actual_spend?: number
  forecasted_spend?: number
  utilization_pct?: number
  health_status?: string | null
  last_updated_time?: string | null
  BudgetLimit?: { Amount?: string | number; Unit?: string }
  CalculatedSpend?: {
    ActualSpend?: { Amount?: string | number; Unit?: string }
    ForecastedSpend?: { Amount?: string | number; Unit?: string }
  }
  [key: string]: unknown
}

export type AwsBudgetSummary = AwsBudget

export interface ServiceErrorItem {
  service?: string
  region?: string
  error?: string
  message?: string
  hint?: string
}

export interface FreeTierOverviewData {
  free_tier_usage: FreeTierUsageItem[]
  account_plan: AccountPlan | null
  budgets: AwsBudget[]
  free_tier_safe_mode?: boolean
  cost_explorer_enabled?: boolean
  service_errors?: Array<string | ServiceErrorItem> | Record<string, string>
  metadata?: Record<string, unknown>
}

export interface UniversalResource {
  arn?: string
  resource_arn?: string
  ResourceARN?: string
  service?: string
  resource_type?: string
  type?: string
  resource_id?: string
  name?: string
  region?: string
  account_id?: string
  owning_account_id?: string
  source?: string
  sources?: string[]
  tags?: Record<string, string>
}

export interface LambdaFunctionItem {
  function_name?: string
  FunctionName?: string
  function_arn?: string
  arn?: string
  FunctionArn?: string
  runtime?: string
  Runtime?: string
  region?: string
  memory_size?: number
  memory_mb?: number
  MemorySize?: number
  timeout?: number
  Timeout?: number
  code_size?: number
  last_modified?: string
  role?: string
  [key: string]: unknown
}

export interface DynamoDbTableItem {
  table_name?: string
  TableName?: string
  region?: string
  status?: string
  TableStatus?: string
  item_count?: number
  size_bytes?: number
  billing_mode?: string
  arn?: string
  [key: string]: unknown
}

export interface EcsClusterItem {
  cluster_name?: string
  clusterName?: string
  cluster_arn?: string
  clusterArn?: string
  region?: string
  status?: string
  running_tasks_count?: number
  runningTasksCount?: number
  active_services_count?: number
  activeServicesCount?: number
  registered_container_instances_count?: number
  [key: string]: unknown
}

export interface CloudFrontDistributionItem {
  distribution_id?: string
  id?: string
  Id?: string
  domain_name?: string
  DomainName?: string
  status?: string
  Status?: string
  enabled?: boolean
  Enabled?: boolean
  aliases?: string[]
  price_class?: string
  arn?: string
  region?: string
  [key: string]: unknown
}

export interface Route53ZoneItem {
  hosted_zone_id?: string
  id?: string
  Id?: string
  name?: string
  Name?: string
  resource_record_set_count?: number
  record_set_count?: number
  ResourceRecordSetCount?: number
  is_private?: boolean
  private_zone?: boolean
  comment?: string
  region?: string
  [key: string]: unknown
}

export interface CompleteInventoryData {
  scanned_regions: string[]
  universal_inventory: UniversalResource[]
  lambda_functions: LambdaFunctionItem[]
  dynamodb_tables: DynamoDbTableItem[]
  ecs_clusters: EcsClusterItem[]
  cloudfront_distributions: CloudFrontDistributionItem[]
  route53_zones: Route53ZoneItem[]
  s3_buckets?: any[]
  ec2_instances?: ComputeNode[]
  ebs_volumes?: any[]
  rds_instances?: any[]
  load_balancers?: any[]
  nat_gateways?: any[]
  summary?: Record<string, unknown>
  service_errors?: Array<string | ServiceErrorItem> | Record<string, string>
}

export interface SsoStartResponse {
  status?: string
  session_id?: string
  client_id?: string
  client_secret?: string
  device_code?: string
  user_code: string
  verification_uri: string
  verification_uri_complete?: string
  expires_in?: number
  interval?: number
  sso_start_url?: string
  sso_region?: string
}

export interface SsoAccountRole {
  account_id: string
  account_name?: string
  email_address?: string
  roles?: string[]
  role_names?: string[]
}

export interface SsoPollResponse {
  status:
    | 'pending'
    | 'authorization_pending'
    | 'slow_down'
    | 'authorized'
    | 'ready'
    | 'expired'
    | 'error'
    | string
  authorized?: boolean
  pending?: boolean
  accounts?: SsoAccountRole[]
  access_token?: string
  expires_in?: number
  sso_region?: string
  message?: string
}

export interface DataSourceStatus {
  status: SyncState
  error?: string
  count?: number
}

export type DataSourceCoverage = Record<string, DataSourceStatus>

export interface FleetAccount {
  account_id: string
  account_name: string
  region: string
  role_arn?: string
  is_management?: boolean
  status?: string
  monthly_spend?: number
  nodes_count?: number
}

export interface FleetSummary {
  total_accounts_registered: number
  total_fleet_monthly_spend: number
  total_fleet_nodes: number
  total_fleet_volumes: number
  total_fleet_eips: number
}

export interface MetricCardProps {
  icon: LucideIcon
  label: string
  value: string | number
  detail?: string
  tone?: 'cyan' | 'sky' | 'indigo' | 'emerald' | 'purple' | 'amber' | 'rose' | 'red' | 'blue' | 'neutral'
  trend?: string
  featureKey?: string
  explainer?: {
    title?: string
    description?: string
    impact?: string
    tip?: string
  }
}

export interface SectionTitleProps {
  eyebrow?: string
  title: string
  description?: string
  action?: ReactNode
  status?: ReactNode
}

export interface SectionStatusBadgeProps {
  status: SyncState
}

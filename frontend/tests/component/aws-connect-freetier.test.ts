import { describe, it, expect } from 'vitest'
import {
  buildConnectPayload,
  buildSsoPollPayload,
  buildSsoConnectPayload,
  classifySsoPollResponse,
  extractApiErrorMessage,
  ConnectModal,
} from '@/components/dashboard/modals/ConnectModal'
import {
  normalizeAccountPlan,
  normalizeBudgetItem,
  normalizeFreeTierUsageItem,
  OverviewView,
} from '@/components/dashboard/views/OverviewView'
import {
  normalizeCloudFrontItem,
  normalizeDynamoDbItem,
  normalizeEcsClusterItem,
  normalizeLambdaItem,
  normalizeRoute53ZoneItem,
  normalizeUniversalResourceItem,
  InventoryView,
} from '@/components/dashboard/views/InventoryView'
import type { ConnectionState } from '@/types/dashboard'

describe('ConnectModal & Free Tier / Complete Inventory Helpers', () => {
  it('exports ConnectModal, OverviewView, and InventoryView cleanly', () => {
    expect(ConnectModal).toBeDefined()
    expect(OverviewView).toBeDefined()
    expect(InventoryView).toBeDefined()
  })

  it('builds iam_role payload with Free-Tier-Safe defaults and external_id', () => {
    const payload = buildConnectPayload({
      provider: 'AWS',
      accountName: 'Free Tier Account',
      authMethod: 'iam_role',
      region: 'us-east-1',
      roleArn: 'arn:aws:iam::123456789012:role/CloudPulseFinOpsRole',
      externalId: 'cp-ext-123',
      freeTierSafeMode: true,
      includeAllRegions: true,
      enableCostExplorer: false,
    })

    expect(payload).toEqual({
      provider: 'AWS',
      account_name: 'Free Tier Account',
      auth_method: 'iam_role',
      region: 'us-east-1',
      role_arn: 'arn:aws:iam::123456789012:role/CloudPulseFinOpsRole',
      external_id: 'cp-ext-123',
      free_tier_safe_mode: true,
      include_all_regions: true,
      enable_cost_explorer: false,
    })
  })

  it('builds SSO poll payload with client_secret and handles slow_down without authorizing', () => {
    const pollPayload = buildSsoPollPayload(
      {
        status: 'pending',
        client_id: 'oidc-client-123',
        client_secret: 'oidc-secret-456',
        device_code: 'dev-code-789',
        user_code: 'ABCD-EFGH',
        verification_uri: 'https://device.sso.us-east-1.amazonaws.com/',
        sso_region: 'us-east-1',
      },
      'us-west-2'
    )

    expect(pollPayload).toEqual({
      client_id: 'oidc-client-123',
      client_secret: 'oidc-secret-456',
      device_code: 'dev-code-789',
      sso_region: 'us-east-1',
    })

    expect(classifySsoPollResponse({ status: 'slow_down', authorized: false, accounts: [] })).toBe('slow_down')
    expect(classifySsoPollResponse({ status: 'authorization_pending', authorized: false, accounts: [] })).toBe('pending')
    expect(classifySsoPollResponse({ status: 'expired' })).toBe('error')
    expect(
      classifySsoPollResponse({
        status: 'authorized',
        authorized: true,
        access_token: 'sso-token',
        accounts: [{ account_id: '111122223333', roles: ['ReadOnlyAccess'] }],
      })
    ).toBe('authorized')

    const ssoConnectPayload = buildSsoConnectPayload({
      accountName: 'Sandbox SSO',
      accessToken: 'sso-token',
      accountId: '111122223333',
      roleName: 'ReadOnlyAccess',
      ssoStartUrl: 'https://d-1234567890.awsapps.com/start',
      ssoRegion: 'us-east-1',
      region: 'us-west-2',
      freeTierSafeMode: true,
      includeAllRegions: true,
      enableCostExplorer: false,
    })

    expect(ssoConnectPayload).toEqual({
      account_name: 'Sandbox SSO',
      access_token: 'sso-token',
      account_id: '111122223333',
      sso_account_id: '111122223333',
      role_name: 'ReadOnlyAccess',
      sso_role_name: 'ReadOnlyAccess',
      sso_start_url: 'https://d-1234567890.awsapps.com/start',
      sso_region: 'us-east-1',
      region: 'us-west-2',
      free_tier_safe_mode: true,
      include_all_regions: true,
      enable_cost_explorer: false,
    })
  })

  it('extracts backend detail strings and FastAPI validation arrays cleanly', () => {
    expect(
      extractApiErrorMessage({ detail: 'AWS Builder ID cannot directly query account resources' })
    ).toBe('AWS Builder ID cannot directly query account resources')

    expect(
      extractApiErrorMessage({
        detail: [{ loc: ['body', 'role_arn'], msg: 'Invalid ARN format' }],
      })
    ).toBe('body.role_arn: Invalid ARN format')

    expect(extractApiErrorMessage({}, 'Fallback error')).toBe('Fallback error')
  })

  it('normalizes AWS Free Tier usage, account_plan, and Budget items using exact backend keys', () => {
    const ft = normalizeFreeTierUsageItem({
      service: 'AmazonS3',
      usage_type: 'Requests-Tier1',
      limit: 2000,
      actual_usage: 250,
      unit: 'Requests',
      free_tier_type: '12MonthsFree',
      utilization_pct: 12.5,
    })
    expect(ft.service).toBe('AmazonS3')
    expect(ft.usageType).toBe('Requests-Tier1')
    expect(ft.pct).toBe(12.5)

    const plan = normalizeAccountPlan({
      account_id: '111122223333',
      plan_type: 'FREE',
      plan_status: 'ACTIVE',
      remaining_credits: { amount: 185.5, unit: 'USD' },
      expiration_date: '2027-06-01T00:00:00Z',
    })
    expect(plan.planType).toBe('FREE')
    expect(plan.planStatus).toBe('ACTIVE')
    expect(plan.remainingCreditsLabel).toBe('$185.50 credits')
    expect(plan.expirationDateLabel).toBe('2027-06-01')

    const backendBudget = normalizeBudgetItem({
      budget_name: 'FreeTierZeroSpend',
      limit_amount: 5.0,
      actual_spend: 1.25,
      forecasted_spend: 2.5,
      unit: 'USD',
      utilization_pct: 25.0,
    })
    expect(backendBudget.name).toBe('FreeTierZeroSpend')
    expect(backendBudget.limit).toBe(5)
    expect(backendBudget.actual).toBe(1.25)
    expect(backendBudget.forecasted).toBe(2.5)
    expect(backendBudget.unit).toBe('USD')
    expect(backendBudget.pct).toBe(25)

    // Preserve legacy AWS SDK shape fallback compatibility
    const legacyBudget = normalizeBudgetItem({
      BudgetName: 'LegacyBudget',
      BudgetLimit: { Amount: '10.00', Unit: 'USD' },
      CalculatedSpend: { ActualSpend: { Amount: '2.50', Unit: 'USD' } },
    })
    expect(legacyBudget.name).toBe('LegacyBudget')
    expect(legacyBudget.limit).toBe(10)
    expect(legacyBudget.actual).toBe(2.5)
    expect(legacyBudget.pct).toBe(25)
  })

  it('normalizes Complete Inventory items matching UniversalInventoryCollector 1:1', () => {
    const fn = normalizeLambdaItem({
      function_name: 'cost-watchdog',
      function_arn: 'arn:aws:lambda:us-east-1:111122223333:function:cost-watchdog',
      runtime: 'python3.12',
      memory_size: 256,
      timeout: 15,
      region: 'us-east-1',
    })
    expect(fn.functionName).toBe('cost-watchdog')
    expect(fn.functionArn).toBe('arn:aws:lambda:us-east-1:111122223333:function:cost-watchdog')
    expect(fn.memorySize).toBe(256)
    expect(fn.timeout).toBe(15)

    const cf = normalizeCloudFrontItem({
      distribution_id: 'E1234567890ABC',
      arn: 'arn:aws:cloudfront::111122223333:distribution/E1234567890ABC',
      domain_name: 'd111111abcdef8.cloudfront.net',
      status: 'Deployed',
      enabled: true,
      region: 'global',
    })
    expect(cf.distributionId).toBe('E1234567890ABC')
    expect(cf.domainName).toBe('d111111abcdef8.cloudfront.net')
    expect(cf.status).toBe('Deployed')
    expect(cf.enabled).toBe(true)

    const r53 = normalizeRoute53ZoneItem({
      hosted_zone_id: '/hostedzone/Z0123456789ABC',
      name: 'example.com.',
      resource_record_set_count: 14,
      is_private: true,
      region: 'global',
    })
    expect(r53.hostedZoneId).toBe('/hostedzone/Z0123456789ABC')
    expect(r53.name).toBe('example.com.')
    expect(r53.recordSetCount).toBe(14)
    expect(r53.isPrivate).toBe(true)

    const ddb = normalizeDynamoDbItem({ table_name: 'finops-state', region: 'us-east-1' })
    expect(ddb.tableName).toBe('finops-state')
    expect(ddb.region).toBe('us-east-1')

    const ecs = normalizeEcsClusterItem({
      cluster_arn: 'arn:aws:ecs:us-east-1:111122223333:cluster/prod-core',
      cluster_name: 'prod-core',
      region: 'us-east-1',
    })
    expect(ecs.clusterName).toBe('prod-core')
    expect(ecs.clusterArn).toBe('arn:aws:ecs:us-east-1:111122223333:cluster/prod-core')

    const univ = normalizeUniversalResourceItem({
      arn: 'arn:aws:s3:::billing-export-bucket',
      service: 's3',
      resource_type: 'bucket',
      resource_id: 'billing-export-bucket',
      region: 'us-east-1',
      source: 'resourcegroupstaggingapi',
    })
    expect(univ.displayName).toBe('billing-export-bucket')
    expect(univ.source).toBe('resourcegroupstaggingapi')
  })

  it('supports aws_account_id alongside account_id in ConnectionState', () => {
    const conn: ConnectionState = {
      connected: true,
      status: 'success',
      message: 'Connected',
      aws_account_id: '111122223333',
      account_id: '111122223333',
    }
    expect(conn.aws_account_id || conn.account_id).toBe('111122223333')
  })
})

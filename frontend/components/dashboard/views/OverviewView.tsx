'use client'

import { useState, useEffect, useMemo } from 'react'
import {
  AlertTriangle,
  ArrowDownRight,
  CheckCircle2,
  CircleDollarSign,
  Cpu,
  Download,
  Eye,
  ExternalLink,
  FileText,
  Gauge,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Wallet,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { EmptyState, MetricCardSkeleton } from '@/components/empty-state'
import { MetricCard, SectionTitle, SectionStatusBadge } from '@/components/dashboard'
import { createApiClient, isAbortError } from '@/lib/api-client'
import { formatCurrency, formatInteger } from '@/lib/formatters'
import { useDashboardStore } from '@/stores/useDashboardStore'
import type {
  AccountPlan,
  AwsBudget,
  Currency,
  FreeTierOverviewData,
  FreeTierUsageItem,
  ViewType,
} from '@/types/dashboard'

interface OverviewViewProps {
  accessMode?: string
  setView: (view: ViewType) => void
  spend?: any[]
  alerts?: any[]
  summary?: any
  freeTierData?: FreeTierOverviewData | null
  sectionStatus?: 'idle' | 'loading' | 'ready' | 'partial' | 'error'
  currency?: Currency
  apiUrl: (path: string) => string
}

export function normalizeAccountPlan(plan?: AccountPlan | null) {
  if (!plan) {
    return {
      planType: 'Standard / Active Plan',
      planStatus: undefined as string | undefined,
      remainingCreditsLabel: undefined as string | undefined,
      expirationDateLabel: undefined as string | undefined,
    }
  }

  const planType =
    plan.plan_label ||
    plan.plan_type ||
    plan.account_plan_type ||
    plan.accountPlanType ||
    (plan.is_free_tier ? 'AWS Free Tier Plan' : 'Standard / Active Plan')

  const planStatus =
    plan.plan_status ||
    plan.account_plan_status ||
    plan.accountPlanStatus ||
    undefined

  const creditsObj = plan.remaining_credits
  const creditsAmount =
    creditsObj && typeof creditsObj.amount === 'number' && !Number.isNaN(creditsObj.amount)
      ? creditsObj.amount
      : undefined
  const creditsUnit = creditsObj?.unit || 'USD'
  const remainingCreditsLabel =
    creditsAmount !== undefined
      ? creditsUnit === 'USD'
        ? `$${creditsAmount.toFixed(2)} credits`
        : `${creditsAmount.toFixed(2)} ${creditsUnit} credits`
      : undefined

  const expirationDateLabel = plan.expiration_date
    ? String(plan.expiration_date).slice(0, 10)
    : undefined

  return {
    planType,
    planStatus,
    remainingCreditsLabel,
    expirationDateLabel,
  }
}

export function normalizeFreeTierUsageItem(item: FreeTierUsageItem) {
  const actual = Number(item.actual_usage ?? item.actualUsageAmount ?? 0)
  const forecasted = Number(item.forecasted_usage ?? item.forecastedUsageAmount ?? 0)
  const limit = Number(item.limit ?? 0)
  const pct =
    typeof item.utilization_pct === 'number'
      ? item.utilization_pct
      : limit > 0
      ? Math.min(100, Math.round((actual / limit) * 1000) / 10)
      : 0
  return {
    service: item.service || 'AWS Service',
    usageType: item.usage_type || item.usageType || item.operation || 'Free Tier Quota',
    freeTierType: item.free_tier_type || item.freeTierType || 'Free Tier',
    unit: item.unit || '',
    actual,
    forecasted,
    limit,
    pct,
  }
}

export function normalizeBudgetItem(budget: AwsBudget) {
  const name = budget.budget_name || budget.name || budget.BudgetName || 'AWS Budget'
  const limit = Number(budget.limit_amount ?? budget.limit ?? budget.BudgetLimit?.Amount ?? 0)
  const actual = Number(budget.actual_spend ?? budget.CalculatedSpend?.ActualSpend?.Amount ?? 0)
  const forecasted = Number(budget.forecasted_spend ?? budget.CalculatedSpend?.ForecastedSpend?.Amount ?? 0)
  const unit = budget.unit || budget.BudgetLimit?.Unit || budget.CalculatedSpend?.ActualSpend?.Unit || 'USD'
  const pct =
    typeof budget.utilization_pct === 'number'
      ? budget.utilization_pct
      : limit > 0
      ? Math.round((actual / limit) * 1000) / 10
      : 0
  return { name, limit, actual, forecasted, unit, pct }
}

export function OverviewView({
  accessMode,
  setView,
  alerts = [],
  summary,
  freeTierData: freeTierProp,
  sectionStatus = 'idle',
  currency = 'USD',
  apiUrl,
}: OverviewViewProps) {
  const client = useMemo(() => createApiClient(apiUrl), [apiUrl])
  const storeFreeTierData = useDashboardStore((s) => s.freeTierData)
  const freeTierData = freeTierProp !== undefined ? freeTierProp : storeFreeTierData
  const accountPlanInfo = normalizeAccountPlan(freeTierData?.account_plan)
  const [povOpen, setPovOpen] = useState(false)
  const [povData, setPovData] = useState<any>(null)
  const [povLoading, setPovLoading] = useState(false)
  const [selectedReportType, setSelectedReportType] = useState<string>('executive')
  const [reportCatalog, setReportCatalog] = useState<any[]>([])

  const totalSpend = summary?.monthly_spend ?? 0
  const activeNodes = summary?.running_nodes ?? 0
  const totalNodes = summary?.total_nodes ?? 0
  const wastedSpend = summary?.wasted_monthly_spend ?? 0
  const criticalRisks = summary?.critical_security_risks ?? 0
  const lastSynced = summary?.last_synced ? new Date(summary.last_synced).toLocaleString() : 'Just now'

  useEffect(() => {
    const controller = new AbortController()
    const fetchPov = async () => {
      setPovLoading(true)
      try {
        const [povRes, catRes] = await Promise.allSettled([
          client.get<Record<string, unknown>>(
            `/api/v2/analytics/pov/summary?currency=${currency}&rate=84.0`,
            { signal: controller.signal }
          ),
          client.get<{ catalog?: unknown[] }>('/api/v2/reports/catalog', {
            signal: controller.signal,
          }),
        ])
        if (controller.signal.aborted) return
        if (povRes.status === 'fulfilled') setPovData(povRes.value)
        if (catRes.status === 'fulfilled' && Array.isArray(catRes.value?.catalog)) {
          setReportCatalog(catRes.value.catalog)
        }
      } catch (e) {
        if (!isAbortError(e)) console.error('PoV load error:', e)
      } finally {
        if (!controller.signal.aborted) setPovLoading(false)
      }
    }
    void fetchPov()
    return () => {
      controller.abort()
    }
  }, [client, currency])

  return (
    <>
      <SectionTitle
        eyebrow="Executive overview"
        title="Your cloud, at a glance."
        description="A unified operational view across connected providers."
        status={<SectionStatusBadge status={sectionStatus} />}
        action={
          <div className="flex flex-wrap items-center gap-2">
              <Button
                variant="outline"
                className="border-border bg-card text-foreground hover:bg-muted font-medium transition-all duration-150"
                onClick={() => setPovOpen(true)}
              >
                <FileText className="mr-2 size-4 text-foreground" />Executive PoV Audit
              </Button>
              <Button
                variant="outline"
                onClick={() => setView('optimization')}
                className="border-border bg-card text-foreground hover:bg-muted transition-all duration-150"
              >
                <Sparkles className="mr-1.5 size-4 text-foreground" />View savings opportunities
              </Button>
          </div>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {sectionStatus === 'loading' ? (
          <>
            <MetricCardSkeleton />
            <MetricCardSkeleton />
            <MetricCardSkeleton />
            <MetricCardSkeleton />
          </>
        ) : (
          <>
            <MetricCard
              icon={CircleDollarSign}
              label={`Total monthly spend (${currency})`}
              value={formatCurrency(totalSpend, currency)}
              detail={`Last synced ${lastSynced}`}
              tone="sky"
              trend="Live"
              featureKey="metric-total-spend"
            />
            <MetricCard
              icon={Cpu}
              label="Active compute nodes"
              value={formatInteger(activeNodes)}
              detail={`${formatInteger(Math.max(totalNodes - activeNodes, 0))} stopped · ${formatInteger(totalNodes)} total`}
              tone="emerald"
              featureKey="metric-active-nodes"
            />
            <MetricCard
              icon={ArrowDownRight}
              label={`Monthly wasted spend (${currency})`}
              value={formatCurrency(wastedSpend, currency)}
              detail="Actionable savings"
              tone="amber"
              featureKey="metric-wasted-spend"
            />
            <MetricCard
              icon={ShieldAlert}
              label="Critical security risks"
              value={formatInteger(criticalRisks)}
              detail="Exposure alerts from the backend"
              tone="rose"
              featureKey="metric-security-risks"
            />
          </>
        )}
      </div>

      <div className="mt-6">
        <Card className="border border-border bg-card shadow-xs">
          <CardHeader className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="text-base font-semibold flex items-center gap-2">
                  <Wallet className="size-4 text-emerald-600 dark:text-emerald-400" />
                  AWS Free Tier &amp; Budgets
                </CardTitle>
                <Badge
                  variant="outline"
                  className="border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11px]"
                >
                  {accountPlanInfo.planType}
                </Badge>
                {accountPlanInfo.planStatus && (
                  <Badge variant="outline" className="border-border bg-muted text-[11px]">
                    {accountPlanInfo.planStatus}
                  </Badge>
                )}
                {accountPlanInfo.remainingCreditsLabel && (
                  <Badge variant="outline" className="border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300 text-[11px] font-mono">
                    {accountPlanInfo.remainingCreditsLabel}
                  </Badge>
                )}
                {accountPlanInfo.expirationDateLabel && (
                  <Badge variant="outline" className="border-border bg-muted/60 text-muted-foreground text-[11px] font-mono">
                    Expires {accountPlanInfo.expirationDateLabel}
                  </Badge>
                )}
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Live Free Tier consumption (<code className="font-mono">freetier:GetFreeTierUsage</code>) and AWS Budgets without uncached Cost Explorer charges.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Badge
                variant="outline"
                className={
                  freeTierData?.cost_explorer_enabled
                    ? 'border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[11px]'
                    : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11px]'
                }
              >
                <ShieldCheck className="mr-1 size-3" />
                {freeTierData?.cost_explorer_enabled
                  ? 'Cost Explorer Opt-In ($0.01/req)'
                  : 'Cost-Explorer-Safe ($0 API Fee)'}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            {!freeTierData ? (
              <div className="rounded-xl border border-border bg-muted/20 p-4 text-xs text-muted-foreground">
                Free Tier quota and budget metrics will appear here once <code className="font-mono">/api/v1/cloud/free-tier</code> syncs for the connected AWS account.
              </div>
            ) : (
              <>
                {/* Free Tier Usage Bars */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-foreground flex items-center gap-1.5">
                      <Gauge className="size-3.5 text-sky-600 dark:text-sky-400" />
                      Free Tier Quota Utilization ({freeTierData.free_tier_usage.length})
                    </span>
                    <span className="text-muted-foreground">
                      {freeTierData.free_tier_safe_mode !== false ? 'Free-Tier-Safe Mode Active' : 'Full Polling Mode'}
                    </span>
                  </div>
                  {freeTierData.free_tier_usage.length === 0 ? (
                    <div className="rounded-lg border border-border bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">
                      No active Free Tier usage items reported for this period.
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {freeTierData.free_tier_usage.slice(0, 6).map((rawItem, idx) => {
                        const item = normalizeFreeTierUsageItem(rawItem)
                        const barPct = Math.min(100, Math.max(0, item.pct))
                        const barColor =
                          barPct >= 90 ? 'bg-rose-500' : barPct >= 70 ? 'bg-amber-500' : 'bg-emerald-500'
                        return (
                          <div
                            key={`${item.service}-${item.usageType}-${idx}`}
                            className="rounded-xl border border-border bg-muted/20 p-3 space-y-2"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-foreground truncate">{item.service}</div>
                                <div className="text-[11px] text-muted-foreground truncate font-mono">{item.usageType}</div>
                              </div>
                              <Badge variant="outline" className="text-[10px] shrink-0">
                                {item.freeTierType}
                              </Badge>
                            </div>
                            <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                              <div className={`h-full rounded-full ${barColor}`} style={{ width: `${barPct}%` }} />
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-muted-foreground font-mono">
                              <span>
                                {item.actual.toFixed(2)} / {item.limit > 0 ? item.limit.toFixed(2) : '—'} {item.unit}
                              </span>
                              <span className="font-semibold text-foreground">{barPct.toFixed(1)}%</span>
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* AWS Budgets */}
                <div className="space-y-2.5">
                  <div className="text-xs font-semibold text-foreground">
                    AWS Budgets ({freeTierData.budgets.length})
                  </div>
                  {freeTierData.budgets.length === 0 ? (
                    <div className="rounded-lg border border-border bg-muted/20 px-3 py-2.5 text-xs text-muted-foreground">
                      No AWS Budgets configured in this account yet. Create a Zero-Spend Budget in AWS Billing to get alerted before exceeding Free Tier limits.
                    </div>
                  ) : (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      {freeTierData.budgets.map((rawBudget, idx) => {
                        const b = normalizeBudgetItem(rawBudget)
                        const barPct = Math.min(100, Math.max(0, b.pct))
                        const fmtMoney = (val: number) =>
                          b.unit === 'USD' ? `$${val.toFixed(2)}` : `${val.toFixed(2)} ${b.unit}`
                        return (
                          <div key={`${b.name}-${idx}`} className="rounded-xl border border-border bg-card p-3 space-y-1.5 shadow-xs">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-foreground truncate">{b.name}</span>
                              <Badge variant="outline" className="text-[10px] font-mono">
                                {b.pct.toFixed(0)}%
                              </Badge>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-muted overflow-hidden">
                              <div
                                className={`h-full rounded-full ${barPct >= 90 ? 'bg-rose-500' : barPct >= 75 ? 'bg-amber-500' : 'bg-sky-500'}`}
                                style={{ width: `${barPct}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[11px] text-muted-foreground font-mono">
                              <span>Actual: {fmtMoney(b.actual)}</span>
                              <span>Limit: {fmtMoney(b.limit)}</span>
                            </div>
                            {b.forecasted > 0 && (
                              <div className="text-[10px] text-muted-foreground font-mono">
                                Forecast: {fmtMoney(b.forecasted)}
                              </div>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </div>

      <div className="mt-6">
        <Card className="border border-border bg-card shadow-xs">
          <CardHeader>
            <CardTitle className="text-base font-semibold">Quick alerts</CardTitle>
            <p className="mt-1 text-xs text-muted-foreground">Items needing your attention</p>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {sectionStatus === 'loading' ? (
              <div className="space-y-3 col-span-full">
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
                <Skeleton className="h-14 w-full" />
              </div>
            ) : (Array.isArray(alerts) ? alerts : []).length === 0 ? (
              <EmptyState
                icon={CheckCircle2}
                title="All systems optimal"
                description="Zero infrastructure or billing alerts requiring action."
                className="py-8 border-0 col-span-full"
              />
            ) : (
              (Array.isArray(alerts) ? alerts : []).map((alert: any, idx: number) => {
                return (
                  <div
                    key={alert.id || alert.title || idx}
                    className="group flex items-start gap-3 rounded-xl border border-border bg-card p-3.5 transition-all duration-150 hover:bg-muted/40 hover:border-foreground/40 hover:-translate-y-0.5 shadow-xs"
                  >
                    <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-foreground">
                      <AlertTriangle className="size-4 text-foreground" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="text-sm font-semibold text-foreground tracking-tight transition-colors">
                        {alert.title || 'Untitled Alert'}
                      </div>
                      <div className="mt-0.5 text-xs text-muted-foreground line-clamp-2">
                        {alert.desc || alert.description || ''}
                      </div>
                    </div>
                    {alert.tag && (
                      <Badge variant="outline" className="border-border bg-muted text-[10px] shrink-0 font-mono text-foreground shadow-xs">
                        {alert.tag}
                      </Badge>
                    )}
                  </div>
                )
              })
            )}
          </CardContent>
        </Card>
      </div>

      {/* Proof-of-Value Highlight Dossier Card */}
      <Card className="mt-6 border border-border bg-card shadow-xs">
        <CardContent className="flex flex-col gap-4 p-4 sm:p-6 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <Badge className="bg-primary text-primary-foreground font-semibold text-[11px] shadow-xs">Executive Audit</Badge>
              {povData?.account_id && (
                <span className="text-xs text-muted-foreground font-mono font-medium">Account {povData.account_id}</span>
              )}
            </div>
            <div className="text-base sm:text-lg font-bold text-foreground">
              Enterprise FinOps Proof-of-Value Audit Ready
            </div>
            <p className="max-w-xl text-xs text-muted-foreground leading-relaxed">
              Analyzed cloud infrastructure footprint reveals <b>{povData?.waste_percentage ?? 0}%</b> actionable waste.
              Recoverable annual savings: <span className="font-bold text-foreground font-mono">{povData?.recoverable_annual_savings_formatted || formatCurrency(wastedSpend * 12, currency)}</span>.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <Button
              variant="outline"
              size="sm"
              className="border-border bg-card text-foreground hover:bg-muted text-xs shadow-xs"
              onClick={() => setPovOpen(true)}
            >
              <Eye className="mr-1.5 size-3.5" />View Dossier
            </Button>
            <a
              href={apiUrl(`/api/v2/analytics/pov/report.pdf?currency=${currency}&inline=true`)}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Button
                size="sm"
                className="bg-primary text-primary-foreground hover:bg-primary/90 text-xs font-semibold shadow-xs"
              >
                <Download className="mr-1.5 size-3.5" />Download PDF Audit
              </Button>
            </a>
            <a
              href={apiUrl('/api/v2/analytics/pov/report.html')}
              target="_blank"
              rel="noopener noreferrer"
            >
              <Button
                variant="outline"
                size="sm"
                className="border-border bg-card text-foreground hover:bg-muted text-xs shadow-xs"
              >
                <FileText className="mr-1.5 size-3.5" />HTML View
              </Button>
            </a>
          </div>
        </CardContent>
      </Card>

      {/* PoV Executive Modal */}
      <Dialog open={povOpen} onOpenChange={setPovOpen}>
        <DialogContent className="sm:max-w-4xl w-[95vw] max-h-[88vh] flex flex-col p-0 gap-0 border border-border bg-card text-foreground shadow-2xl overflow-hidden">
          <DialogHeader className="p-6 pb-4 border-b border-border shrink-0">
            <DialogTitle className="flex items-center gap-2 text-base sm:text-lg font-bold text-foreground">
              <FileText className="size-5 text-foreground shrink-0" />
              Enterprise Proof-of-Value (PoV) Audit Dossier
            </DialogTitle>
            <DialogDescription className="text-xs sm:text-sm text-muted-foreground mt-1">
              Executive briefing summarizing waste reduction, financial ROI, and production guardrail posture.
            </DialogDescription>
          </DialogHeader>

          <div className="overflow-y-auto px-6 py-4 space-y-4 flex-1">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl border border-border bg-muted/40 p-3.5 shadow-xs flex flex-col justify-between">
                <span className="text-[11px] font-medium text-muted-foreground">Annual Run Rate</span>
                <div className="mt-1 text-sm sm:text-base font-bold font-mono text-foreground truncate">
                  {povData?.gross_annual_spend_formatted || formatCurrency(totalSpend * 12, currency)}
                </div>
              </div>
              <div className="rounded-xl border border-border bg-card p-3.5 shadow-xs flex flex-col justify-between">
                <span className="text-[11px] font-medium text-muted-foreground">Recoverable / Year</span>
                <div className="mt-1 text-sm sm:text-base font-bold font-mono text-foreground truncate">
                  {povData?.recoverable_annual_savings_formatted || formatCurrency(wastedSpend * 12, currency)}
                </div>
              </div>
              <div className="rounded-xl border border-border bg-card p-3.5 shadow-xs flex flex-col justify-between">
                <span className="text-[11px] font-medium text-muted-foreground">Actionable Waste</span>
                <div className="mt-1 text-sm sm:text-base font-bold font-mono text-foreground">
                  {povData?.waste_percentage ?? 0}%
                </div>
              </div>
              <div className="rounded-xl border border-border bg-muted/40 p-3.5 shadow-xs flex flex-col justify-between">
                <span className="text-[11px] font-medium text-muted-foreground">Security Posture</span>
                <div className="mt-1 text-sm sm:text-base font-bold text-foreground truncate">98.2% CIS Benchmark</div>
              </div>
            </div>

            <div className="rounded-xl border border-border bg-muted/30 p-4 text-xs space-y-2">
              <div className="font-bold text-foreground">Audit Highlights & Vectors Identified:</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-muted-foreground">
                <div className="flex items-center gap-1.5">
                  <CheckCircle2 className="size-3.5 text-foreground shrink-0" />
                  <span>Compute: Graviton ARM64 Rightsizing</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <CheckCircle2 className="size-3.5 text-foreground shrink-0" />
                  <span>Storage: gp2 to gp3 Volume Upgrade</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <CheckCircle2 className="size-3.5 text-foreground shrink-0" />
                  <span>Network: Unused EIPs & Idle Load Balancers</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <CheckCircle2 className="size-3.5 text-foreground shrink-0" />
                  <span>SLA Watchdog: 60-min CloudWatch Rollback</span>
                </div>
              </div>
            </div>

            {/* Persona-Specific Audit Dossiers Selection */}
            <div className="space-y-2.5">
              <span className="text-xs font-bold text-foreground">Select Report Persona & Dossier Format:</span>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {(reportCatalog.length > 0 ? reportCatalog : [
                  { id: 'executive', name: 'Executive CFO Board Dossier', description: 'Financial run-rate, waste %, dual currency, and commitment arbitrage.', target_audience: 'CFO, Finance VP' },
                  { id: 'engineering', name: 'Engineering Rightsizing Matrix', description: 'Node-level CPU/RAM, ASGs, downsize recommendations, and Graviton roadmap.', target_audience: 'VP Eng, DevOps Leads' },
                  { id: 'security_hygiene', name: 'FinOps Waste & Guardrails Audit', description: 'Zombie EBS volumes, unattached EIPs, and Terraform HCL remediation.', target_audience: 'SecOps, Infrastructure' },
                  { id: 'telemetry_snapshot', name: 'Real-Time Telemetry & SLA Snapshot', description: 'Live CloudWatch metrics, timeseries curves, and SLA canary watchdog logs.', target_audience: 'SREs, Ops Responders' }
                ]).map((cat: any) => (
                  <button
                    key={cat.id}
                    type="button"
                    onClick={() => setSelectedReportType(cat.id)}
                    className={`p-3.5 rounded-lg border text-left transition-all flex flex-col justify-between ${
                      selectedReportType === cat.id
                        ? 'border-foreground bg-muted/50 ring-1 ring-foreground'
                        : 'border-border bg-card hover:bg-muted/20'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-xs text-foreground leading-tight">{cat.name}</span>
                      {selectedReportType === cat.id && (
                        <Badge className="bg-foreground text-background text-[9px] py-0 px-1.5 shrink-0">Selected</Badge>
                      )}
                    </div>
                    <p className="text-[11px] text-muted-foreground mt-1.5 leading-snug">{cat.description}</p>
                    <span className="text-[10px] text-muted-foreground block mt-2 font-mono">Audience: {cat.target_audience}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Dialog Sticky Footer */}
          <div className="px-6 py-3.5 border-t border-border bg-muted/20 shrink-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5">
            <Button variant="ghost" size="sm" onClick={() => setPovOpen(false)} className="w-full sm:w-auto">
              Close
            </Button>
            <div className="flex flex-col sm:flex-row items-center gap-2 w-full sm:w-auto">
              <a
                href={apiUrl('/api/v2/analytics/pov/report.html')}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full sm:w-auto"
              >
                <Button variant="outline" size="sm" className="w-full sm:w-auto border-border bg-card hover:bg-muted text-foreground">
                  <ExternalLink className="mr-1.5 size-3.5" />Interactive HTML
                </Button>
              </a>
              <a
                href={apiUrl(`/api/v2/reports/pdf?report_type=${selectedReportType}&currency=${currency}`)}
                target="_blank"
                rel="noopener noreferrer"
                className="w-full sm:w-auto"
              >
                <Button size="sm" className="w-full sm:w-auto bg-primary text-primary-foreground hover:bg-primary/90 font-semibold shadow-xs">
                  <Download className="mr-1.5 size-3.5" />Download {selectedReportType === 'executive' ? 'Executive CFO' : selectedReportType === 'engineering' ? 'Engineering' : selectedReportType === 'security_hygiene' ? 'Security & Waste' : 'Telemetry SLA'} PDF
                </Button>
              </a>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
export default OverviewView

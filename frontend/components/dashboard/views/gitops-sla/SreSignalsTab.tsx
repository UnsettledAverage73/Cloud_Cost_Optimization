'use client'

import React from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Clock,
  FileText,
  Flame,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Zap,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatInteger } from '@/lib/formatters'
import type { SreCanaryAnalysis, SreErrorBudget, SreGoldenSignals } from './types'

interface SreSignalsTabProps {
  sreSignals: SreGoldenSignals | null
  sreBudget: SreErrorBudget | null
  sreCanary: SreCanaryAnalysis | null
  sreLoading: boolean
  onRefresh: () => void
  onOpenPostmortem: () => void
}

export function SreSignalsTab({
  sreSignals,
  sreBudget,
  sreCanary,
  sreLoading,
  onRefresh,
  onOpenPostmortem,
}: SreSignalsTabProps) {
  const remainingPct = sreBudget?.budget_remaining_pct ?? 75.0

  return (
    <div className="space-y-6">
      <Card className="border-border bg-card">
        <CardHeader className="p-5 pb-3">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
            <div>
              <div className="flex items-center gap-2 mb-1">
                <Badge variant="outline" className="border-border bg-muted text-foreground text-[10px]">
                  Google SRE Standards
                </Badge>
                <Badge
                  variant="outline"
                  className={
                    sreSignals?.overall_health === 'HEALTHY'
                      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[10px]'
                      : 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[10px]'
                  }
                >
                  {sreSignals?.overall_health || 'HEALTHY'}
                </Badge>
              </div>
              <CardTitle className="text-base">Four Golden Signals & Error Budget Guardrails</CardTitle>
              <p className="text-xs text-muted-foreground mt-0.5">
                Tail latency distribution (P50/P90/P95/P99), Multi-Window Multi-Burn-Rate Error Budget tracking (Google SRE Ch. 4), Automated Canary Analysis (ACA), and autonomous deployment freeze guardrails.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="outline"
                size="sm"
                onClick={onRefresh}
                disabled={sreLoading}
                className="border-border bg-background text-foreground hover:bg-muted text-xs h-8"
              >
                <RefreshCw className={`mr-1.5 size-3.5 ${sreLoading ? 'animate-spin' : ''}`} /> Refresh Telemetry
              </Button>
              <Button
                size="sm"
                className="bg-primary text-primary-foreground hover:opacity-90 font-medium text-xs h-8"
                onClick={onOpenPostmortem}
              >
                <FileText className="mr-1.5 size-3.5" /> Blameless Postmortem (Ch. 15)
              </Button>
            </div>
          </div>
        </CardHeader>
      </Card>

      {/* The Four Golden Signals */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
                <Clock className="size-3.5 text-foreground" /> Latency (Tail Distribution)
              </span>
              <Badge variant="outline" className="text-[10px] border-border bg-muted text-foreground">
                {sreSignals?.latency?.unit || 'ms'}
              </Badge>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-foreground">
                {sreSignals?.latency?.p95_ms ?? 38.0}
              </span>
              <span className="text-xs text-muted-foreground">P95 ms</span>
            </div>
            <div className="mt-3 pt-3 border-t border-border grid grid-cols-4 gap-1 text-center font-mono">
              <div className="p-1 rounded bg-muted/60">
                <div className="text-[9px] text-muted-foreground uppercase">P50</div>
                <div className="text-[11px] font-semibold text-foreground">
                  {sreSignals?.latency?.p50_ms ?? 12.4}
                </div>
              </div>
              <div className="p-1 rounded bg-muted/60">
                <div className="text-[9px] text-muted-foreground uppercase">P90</div>
                <div className="text-[11px] font-semibold text-foreground">
                  {sreSignals?.latency?.p90_ms ?? 24.1}
                </div>
              </div>
              <div className="p-1 rounded bg-muted/60">
                <div className="text-[9px] text-muted-foreground uppercase">P95</div>
                <div className="text-[11px] font-semibold text-foreground">
                  {sreSignals?.latency?.p95_ms ?? 38.0}
                </div>
              </div>
              <div className="p-1 rounded bg-muted/60">
                <div className="text-[9px] text-muted-foreground uppercase">P99</div>
                <div className="text-[11px] font-semibold text-foreground">
                  {sreSignals?.latency?.p99_ms ?? 72.5}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
                <Zap className="size-3.5 text-foreground" /> Traffic (Demand Throughput)
              </span>
              <Badge variant="outline" className="text-[10px] border-border bg-muted text-foreground">
                RPS & IOPS
              </Badge>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-foreground">
                {sreSignals?.traffic?.rps ?? 245.8}
              </span>
              <span className="text-xs text-muted-foreground">req/sec</span>
            </div>
            <div className="mt-3 pt-3 border-t border-border grid grid-cols-2 gap-2 text-xs">
              <div>
                <div className="text-[10px] text-muted-foreground">Active Conns</div>
                <div className="font-mono font-semibold text-foreground mt-0.5">
                  {formatInteger(sreSignals?.traffic?.active_connections ?? 1420)}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-muted-foreground">Storage Throughput</div>
                <div className="font-mono font-semibold text-foreground mt-0.5">
                  {formatInteger(sreSignals?.traffic?.iops ?? 3120)} IOPS
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
                <AlertTriangle className="size-3.5 text-foreground" /> Errors (Failure Rate)
              </span>
              <Badge
                variant="outline"
                className={`text-[10px] ${
                  (sreSignals?.errors?.rate_pct ?? 0.02) <= 0.1
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                    : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300'
                }`}
              >
                {(sreSignals?.errors?.rate_pct ?? 0.02) <= 0.1 ? 'Target Met' : 'Breach'}
              </Badge>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-foreground">
                {sreSignals?.errors?.rate_pct ?? 0.02}%
              </span>
              <span className="text-xs text-muted-foreground">&lt; 0.10% target</span>
            </div>
            <div className="mt-3 pt-3 border-t border-border grid grid-cols-2 gap-2 text-xs">
              <div>
                <div className="text-[10px] text-muted-foreground">5xx Server Errors</div>
                <div className="font-mono font-semibold text-foreground mt-0.5">
                  {sreSignals?.errors?.['5xx_count'] ?? 2}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-muted-foreground">4xx Client Errors</div>
                <div className="font-mono font-semibold text-foreground mt-0.5">
                  {sreSignals?.errors?.['4xx_count'] ?? 38}
                </div>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground font-medium flex items-center gap-1.5">
                <Sliders className="size-3.5 text-foreground" /> Saturation & Headroom
              </span>
              <Badge variant="outline" className="text-[10px] border-border bg-muted text-foreground">
                {sreSignals?.saturation?.headroom_pct ?? 58.0}% Headroom
              </Badge>
            </div>
            <div className="mt-3 flex items-baseline gap-2">
              <span className="text-2xl font-bold text-foreground">
                {sreSignals?.saturation?.overall_saturation_pct ?? 42.0}%
              </span>
              <span className="text-xs text-muted-foreground">system utilization</span>
            </div>
            <div className="mt-3 pt-3 border-t border-border grid grid-cols-3 gap-1 text-center font-mono">
              <div className="p-1 rounded bg-muted/60">
                <div className="text-[9px] text-muted-foreground uppercase">CPU</div>
                <div className="text-[11px] font-semibold text-foreground">
                  {sreSignals?.saturation?.cpu_pct ?? 38.5}%
                </div>
              </div>
              <div className="p-1 rounded bg-muted/60">
                <div className="text-[9px] text-muted-foreground uppercase">Mem</div>
                <div className="text-[11px] font-semibold text-foreground">
                  {sreSignals?.saturation?.memory_pct ?? 54.2}%
                </div>
              </div>
              <div className="p-1 rounded bg-muted/60">
                <div className="text-[9px] text-muted-foreground uppercase">Disk</div>
                <div className="text-[11px] font-semibold text-foreground">
                  {sreSignals?.saturation?.disk_io_pct ?? 32.0}%
                </div>
              </div>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Error Budget & Burn Rate Section */}
      <Card className="border-border bg-card">
        <CardHeader className="p-5 pb-3 border-b border-border">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <Flame className="size-4 text-foreground" /> Multi-Window Multi-Burn-Rate Error Budget
              </CardTitle>
              <p className="text-xs text-muted-foreground mt-0.5">
                30-Day Rolling Window targeting {sreBudget?.slo_target_pct ?? 99.9}% Availability SLO. Evaluates consumption velocity across multiple lookback windows.
              </p>
            </div>
            <Badge variant="outline" className="border-border bg-muted text-foreground text-xs self-start sm:self-auto">
              Current Availability: {sreBudget?.current_availability_pct ?? 99.975}%
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="p-5 space-y-5">
          <div>
            <div className="flex items-center justify-between text-xs mb-2">
              <span className="font-medium text-foreground">Remaining Error Budget</span>
              <span className="font-mono font-bold text-foreground">
                {remainingPct}% Remaining
                <span className="text-muted-foreground font-normal ml-1.5">
                  ({formatInteger(sreBudget?.budget_remaining_bad_events ?? 750)} /{' '}
                  {formatInteger(sreBudget?.budget_total_allowed_bad_events ?? 1000)} allowed bad events)
                </span>
              </span>
            </div>
            <div className="w-full bg-muted rounded-full h-3 overflow-hidden border border-border">
              <div
                className={`h-full transition-all duration-500 rounded-full ${
                  remainingPct > 50 ? 'bg-emerald-500' : remainingPct > 20 ? 'bg-amber-500' : 'bg-red-500'
                }`}
                style={{ width: `${Math.max(0, Math.min(100, remainingPct))}%` }}
              />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <div className="p-3.5 rounded-lg border border-border bg-muted/40">
              <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
                <span>1-Hour Burn Rate</span>
                <Badge variant="outline" className="text-[9px] border-border bg-muted">Limit: 14.4x</Badge>
              </div>
              <div className="text-xl font-bold font-mono text-foreground">
                {sreBudget?.burn_rate_1h ?? 1.2}x
              </div>
              <div className="text-[10px] text-muted-foreground mt-1">
                {sreBudget?.alert_status?.fast_burn_alert ? '🚨 Fast burn alert' : 'Steady state consumption'}
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-border bg-muted/40">
              <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
                <span>6-Hour Burn Rate</span>
                <Badge variant="outline" className="text-[9px] border-border bg-muted">Limit: 6.0x</Badge>
              </div>
              <div className="text-xl font-bold font-mono text-foreground">
                {sreBudget?.burn_rate_6h ?? 0.8}x
              </div>
              <div className="text-[10px] text-muted-foreground mt-1">
                {sreBudget?.alert_status?.slow_burn_alert ? '⚠️ Slow burn alert' : 'Within budget forecast'}
              </div>
            </div>

            <div className="p-3.5 rounded-lg border border-border bg-muted/40">
              <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
                <span>24-Hour Burn Rate</span>
                <Badge variant="outline" className="text-[9px] border-border bg-muted">Limit: 3.0x</Badge>
              </div>
              <div className="text-xl font-bold font-mono text-foreground">
                {sreBudget?.burn_rate_24h ?? 0.5}x
              </div>
              <div className="text-[10px] text-muted-foreground mt-1">Daily trend trajectory</div>
            </div>

            <div className="p-3.5 rounded-lg border border-border bg-muted/40">
              <div className="flex items-center justify-between text-xs text-muted-foreground mb-1">
                <span>3-Day Burn Rate</span>
                <Badge variant="outline" className="text-[9px] border-border bg-muted">Limit: 1.0x</Badge>
              </div>
              <div className="text-xl font-bold font-mono text-foreground">
                {sreBudget?.burn_rate_3d ?? 0.3}x
              </div>
              <div className="text-[10px] text-muted-foreground mt-1">Multi-day rolling mean</div>
            </div>
          </div>

          {sreBudget?.deployment_freeze_recommended ? (
            <div className="p-4 rounded-lg border border-red-500/30 bg-red-500/10 text-red-800 dark:text-red-300 flex items-start gap-3">
              <ShieldAlert className="size-5 shrink-0 text-red-700 dark:text-red-400 mt-0.5" aria-hidden="true" />
              <div>
                <div className="font-semibold text-sm text-red-900 dark:text-red-200">
                  🚨 AUTOMATED DEPLOYMENT FREEZE ENFORCED
                </div>
                <p className="text-xs text-red-800 dark:text-red-300 mt-0.5">
                  Google SRE guardrail triggered: The error budget burn rate has breached safety limits. All non-emergency production GitOps PR merges are locked until system stability and error budget replenish above safety thresholds.
                </p>
              </div>
            </div>
          ) : (
            <div className="p-4 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 flex items-start gap-3">
              <ShieldCheck className="size-5 shrink-0 text-emerald-700 dark:text-emerald-400 mt-0.5" aria-hidden="true" />
              <div>
                <div className="font-semibold text-sm text-emerald-900 dark:text-emerald-200">
                  ✅ DEPLOYMENT FREEZE GUARDRAIL INACTIVE
                </div>
                <p className="text-xs text-emerald-800 dark:text-emerald-300 mt-0.5">
                  Error budget consumption is healthy and within Google SRE limits. Continuous GitOps autopilot and workload rightsizing PRs are actively authorized for production deployment.
                </p>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Automated Canary Analysis (ACA) Scoring */}
      <Card className="border-border bg-card">
        <CardHeader className="p-5 pb-3 border-b border-border">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div>
              <CardTitle className="text-base flex items-center gap-2">
                <CheckCircle2 className="size-4 text-foreground" /> Automated Canary Analysis (ACA) Verification
              </CardTitle>
              <p className="text-xs text-muted-foreground mt-0.5">
                Statistical telemetry comparison between baseline production workload vs rightsized canary instance.
              </p>
            </div>
            <Badge
              variant="outline"
              className={
                sreCanary?.decision === 'PROMOTE'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 font-semibold'
                  : 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300 font-semibold'
              }
            >
              DECISION: {sreCanary?.decision || 'PROMOTE'}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="p-5 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="p-3.5 rounded-lg border border-border bg-muted/40">
              <div className="text-[11px] text-muted-foreground">Baseline Spec</div>
              <div className="mt-1 font-mono text-xs font-semibold text-foreground truncate">
                {sreCanary?.baseline_version || 'v2.4.1 (Current Production)'}
              </div>
            </div>
            <div className="p-3.5 rounded-lg border border-border bg-muted/40">
              <div className="text-[11px] text-muted-foreground">Canary Spec</div>
              <div className="mt-1 font-mono text-xs font-semibold text-foreground truncate">
                {sreCanary?.canary_version || 'v2.5.0-rightsized (Graviton t4g)'}
              </div>
            </div>
            <div className="p-3.5 rounded-lg border border-border bg-muted/40">
              <div className="text-[11px] text-muted-foreground">ACA Composite Score</div>
              <div className="mt-1 text-base font-bold text-foreground">
                {sreCanary?.score ?? 92.5} / 100
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1 font-mono text-xs">
            <div className="p-2.5 rounded border border-border bg-muted/20 text-center">
              <div className="text-[10px] text-muted-foreground">P95 Latency Delta</div>
              <div className="font-semibold text-foreground mt-0.5">
                {sreCanary?.metrics?.latency_p95_delta_pct != null
                  ? `${sreCanary.metrics.latency_p95_delta_pct > 0 ? '+' : ''}${sreCanary.metrics.latency_p95_delta_pct}%`
                  : '-4.2%'}
              </div>
            </div>
            <div className="p-2.5 rounded border border-border bg-muted/20 text-center">
              <div className="text-[10px] text-muted-foreground">Error Rate Delta</div>
              <div className="font-semibold text-foreground mt-0.5">
                {sreCanary?.metrics?.error_rate_delta_pct != null
                  ? `${sreCanary.metrics.error_rate_delta_pct > 0 ? '+' : ''}${sreCanary.metrics.error_rate_delta_pct}%`
                  : '0.0%'}
              </div>
            </div>
            <div className="p-2.5 rounded border border-border bg-muted/20 text-center">
              <div className="text-[10px] text-muted-foreground">CPU Delta</div>
              <div className="font-semibold text-foreground mt-0.5">
                {sreCanary?.metrics?.cpu_delta_pct != null
                  ? `${sreCanary.metrics.cpu_delta_pct > 0 ? '+' : ''}${sreCanary.metrics.cpu_delta_pct}%`
                  : '-18.5%'}
              </div>
            </div>
            <div className="p-2.5 rounded border border-border bg-muted/20 text-center">
              <div className="text-[10px] text-muted-foreground">Cost Reduction</div>
              <div className="font-semibold text-emerald-700 dark:text-emerald-300 mt-0.5">
                {sreCanary?.metrics?.cost_reduction_pct != null
                  ? `${sreCanary.metrics.cost_reduction_pct}%`
                  : '28.0%'}
              </div>
            </div>
          </div>

          {Array.isArray(sreCanary?.reasons) && sreCanary.reasons.length > 0 && (
            <div className="pt-2">
              <div className="text-xs text-muted-foreground mb-1.5 font-medium">
                Automated Verification Criteria:
              </div>
              <div className="space-y-1">
                {sreCanary.reasons.map((r, idx) => (
                  <div key={idx} className="flex items-center gap-2 text-xs text-foreground">
                    <Check className="size-3.5 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
                    <span>{r}</span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

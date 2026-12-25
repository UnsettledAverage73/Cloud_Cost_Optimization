'use client'

import React from 'react'
import { Activity, Loader2, RotateCcw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import type { EvalFeedback, RollbackPrPackage, SlaWatch } from './types'

interface WatchdogTabProps {
  watches: SlaWatch[]
  loading: boolean
  evaluatingId: string | null
  evalFeedback: EvalFeedback | null
  onEvaluate: (watchId: string) => void
  onSelectRollbackPackage: (pkg: RollbackPrPackage) => void
  onSelectRollbackWatch: (watch: SlaWatch) => void
}

export function WatchdogTab({
  watches,
  loading,
  evaluatingId,
  evalFeedback,
  onEvaluate,
  onSelectRollbackPackage,
  onSelectRollbackWatch,
}: WatchdogTabProps) {
  return (
    <Card className="border-border bg-card">
      <CardHeader>
        <div>
          <CardTitle className="text-base">CloudWatch Post-Remediation Telemetry Watchdog</CardTitle>
          <p className="text-xs text-muted-foreground mt-1">
            Every automated remediation enters a 60-minute evaluation period. If P95 latency increases &gt;15%, CloudPulse generates an autonomous git revert PR.
          </p>
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div
            role="status"
            aria-busy="true"
            className="py-12 text-center text-xs text-muted-foreground flex items-center justify-center gap-2"
          >
            <Loader2 className="size-4 animate-spin text-foreground" aria-hidden="true" /> Loading active SLA watches...
          </div>
        ) : watches.length === 0 ? (
          <div className="py-12 text-center text-xs text-muted-foreground">
            No active SLA watches. Remediate or downsize an instance to launch a 60-minute watchdog.
          </div>
        ) : (
          <div className="space-y-4">
            {evalFeedback && (
              <div
                role="status"
                aria-live="polite"
                className={`p-3 rounded-lg text-xs border ${
                  evalFeedback.type === 'success'
                    ? 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 border-emerald-500/30'
                    : evalFeedback.type === 'warning'
                    ? 'bg-amber-500/10 text-amber-800 dark:text-amber-300 border-amber-500/30'
                    : 'bg-red-500/10 text-red-800 dark:text-red-300 border-red-500/30'
                }`}
              >
                {evalFeedback.message}
              </div>
            )}

            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-border hover:bg-transparent">
                    <TableHead className="text-xs">Resource ID</TableHead>
                    <TableHead className="text-xs">Remediation</TableHead>
                    <TableHead className="text-xs">Config Transition</TableHead>
                    <TableHead className="text-xs text-right">Baseline P95</TableHead>
                    <TableHead className="text-xs text-right">Observed P95</TableHead>
                    <TableHead className="text-xs text-right">Error Rate</TableHead>
                    <TableHead className="text-xs text-center">Status</TableHead>
                    <TableHead className="text-xs text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {watches.map((w) => {
                    const isBreached = w.status === 'ROLLED_BACK' || w.sla_breached
                    const latencyDiffPct =
                      w.baseline_metrics?.p95_latency_ms && w.current_metrics?.p95_latency_ms
                        ? (
                            ((w.current_metrics.p95_latency_ms - w.baseline_metrics.p95_latency_ms) /
                              w.baseline_metrics.p95_latency_ms) *
                            100
                          ).toFixed(1)
                        : '0.0'
                    return (
                      <TableRow key={w.watch_id} className="border-border hover:bg-muted/50">
                        <TableCell className="font-mono text-xs font-semibold text-foreground">
                          {w.resource_id}
                          <div className="text-[10px] text-muted-foreground font-sans">{w.watch_id}</div>
                        </TableCell>
                        <TableCell className="text-xs capitalize">
                          <Badge variant="outline" className="border-border bg-muted text-foreground text-[11px]">
                            {w.remediation_action?.replace('_', ' ')}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-xs font-mono text-muted-foreground">
                          <span className="text-muted-foreground">{w.previous_config?.instance_type || 'original'}</span>
                          <span className="mx-1 text-foreground">→</span>
                          <span className="text-foreground font-semibold">{w.applied_config?.instance_type || 'optimized'}</span>
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs text-muted-foreground">
                          {w.baseline_metrics?.p95_latency_ms ? `${w.baseline_metrics.p95_latency_ms} ms` : 'N/A'}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs font-medium text-foreground">
                          <span>
                            {w.current_metrics?.p95_latency_ms ? `${w.current_metrics.p95_latency_ms} ms` : 'N/A'}
                          </span>
                          {latencyDiffPct !== '0.0' && (
                            <span className="ml-1 text-[10px] text-muted-foreground">
                              ({Number(latencyDiffPct) > 0 ? `+${latencyDiffPct}%` : `${latencyDiffPct}%`})
                            </span>
                          )}
                        </TableCell>
                        <TableCell className="text-right font-mono text-xs text-muted-foreground">
                          {w.current_metrics?.error_rate_pct != null ? `${w.current_metrics.error_rate_pct}%` : '0.0%'}
                        </TableCell>
                        <TableCell className="text-center">
                          <Badge
                            variant="outline"
                            className={
                              isBreached
                                ? 'border-border bg-muted text-muted-foreground line-through'
                                : 'border-border bg-muted text-foreground'
                            }
                          >
                            {isBreached ? 'ROLLED BACK' : w.status || 'MONITORING'}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right">
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              variant="outline"
                              size="sm"
                              className="h-7 text-[11px] border-border bg-background text-foreground hover:bg-muted"
                              disabled={evaluatingId === w.watch_id}
                              onClick={() => onEvaluate(w.watch_id)}
                            >
                              {evaluatingId === w.watch_id ? (
                                <Loader2 className="mr-1 size-3 animate-spin" />
                              ) : (
                                <Activity className="mr-1 size-3 text-foreground" />
                              )}
                              Evaluate
                            </Button>
                            {w.rollback_pr ? (
                              <Button
                                size="sm"
                                className="h-7 text-[11px] bg-primary text-primary-foreground hover:opacity-90 font-medium"
                                onClick={() => {
                                  if (w.rollback_pr) onSelectRollbackPackage(w.rollback_pr)
                                }}
                              >
                                <RotateCcw className="mr-1 size-3" /> Revert PR
                              </Button>
                            ) : (
                              <Button
                                variant="outline"
                                size="sm"
                                className="h-7 text-[11px] border-border bg-background text-foreground hover:bg-muted"
                                onClick={() => onSelectRollbackWatch(w)}
                              >
                                <RotateCcw className="mr-1 size-3" /> Rollback
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    )
                  })}
                </TableBody>
              </Table>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

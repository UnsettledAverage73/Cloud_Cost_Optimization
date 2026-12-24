'use client'

import React from 'react'
import { ChevronDown, ChevronRight, Loader2, RefreshCw, Server } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { formatCurrency } from '@/lib/formatters'
import type { Currency } from '@/types/dashboard'
import type { CurSyncResult, WorkloadTree } from './types'

interface WorkloadsTabProps {
  currency: Currency
  workloadTree: WorkloadTree | null
  expandedTeams: Record<string, boolean>
  onToggleTeam: (key: string) => void
  curSyncing: boolean
  curSyncResult: CurSyncResult | null
  onDismissCurSyncResult: () => void
  onSyncCur: () => void
}

export function WorkloadsTab({
  currency,
  workloadTree,
  expandedTeams,
  onToggleTeam,
  curSyncing,
  curSyncResult,
  onDismissCurSyncResult,
  onSyncCur,
}: WorkloadsTabProps) {
  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4 rounded-lg border border-border bg-card">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Zero-API AWS CUR 2.0 Parquet Lakehouse</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Ingest 50,000+ instances directly from S3 billing exports via DuckDB in &lt;15ms with 0 AWS rate-limits.
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          className="border-border text-foreground hover:bg-muted text-xs font-medium"
          onClick={onSyncCur}
          disabled={curSyncing}
        >
          {curSyncing ? (
            <Loader2 className="size-3.5 animate-spin mr-1.5" />
          ) : (
            <RefreshCw className="size-3.5 mr-1.5" />
          )}
          {curSyncing ? 'Ingesting Parquet...' : 'Sync AWS CUR 2.0 Parquet'}
        </Button>
      </div>

      {curSyncResult && (
        <div className="rounded-lg border border-border bg-muted p-3 text-xs text-foreground flex items-center justify-between">
          <span>
            ⚡ DuckDB Lakehouse ingested <b>{curSyncResult.records_ingested}</b> FOCUS billing records in{' '}
            <b>{curSyncResult.ingestion_latency_ms}ms</b> with zero AWS API calls!
          </span>
          <Button variant="ghost" size="sm" className="h-6 text-[11px]" onClick={onDismissCurSyncResult}>
            Dismiss
          </Button>
        </div>
      )}

      <div className="space-y-3">
        {workloadTree?.accounts?.map((acc) => (
          <Card key={acc.account_id} className="border-border bg-card">
            <CardHeader className="p-4 pb-2 border-b border-border/40">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Server className="size-4 text-foreground" />
                  <span className="font-semibold text-sm text-foreground">{acc.account_name}</span>
                  <span className="font-mono text-xs text-muted-foreground">({acc.account_id})</span>
                </div>
                <div className="flex items-center gap-4 text-xs">
                  <span>
                    Total Spend: <b>{formatCurrency(acc.total_spend, currency)}/mo</b>
                  </span>
                  <span className="text-muted-foreground">
                    Potential Waste: <b>{formatCurrency(acc.potential_savings, currency)}/mo</b>
                  </span>
                  <Badge variant="outline" className="text-[11px] border-border">
                    {acc.node_count} Instances
                  </Badge>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-4 pt-3 space-y-3">
              {acc.teams?.map((tm) => {
                const key = `${acc.account_id}-${tm.team_name}`
                const isExpanded = !!expandedTeams[key]
                return (
                  <div key={tm.team_name} className="border border-border/60 rounded-md p-3 bg-background">
                    <button
                      type="button"
                      aria-expanded={isExpanded}
                      className="w-full flex items-center justify-between cursor-pointer select-none text-left"
                      onClick={() => onToggleTeam(key)}
                    >
                      <div className="flex items-center gap-2">
                        {isExpanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                        <span className="font-semibold text-xs text-foreground">Team: {tm.team_name}</span>
                        <Badge variant="outline" className="text-[10px] border-border py-0">
                          {tm.node_count} nodes
                        </Badge>
                      </div>
                      <div className="flex items-center gap-4 text-xs">
                        <span>
                          Monthly: <b>{formatCurrency(tm.total_spend, currency)}</b>
                        </span>
                        <span className="text-muted-foreground">
                          Recoverable: <b>+{formatCurrency(tm.potential_savings, currency)}</b>
                        </span>
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="mt-3 pl-4 border-l-2 border-border space-y-2">
                        {tm.workloads?.map((wl) => (
                          <div
                            key={wl.workload_name}
                            className="p-2.5 rounded bg-muted/40 text-xs flex items-center justify-between"
                          >
                            <div>
                              <div className="flex items-center gap-2">
                                <span className="font-medium text-foreground">{wl.workload_name}</span>
                                <Badge variant="outline" className="text-[10px] py-0 border-border uppercase">
                                  {wl.environment}
                                </Badge>
                                {wl.idle_nodes_count > 0 && (
                                  <Badge variant="outline" className="text-[10px] py-0 border-border text-foreground">
                                    ⚠️ {wl.idle_nodes_count} Idle Nodes
                                  </Badge>
                                )}
                              </div>
                              <p className="text-[11px] text-muted-foreground mt-0.5">
                                Avg CPU: {wl.avg_cpu_utilization}% · {wl.node_count} instances in workload fleet
                              </p>
                            </div>
                            <div className="text-right">
                              <div>
                                <b>{formatCurrency(wl.total_spend, currency)}/mo</b>
                              </div>
                              <div className="text-[11px] text-muted-foreground">
                                Save +{formatCurrency(wl.potential_savings, currency)}
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )
              })}
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  )
}

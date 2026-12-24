'use client'

import React from 'react'
import { Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { EnvironmentPolicy, PolicyWaveExecution, RdsRestartAlert } from './types'

interface PoliciesTabProps {
  rdsAlerts: RdsRestartAlert[]
  envPolicies: EnvironmentPolicy[]
  waves: PolicyWaveExecution[]
  onCreatePolicy: () => void
  onExecuteWave: (policy: EnvironmentPolicy) => void
}

export function PoliciesTab({
  rdsAlerts,
  envPolicies,
  waves,
  onCreatePolicy,
  onExecuteWave,
}: PoliciesTabProps) {
  return (
    <div className="space-y-4">
      {rdsAlerts.length > 0 && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-foreground">
          <div className="font-semibold mb-1">RDS 7-Day Auto-Restart Guard ({rdsAlerts.length} DBs)</div>
          {rdsAlerts.map((al) => (
            <div key={al.db_instance_identifier} className="font-mono text-[11px] text-muted-foreground">
              {al.db_instance_identifier} — stopped {al.stopped_elapsed_days}d ago ({al.reason})
            </div>
          ))}
        </div>
      )}

      <Card className="border-white/8 bg-card/70 backdrop-blur">
        <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2">
          <CardTitle className="text-base font-medium">
            Tag-Based Environment Policies (VMs, RDS, ASG, ECS, K8s)
          </CardTitle>
          <Button size="sm" onClick={onCreatePolicy}>
            <Plus className="size-3.5 mr-1.5" />
            Add Non-Prod Policy
          </Button>
        </CardHeader>
        <CardContent className="space-y-3">
          {envPolicies.length === 0 ? (
            <p className="text-xs text-muted-foreground py-4">
              No environment policies defined yet. Create a tag-based policy to stop non-production VMs, databases, and clusters outside working hours.
            </p>
          ) : (
            envPolicies.map((pol) => (
              <div
                key={pol.id}
                className="rounded-lg border border-border bg-muted/30 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold text-foreground">{pol.name}</span>
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {pol.start_time}–{pol.stop_time} ({pol.timezone})
                    </Badge>
                    {pol.savings_estimate?.estimated_compute_savings_pct !== undefined && (
                      <Badge
                        variant="outline"
                        className="border-emerald-500/30 text-emerald-600 dark:text-emerald-400 font-mono text-[10px]"
                      >
                        ~{pol.savings_estimate.estimated_compute_savings_pct}% Off-Hours Savings
                      </Badge>
                    )}
                  </div>
                  <div className="text-muted-foreground font-mono text-[11px]">
                    Targets: {(pol.resource_types || []).join(', ')}
                  </div>
                </div>
                <Button size="sm" variant="outline" onClick={() => onExecuteWave(pol)}>
                  Dry-Run Stop Wave
                </Button>
              </div>
            ))
          )}

          {waves.length > 0 && (
            <div className="pt-3 border-t border-border space-y-1.5">
              <div className="text-xs font-semibold text-foreground">Recent Wave Executions</div>
              {waves.slice(0, 5).map((w) => (
                <div key={w.id} className="flex items-center justify-between text-[11px] font-mono text-muted-foreground">
                  <span>
                    {w.direction} · {w.policy_name || w.policy_id}
                  </span>
                  <Badge variant="outline" className="text-[10px]">
                    {w.status}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

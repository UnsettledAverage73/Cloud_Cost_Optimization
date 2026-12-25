'use client'

import React, { useState } from 'react'
import { CalendarClock, Power, Zap } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import type { ComputeNode } from '@/types/dashboard'
import type { StrategyArtifact, TurnOnStrategy, WakeupLease } from './types'

interface TurnOnTabProps {
  nodes?: ComputeNode[]
  wakeEnv: string
  onWakeEnvChange: (value: string) => void
  wakeTtlMinutes: number
  onWakeTtlChange: (value: number) => void
  waking: boolean
  onWakeOnDemand: () => void
  onStartInstance?: (instanceId: string, ttlMinutes?: number, region?: string) => void
  onEnableAutoTurnOn?: (instanceId: string) => void
  turnOnStrategies: TurnOnStrategy[]
  onGenerateTemplate: (strategyId: string) => void
  selectedStrategyArtifact: StrategyArtifact | null
  onCloseArtifact: () => void
  wakeups: WakeupLease[]
  onSleepWakeup: (wakeupId: string) => void
}

export function TurnOnTab({
  nodes = [],
  wakeEnv,
  onWakeEnvChange,
  wakeTtlMinutes,
  onWakeTtlChange,
  waking,
  onWakeOnDemand,
  onStartInstance,
  onEnableAutoTurnOn,
  turnOnStrategies,
  onGenerateTemplate,
  selectedStrategyArtifact,
  onCloseArtifact,
  wakeups,
  onSleepWakeup,
}: TurnOnTabProps) {
  const defaultTarget = nodes.find((n) => n.state === 'stopped')?.instance_id || nodes[0]?.instance_id || ''
  const [selectedInstanceId, setSelectedInstanceId] = useState(defaultTarget)
  const effectiveId = selectedInstanceId || defaultTarget
  const matchedNode = nodes.find((n) => n.instance_id === effectiveId)

  return (
    <div className="space-y-4">
      <Card className="border-border bg-card">
        <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base font-semibold">Instance Turn-On & Auto Turn-On Controls</CardTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              Start any stopped EC2 instance immediately, wake with an auto-shutdown TTL, or enable weekday morning auto turn-on.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Target EC2 instance"
              value={effectiveId}
              onChange={(e) => setSelectedInstanceId(e.target.value)}
              className="h-8 rounded-md border border-border bg-background px-2.5 text-xs font-mono text-foreground"
            >
              {nodes.length === 0 ? (
                <option value="">No EC2 instances loaded</option>
              ) : (
                nodes.map((n) => (
                  <option key={n.instance_id} value={n.instance_id}>
                    {n.name ? `${n.name} (${n.instance_id})` : n.instance_id} [{n.state}]
                  </option>
                ))
              )}
            </select>
            {onStartInstance && (
              <>
                <Button
                  size="sm"
                  disabled={waking || !effectiveId}
                  onClick={() => onStartInstance(effectiveId, 0, matchedNode?.region)}
                  className="bg-emerald-600 text-white hover:bg-emerald-700"
                >
                  <Power className="size-3.5 mr-1.5" />
                  {waking ? 'Starting...' : 'Turn On Now'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={waking || !effectiveId}
                  onClick={() => onStartInstance(effectiveId, wakeTtlMinutes, matchedNode?.region)}
                >
                  <Zap className="size-3.5 mr-1.5" />
                  Wake ({wakeTtlMinutes}m TTL)
                </Button>
              </>
            )}
            {onEnableAutoTurnOn && (
              <Button
                size="sm"
                variant="outline"
                disabled={!effectiveId}
                onClick={() => onEnableAutoTurnOn(effectiveId)}
                title="Create automated weekday 08:00 turn-on / 20:00 shutdown schedule with 15m pre-warm"
              >
                <CalendarClock className="size-3.5 mr-1.5" />
                Auto Turn-On (08:00)
              </Button>
            )}
          </div>
        </CardHeader>
      </Card>

      <Card className="border-border bg-card">
        <CardHeader className="pb-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <CardTitle className="text-base font-semibold">Priority Auto Turn-On Automation</CardTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              Prioritises automated DB-before-app startup alongside scheduled shutdowns for zero manual friction.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              value={wakeEnv}
              onChange={(e) => onWakeEnvChange(e.target.value)}
              placeholder="env (dev/staging)"
              className="w-32 h-8 text-xs font-mono"
            />
            <Input
              type="number"
              min={15}
              max={1440}
              value={wakeTtlMinutes}
              onChange={(e) => onWakeTtlChange(Number(e.target.value) || 120)}
              className="w-24 h-8 text-xs font-mono"
              title="Auto-shutdown TTL (minutes)"
            />
            <Button size="sm" disabled={waking} onClick={onWakeOnDemand}>
              <Zap className="size-3.5 mr-1.5" />
              {waking ? 'Waking...' : 'Wake On-Demand (+TTL)'}
            </Button>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {turnOnStrategies.map((st) => (
              <div
                key={st.id}
                className="rounded-lg border border-border bg-muted/30 p-3.5 flex flex-col justify-between gap-2 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-foreground">{st.name}</span>
                    <Badge variant="outline" className="text-[10px] font-mono">
                      {st.decoupled_from_backend ? 'Decoupled' : 'API / Slack'}
                    </Badge>
                  </div>
                  <p className="text-muted-foreground">{st.tagline}</p>
                  <div className="text-[11px] font-mono text-muted-foreground pt-1">
                    Idle Cost: <span className="text-foreground">{st.idle_cost}</span> · {st.max_savings_profile}
                  </div>
                </div>
                <div className="flex justify-end pt-2 border-t border-border/60">
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 text-xs"
                    onClick={() => onGenerateTemplate(st.id)}
                  >
                    Generate Template
                  </Button>
                </div>
              </div>
            ))}
          </div>

          {selectedStrategyArtifact && (
            <div className="rounded-lg border border-border bg-muted/40 p-3.5 space-y-2 text-xs">
              <div className="flex items-center justify-between text-foreground">
                <span className="font-semibold">
                  Generated Blueprint: {selectedStrategyArtifact.strategy?.name}
                </span>
                <Button size="sm" variant="ghost" className="h-6 text-[11px] text-muted-foreground hover:text-foreground" onClick={onCloseArtifact}>
                  Close
                </Button>
              </div>
              {Object.entries(selectedStrategyArtifact.artifacts || {}).map(([name, content]) => (
                <div key={name} className="space-y-1">
                  <div className="text-[10px] font-mono text-muted-foreground uppercase font-semibold">{name}</div>
                  <pre className="max-h-56 overflow-auto rounded border border-border bg-background p-2.5 font-mono text-[11px] text-foreground">
                    {String(content)}
                  </pre>
                </div>
              ))}
            </div>
          )}

          {wakeups.length > 0 && (
            <div className="pt-3 border-t border-border space-y-2">
              <div className="text-xs font-semibold text-foreground">
                On-Demand Wake-Up Leases & Auto-Shutdown Timers
              </div>
              {wakeups.slice(0, 6).map((wk) => (
                <div
                  key={wk.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded border border-border bg-muted/20 p-2 text-[11px] font-mono"
                >
                  <span>
                    {wk.environment || (wk.resource_ids || []).join(', ')} · {wk.requested_by} ·{' '}
                    {wk.status === 'ACTIVE'
                      ? `auto-stops in ${Math.floor((wk.remaining_seconds || 0) / 60)}m`
                      : wk.status}
                  </span>
                  <div className="flex items-center gap-2">
                    <Badge variant="outline" className="text-[10px]">
                      {wk.status}
                    </Badge>
                    {wk.status === 'ACTIVE' && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-6 text-[10px]"
                        onClick={() => onSleepWakeup(wk.id)}
                      >
                        Sleep Now
                      </Button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  )
}

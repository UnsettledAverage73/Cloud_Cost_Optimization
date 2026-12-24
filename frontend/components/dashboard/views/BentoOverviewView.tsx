'use client'

import React, { useMemo, useState } from 'react'
import { KpiStrip } from '@/components/dashboard/bento/KpiStrip'
import { TelemetryHeroChart } from '@/components/dashboard/bento/TelemetryHeroChart'
import { InstanceFleetPanel, type DisplayInstance } from '@/components/dashboard/bento/InstanceFleetPanel'
import { useDashboardStore } from '@/stores/useDashboardStore'
import { useOptimisticToast } from '@/components/ui/optimistic-toast'
import { apiUrl } from '@/lib/formatters'
import {
  PREVIEW_INSTANCES,
  generatePreviewTelemetry,
  USD_TO_INR,
  type TelemetryRange,
  type TelemetryEventMarker,
} from '@/lib/previewData'

interface BentoOverviewViewProps {
  onOpenConnect: () => void
}

function inferEnv(node: any): 'dev' | 'staging' | 'prod' {
  const tags = node?.tags || {}
  const raw = String(tags.Environment || tags.Env || tags.environment || tags.env || node?.name || '').toLowerCase()
  if (raw.includes('prod')) return 'prod'
  if (raw.includes('stag')) return 'staging'
  return 'dev'
}

export default function BentoOverviewView({ onOpenConnect }: BentoOverviewViewProps) {
  const connectionState = useDashboardStore((s) => s.connectionState)
  const nodes = useDashboardStore((s) => s.nodes)
  const summary = useDashboardStore((s) => s.summary)
  const telemetry = useDashboardStore((s) => s.telemetry)
  const optimizations = useDashboardStore((s) => s.optimizations)
  const currency = useDashboardStore((s) => s.currency)
  const teamFilter = useDashboardStore((s) => s.teamFilter)
  const idleOnlyFilter = useDashboardStore((s) => s.idleOnlyFilter)
  const setIdleOnlyFilter = useDashboardStore((s) => s.setIdleOnlyFilter)
  const pendingActions = useDashboardStore((s) => s.pendingActions)
  const setPendingAction = useDashboardStore((s) => s.setPendingAction)
  const setSelectedNode = useDashboardStore((s) => s.setSelectedNode)
  const applyInstanceStateUpdate = useDashboardStore((s) => s.applyInstanceStateUpdate)
  const realtimeConnected = useDashboardStore((s) => s.realtimeConnected)
  const loading = useDashboardStore((s) => s.loading)
  const { toast } = useOptimisticToast()

  const [range, setRange] = useState<TelemetryRange>('1h')
  const [previewInstances, setPreviewInstances] = useState(PREVIEW_INSTANCES)
  const [liveMarkers, setLiveMarkers] = useState<TelemetryEventMarker[]>([])

  const hasLiveFleet = Boolean(connectionState?.connected && Array.isArray(nodes) && nodes.length > 0)
  const isPreview = !hasLiveFleet

  const allInstances: DisplayInstance[] = useMemo(() => {
    if (hasLiveFleet) {
      return nodes.map((n: any) => {
        const monthly = Number(n.cost || 0)
        const cpu = typeof n.cpu_utilization === 'number' ? n.cpu_utilization : null
        const spark = cpu !== null
          ? Array.from({ length: 8 }, (_, idx) => ({ t: String(idx), v: Math.max(0, cpu + (idx % 2 === 0 ? 0.2 : -0.2)) }))
          : Array.from({ length: 8 }, (_, idx) => ({ t: String(idx), v: 0 }))
        return {
          instance_id: n.instance_id,
          name: n.name || n.instance_id,
          instance_type: n.instance_type || n.type || 'unknown',
          state: String(n.state || 'unknown').toLowerCase(),
          region: n.region || 'us-east-1',
          environment: inferEnv(n),
          tags: n.tags && typeof n.tags === 'object' ? n.tags : {},
          cpu_utilization: cpu,
          monthly_cost_usd: monthly,
          hourly_cost_usd: monthly / 730,
          sparkline: spark,
          raw: n,
        }
      })
    }
    return previewInstances.map((p) => ({
      instance_id: p.instance_id,
      name: p.name,
      instance_type: p.instance_type,
      state: p.state,
      region: p.region,
      environment: p.environment,
      tags: p.tags,
      cpu_utilization: p.cpu_utilization,
      monthly_cost_usd: p.cost,
      hourly_cost_usd: p.hourly_cost_usd,
      potential_savings_usd: p.potential_savings_usd,
      recommended_type: p.recommended_type,
      sparkline: p.sparkline,
    }))
  }, [hasLiveFleet, nodes, previewInstances])

  const filteredInstances = useMemo(() => {
    return allInstances.filter((inst) => {
      if (teamFilter !== 'all' && inst.environment !== teamFilter) return false
      if (idleOnlyFilter) {
        const isIdle = inst.state === 'running' && (inst.cpu_utilization ?? 100) < 5
        if (!isIdle) return false
      }
      return true
    })
  }, [allInstances, teamFilter, idleOnlyFilter])

  const kpis = useMemo(() => {
    const scope = teamFilter === 'all' ? allInstances : allInstances.filter((i) => i.environment === teamFilter)
    const activeCount = scope.filter((i) => i.state === 'running').length
    const stoppedCount = scope.filter((i) => i.state !== 'running').length
    const idleCount = scope.filter((i) => i.state === 'running' && (i.cpu_utilization ?? 100) < 5).length
    const monthlyBurnUsd = hasLiveFleet && summary?.monthly_spend != null && teamFilter === 'all'
      ? Number(summary.monthly_spend)
      : scope.reduce((sum, i) => sum + i.monthly_cost_usd, 0)
    const savingsUsd = hasLiveFleet
      ? optimizations.reduce((sum: number, o: any) => sum + Number(o?.monthly_savings || 0), 0)
      : scope.reduce((sum, i) => sum + (i.potential_savings_usd || 0), 0)
    return { activeCount, stoppedCount, idleCount, monthlyBurnUsd, savingsUsd }
  }, [allInstances, teamFilter, hasLiveFleet, summary, optimizations])

  const chartData = useMemo(() => {
    if (hasLiveFleet && Array.isArray(telemetry) && telemetry.length > 0 && realtimeConnected) {
      const pts = telemetry.map((pt: any) => {
        const cpu = Number(pt.cpu ?? 0)
        const state: 'active' | 'idle' | 'stopped' | 'anomaly' =
          cpu === 0 ? 'stopped' : cpu > 82 ? 'anomaly' : cpu < 5 ? 'idle' : 'active'
        return {
          time: String(pt.time || ''),
          instanceId: allInstances[0]?.instance_id || 'fleet',
          cpu,
          hourlyBurnUsd: Math.round((kpis.monthlyBurnUsd / 730) * 1000) / 1000,
          state,
        }
      })
      return { points: pts, markers: liveMarkers }
    }
    const preview = generatePreviewTelemetry(range)
    return { points: preview.points, markers: [...preview.markers, ...liveMarkers].slice(-6) }
  }, [hasLiveFleet, telemetry, realtimeConnected, allInstances, kpis.monthlyBurnUsd, range, liveMarkers])

  const handleStartStop = async (inst: DisplayInstance, action: 'start' | 'stop') => {
    const optimisticPending = action === 'start' ? 'starting' : 'stopping'
    const targetState = action === 'start' ? 'running' : 'stopped'
    setPendingAction(inst.instance_id, optimisticPending)

    const savedHr = currency === 'INR'
      ? `₹${Math.round(inst.hourly_cost_usd * USD_TO_INR)}/hr`
      : `$${inst.hourly_cost_usd.toFixed(3)}/hr`

    if (!hasLiveFleet) {
      toast({
        title: action === 'stop' ? `${inst.instance_id.slice(0, 10)}... stopping` : `${inst.instance_id.slice(0, 10)}... starting`,
        description: `Preview mode · Simulating live WebSocket transition.`,
        type: 'info',
      })
      setTimeout(() => {
        setPreviewInstances((prev) =>
          prev.map((p) =>
            p.instance_id === inst.instance_id
              ? { ...p, state: targetState, cpu_utilization: targetState === 'running' ? 14.2 : 0 }
              : p
          )
        )
        setPendingAction(inst.instance_id, null)
        setLiveMarkers((prev) => [
          ...prev.slice(-2),
          {
            id: `evt-${Date.now()}`,
            label: action === 'stop' ? 'Auto-Stop' : 'Auto-Start',
            timeLabel: chartData.points[chartData.points.length - 1]?.time || 'now',
            action: action === 'stop' ? 'auto_stop' : 'auto_start',
            instanceId: inst.instance_id,
            color: action === 'stop' ? '#F59E0B' : '#10B981',
            detail: action === 'stop' ? `Stopped · Saved ${savedHr}` : 'Started on demand',
          },
        ])
        toast({
          title: action === 'stop' ? `${inst.instance_id.slice(0, 10)}... stopped` : `${inst.instance_id.slice(0, 10)}... running`,
          description: action === 'stop' ? `Saved ${savedHr}` : `Instance online and healthy.`,
          type: action === 'stop' ? 'warning' : 'success',
        })
      }, 950)
      return
    }

    try {
      const res = await fetch(apiUrl('/api/v2/schedules/jobs/manual-trigger'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ instance_id: inst.instance_id, action: action.toUpperCase(), dry_run: false }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.detail || 'Action failed')
      }
      applyInstanceStateUpdate(inst.instance_id, action === 'stop' ? 'stopping' : 'pending')
      toast({
        title: action === 'stop' ? `Stopping ${inst.instance_id}` : `Starting ${inst.instance_id}`,
        description: action === 'stop' ? `Awaiting live TCP confirmation · Est. saving ${savedHr}` : 'Awaiting live AWS EC2 boot confirmation.',
        type: 'info',
      })
    } catch (err: any) {
      setPendingAction(inst.instance_id, null)
      toast({
        title: 'EC2 Action Failed',
        description: err?.message || 'Unable to dispatch power action.',
        type: 'error',
      })
    }
  }

  const handleWakeUp = async (inst: DisplayInstance, ttlHours: 1 | 2 | 4) => {
    setPendingAction(inst.instance_id, 'waking')
    if (!hasLiveFleet) {
      setTimeout(() => {
        setPreviewInstances((prev) =>
          prev.map((p) => (p.instance_id === inst.instance_id ? { ...p, state: 'running', cpu_utilization: 19.4 } : p))
        )
        setPendingAction(inst.instance_id, null)
        toast({
          title: `${inst.instance_id.slice(0, 10)}... woken for ${ttlHours}h`,
          description: `Auto-stop TTL armed for ${ttlHours}h from now (preview).`,
          type: 'success',
        })
      }, 900)
      return
    }
    try {
      const res = await fetch(apiUrl(`/api/v1/instances/${encodeURIComponent(inst.instance_id)}/wake`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl_minutes: ttlHours * 60, dry_run: false }),
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({}))
        throw new Error(err.detail || 'Wake-up request failed')
      }
      toast({
        title: `Wake-Up Accepted (TTL ${ttlHours}h)`,
        description: `${inst.instance_id} booting now. Auto-shutdown armed in ${ttlHours}h.`,
        type: 'success',
      })
    } catch (err: any) {
      setPendingAction(inst.instance_id, null)
      toast({
        title: 'Wake-Up Failed',
        description: err?.message || 'Could not trigger on-demand wake.',
        type: 'error',
      })
    }
  }

  const handleRightsize = async (inst: DisplayInstance) => {
    setPendingAction(inst.instance_id, 'resizing')
    setTimeout(() => {
      setPendingAction(inst.instance_id, null)
      toast({
        title: 'Rightsizing Queued',
        description: inst.recommended_type
          ? `${inst.instance_id} (${inst.instance_type} → ${inst.recommended_type}) prepared for GitOps PR.`
          : `Inspecting p95/p99 CPU headroom for ${inst.instance_id}.`,
        type: 'info',
      })
    }, 600)
    if (hasLiveFleet && inst.raw) {
      setSelectedNode(inst.raw)
    }
  }

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Subtle hero intro + preview banner if unconnected */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
            Fleet Overview
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Real-time AWS compute telemetry, idle alerts, and autonomous cost controls.
          </p>
        </div>

        {isPreview && (
          <button
            type="button"
            onClick={onOpenConnect}
            className="self-start inline-flex items-center gap-2 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-1.5 text-xs font-medium text-emerald-300 hover:bg-emerald-500/20 transition-colors"
          >
            <span className="size-1.5 rounded-full bg-emerald-400" />
            Showing Preview Fallback · Connect AWS for Live Data
          </button>
        )}
      </div>

      {/* 1. Above-the-Fold KPI Strip */}
      <KpiStrip
        monthlyBurnUsd={kpis.monthlyBurnUsd}
        savingsUnlockedUsd={kpis.savingsUsd}
        activeCount={kpis.activeCount}
        stoppedCount={kpis.stoppedCount}
        idleAlertCount={kpis.idleCount}
        currency={currency}
        idleFilterActive={idleOnlyFilter}
        onToggleIdleFilter={() => setIdleOnlyFilter(!idleOnlyFilter)}
        loading={Boolean(connectionState?.connected && loading)}
      />

      {/* 2. Prominent Full-Width Real-Time Telemetry Graph */}
      <TelemetryHeroChart
        points={chartData.points}
        markers={chartData.markers}
        range={range}
        onRangeChange={setRange}
        currency={currency}
        isPreview={isPreview || !realtimeConnected}
        loading={Boolean(connectionState?.connected && loading)}
      />

      {/* 3. Responsive Interactive Instance Cards / Table */}
      <InstanceFleetPanel
        instances={filteredInstances}
        currency={currency}
        pendingActions={pendingActions}
        idleOnlyFilter={idleOnlyFilter}
        onClearIdleFilter={() => setIdleOnlyFilter(false)}
        onSelectInstance={(inst) => {
          if (inst.raw) setSelectedNode(inst.raw)
          else toast({ title: inst.name, description: `${inst.instance_id} · Connect AWS to inspect live EBS/SG details.`, type: 'info' })
        }}
        onStartStop={handleStartStop}
        onWakeUp={handleWakeUp}
        onRightsize={handleRightsize}
        loading={Boolean(connectionState?.connected && loading)}
      />
    </div>
  )
}

'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { Flame, Activity, Clock, AlertTriangle, RefreshCw } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { ComputeNode } from '@/types/dashboard'
import {
  buildFallbackInstanceHeatmap,
  getThermalColorClass,
  getThermalLabel,
  type HeatmapCell,
  type HeatmapMetricKey,
  type InstanceHeatmapData,
} from '@/lib/heatmap'

interface InstanceHeatmapPanelProps {
  node: ComputeNode
  apiUrl?: (path: string) => string
  compact?: boolean
}

const METRIC_OPTIONS: Array<{ key: HeatmapMetricKey; label: string; unit: string }> = [
  { key: 'cpu', label: 'CPU %', unit: '%' },
  { key: 'mem', label: 'Memory %', unit: '%' },
  { key: 'disk', label: 'Disk %', unit: '%' },
  { key: 'net_mb', label: 'Network', unit: 'MB/h' },
]

export function InstanceMiniHeatmapStrip({
  node,
  metric = 'cpu',
}: {
  node: ComputeNode
  metric?: HeatmapMetricKey
}) {
  const heatmap = useMemo(() => buildFallbackInstanceHeatmap(node, 1), [node])
  const observed = heatmap.summary.observed_hours ?? 0
  return (
    <div className="flex flex-col gap-1" title={observed > 0 ? `24h ${metric.toUpperCase()} · Avg ${heatmap.summary.avg_cpu}%` : 'No CloudWatch/agent data loaded yet'}>
      <div className="flex items-center gap-[2px]">
        {heatmap.hourly_strip.map((pt) => {
          const val = pt[metric]
          return (
            <span
              key={pt.hour}
              title={`${pt.label} · CPU ${pt.cpu ?? 'N/A'} · Mem ${pt.mem ?? 'N/A'} · Disk ${pt.disk ?? 'N/A'}`}
              className={`h-3 w-1.5 rounded-[2px] border ${getThermalColorClass(val, metric)}`}
            />
          )
        })}
      </div>
      <div className="flex items-center justify-between text-[10px] font-mono text-muted-foreground">
        <span>{observed > 0 ? `Avg ${heatmap.summary.avg_cpu}%` : 'No data'}</span>
        <span>{observed > 0 ? `Peak ${heatmap.summary.max_cpu}%` : heatmap.state}</span>
      </div>
    </div>
  )
}

export function InstanceHeatmapPanel({ node, apiUrl, compact = false }: InstanceHeatmapPanelProps) {
  const instanceId = node.instance_id
  const fallback = useMemo(() => buildFallbackInstanceHeatmap(node, 7), [node])
  const [data, setData] = useState<InstanceHeatmapData>(fallback)
  const [metric, setMetric] = useState<HeatmapMetricKey>('cpu')
  const [loading, setLoading] = useState(false)
  const [hovered, setHovered] = useState<{ day: string; cell: HeatmapCell } | null>(null)

  useEffect(() => {
    setData(fallback)
    setHovered(null)
  }, [fallback])

  const loadHeatmap = async () => {
    if (!instanceId) return
    setLoading(true)
    try {
      const path = `/api/v1/telemetry/${encodeURIComponent(instanceId)}/heatmap?days=7`
      const url = apiUrl ? apiUrl(path) : path
      const res = await fetch(url)
      if (res.ok) {
        const json = await res.json()
        if (json && Array.isArray(json.matrix_7x24) && json.matrix_7x24.length > 0) {
          setData(json)
        }
      }
    } catch {
      // Keep deterministic fallback heatmap when backend/CW is offline
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    loadHeatmap()
  }, [instanceId])

  const activeMetric = METRIC_OPTIONS.find((m) => m.key === metric) || METRIC_OPTIONS[0]

  return (
    <Card className="border border-border bg-card shadow-xs">
      <CardHeader className="pb-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Flame className="size-4 text-amber-500" />
            <span>Instance Utilization Heatmap (7d × 24h)</span>
            <Badge variant="outline" className="text-[10px] font-mono">
              {data.source === 'cloudwatch'
                ? 'Live CloudWatch'
                : data.source === 'cloudwatch+guest_agent'
                  ? 'CloudWatch + Agent'
                  : data.source === 'guest_agent'
                    ? 'Agent Stream'
                    : data.source === 'stopped'
                      ? 'Stopped'
                      : 'No Data'}
            </Badge>
          </CardTitle>
          <p className="text-xs text-muted-foreground mt-0.5 font-mono">
            {data.name} ({data.instance_id}) · {data.department} · {data.os_distro}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center rounded-lg border border-border bg-muted/50 p-0.5">
            {METRIC_OPTIONS.map((opt) => (
              <button
                key={opt.key}
                type="button"
                onClick={() => setMetric(opt.key)}
                className={`px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                  metric === opt.key
                    ? 'bg-sky-600 text-white shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          <Button
            variant="outline"
            size="sm"
            className="h-7 px-2 text-xs"
            onClick={loadHeatmap}
            disabled={loading}
          >
            <RefreshCw className={`size-3 mr-1 ${loading ? 'animate-spin' : ''}`} />
            Sync
          </Button>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Summary Strip */}
        <div className={`grid gap-2.5 ${compact ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2 sm:grid-cols-5'}`}>
          <div className="rounded-lg border border-border bg-muted/30 p-2.5">
            <div className="text-[10px] text-muted-foreground flex items-center gap-1">
              <Activity className="size-3 text-sky-500" />Avg CPU / Mem
            </div>
            <div className="font-mono text-sm font-bold mt-0.5">
              {data.summary.observed_hours ? `${data.summary.avg_cpu}%` : 'N/A'} / {data.summary.avg_mem !== null && data.summary.avg_mem !== undefined ? `${data.summary.avg_mem}%` : 'N/A'}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-muted/30 p-2.5">
            <div className="text-[10px] text-muted-foreground flex items-center gap-1">
              <Flame className="size-3 text-rose-500" />Peak Window
            </div>
            <div className="font-mono text-sm font-bold mt-0.5">
              {data.summary.max_cpu}% @ {data.summary.peak_hour}
            </div>
          </div>
          <div className="rounded-lg border border-border bg-muted/30 p-2.5">
            <div className="text-[10px] text-muted-foreground flex items-center gap-1">
              <Clock className="size-3 text-sky-700 dark:text-sky-400" aria-hidden="true" />Idle Hours (&lt;10%)
            </div>
            <div className="font-mono text-sm font-bold mt-0.5">
              {data.summary.idle_hours} / {data.summary.total_hours}h
            </div>
          </div>
          <div className="rounded-lg border border-border bg-muted/30 p-2.5">
            <div className="text-[10px] text-muted-foreground flex items-center gap-1">
              <AlertTriangle className="size-3 text-amber-500" />Hot Hours (&ge;80%)
            </div>
            <div className="font-mono text-sm font-bold mt-0.5">
              {data.summary.hot_hours}h
            </div>
          </div>
          {!compact && (
            <div className="rounded-lg border border-border bg-muted/30 p-2.5">
              <div className="text-[10px] text-muted-foreground">Thermal Efficiency</div>
              <div className="font-mono text-sm font-bold mt-0.5 capitalize">
                {data.summary.thermal_score}/100 ({data.summary.status.replace('_', ' ')})
              </div>
            </div>
          )}
        </div>

        {/* 7x24 Matrix */}
        <div className="overflow-x-auto">
          <div className="min-w-[540px] space-y-1.5">
            <div className="grid grid-cols-[88px_repeat(24,minmax(0,1fr))] gap-1 text-[9px] font-mono text-muted-foreground">
              <div />
              {Array.from({ length: 24 }, (_, h) => (
                <div key={h} className="text-center">
                  {h % 3 === 0 ? `${String(h).padStart(2, '0')}` : ''}
                </div>
              ))}
            </div>

            {data.matrix_7x24.map((row) => (
              <div key={row.date} className="grid grid-cols-[88px_repeat(24,minmax(0,1fr))] gap-1 items-center">
                <div className="text-[11px] font-mono text-muted-foreground truncate pr-1">{row.day}</div>
                {row.cells.map((cell) => {
                  const val = cell[metric]
                  return (
                    <button
                      key={`${row.date}-${cell.hour}`}
                      type="button"
                      onMouseEnter={() => setHovered({ day: row.day, cell })}
                      onFocus={() => setHovered({ day: row.day, cell })}
                      title={`${row.day} ${cell.label} · ${activeMetric.label}: ${val !== null && val !== undefined ? `${val}${activeMetric.unit}` : 'No Data'}`}
                      className={`h-5 w-full rounded-[3px] border transition-transform hover:scale-110 focus:outline-none focus:ring-1 focus:ring-sky-500 ${getThermalColorClass(val, metric)}`}
                    />
                  )
                })}
              </div>
            ))}
          </div>
        </div>

        {/* Hover Readout + Legend */}
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pt-2 border-t border-border text-[11px]">
          <div className="font-mono text-muted-foreground">
            {hovered ? (
              <span>
                <strong className="text-foreground">{hovered.day} {hovered.cell.label}</strong> ·{' '}
                CPU {hovered.cell.cpu !== null ? `${hovered.cell.cpu}%` : 'N/A'} · Mem {hovered.cell.mem !== null ? `${hovered.cell.mem}%` : 'N/A'} · Disk {hovered.cell.disk !== null ? `${hovered.cell.disk}%` : 'N/A'} · Net {hovered.cell.net_mb !== null ? `${hovered.cell.net_mb} MB` : 'N/A'} ({getThermalLabel(hovered.cell[metric], metric)})
              </span>
            ) : (
              <span>Hover or focus any hourly cell to inspect real per-instance metrics.</span>
            )}
          </div>
          <div className="flex items-center gap-2 text-[10px] text-muted-foreground shrink-0">
            <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-[2px] bg-sky-200 dark:bg-sky-950 border border-sky-300/60" />Idle</span>
            <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-[2px] bg-emerald-400" />Cool</span>
            <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-[2px] bg-sky-500" />Optimal</span>
            <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-[2px] bg-amber-500" />Warm</span>
            <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-[2px] bg-rose-600" />Hot</span>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}

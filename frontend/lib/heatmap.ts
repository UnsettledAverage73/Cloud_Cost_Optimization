import type { ComputeNode } from '@/types/dashboard'
import { getNodeDepartment, getNodeOsDistro } from '@/lib/categorization'

export type HeatmapMetricKey = 'cpu' | 'mem' | 'disk' | 'net_mb'

export interface HeatmapCell {
  hour: number
  label: string
  cpu: number | null
  mem: number | null
  disk: number | null
  net_mb: number | null
  level: 'idle' | 'cool' | 'optimal' | 'warm' | 'hot' | 'no_data' | string
}

export interface HeatmapDayRow {
  day: string
  date: string
  cells: HeatmapCell[]
}

export interface InstanceHeatmapSummary {
  avg_cpu: number
  max_cpu: number
  min_cpu: number
  avg_mem: number | null
  avg_disk: number | null
  peak_day: string
  peak_hour: string
  idle_hours: number
  hot_hours: number
  observed_hours?: number
  total_hours: number
  thermal_score: number
  status: 'balanced' | 'underutilized' | 'hot_spot' | 'stopped' | 'no_data' | string
}

export interface InstanceHeatmapData {
  instance_id: string
  name: string
  instance_type: string
  state: string
  region: string
  department: string
  os_distro: string
  source: 'cloudwatch' | 'guest_agent' | 'cloudwatch+guest_agent' | 'stopped' | 'no_data' | string
  days: number
  summary: InstanceHeatmapSummary
  hourly_strip: Array<{
    hour: number
    label: string
    cpu: number | null
    mem: number | null
    disk: number | null
    net_mb: number | null
  }>
  matrix_7x24: HeatmapDayRow[]
}

export function normalizeMetricPct(value: number | null | undefined, metric: HeatmapMetricKey): number {
  if (value === null || value === undefined || Number.isNaN(value)) return 0
  if (metric === 'net_mb') {
    return Math.min(100, Math.max(0, (value / 150) * 100))
  }
  return Math.min(100, Math.max(0, value))
}

export function getThermalColorClass(value: number | null | undefined, metric: HeatmapMetricKey = 'cpu'): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return 'bg-muted/40 border-border/50'
  }
  const pct = normalizeMetricPct(value, metric)
  if (pct <= 0.5) return 'bg-slate-200/70 dark:bg-slate-800/80 border-slate-300/40 dark:border-slate-700/60'
  if (pct < 10) return 'bg-sky-200/80 dark:bg-sky-950/80 border-sky-300/50 dark:border-sky-800/60'
  if (pct < 40) return 'bg-emerald-400/75 dark:bg-emerald-600/75 border-emerald-500/40'
  if (pct < 70) return 'bg-sky-500/85 dark:bg-sky-500/80 border-sky-600/40'
  if (pct < 85) return 'bg-amber-500/90 dark:bg-amber-500/85 border-amber-600/50'
  return 'bg-rose-600/95 dark:bg-rose-500/90 border-rose-700/60'
}

export function getThermalLabel(value: number | null | undefined, metric: HeatmapMetricKey = 'cpu'): string {
  if (value === null || value === undefined || Number.isNaN(value)) return 'No Data'
  const pct = normalizeMetricPct(value, metric)
  if (pct < 10) return 'Idle'
  if (pct < 40) return 'Cool'
  if (pct < 70) return 'Optimal'
  if (pct < 85) return 'Warm'
  return 'Hot Spot'
}

/**
 * Returns an honest empty heatmap shell (zero synthetic waves, hashes, or jitter).
 * Real datapoints arrive exclusively from GET /api/v1/telemetry/{id}/heatmap.
 */
export function buildEmptyInstanceHeatmap(node: ComputeNode, days = 7): InstanceHeatmapData {
  const instanceId = node.instance_id || 'i-unknown'
  const state = String(node.state || 'unknown').toLowerCase()
  const department = getNodeDepartment(node)
  const osDistro = getNodeOsDistro(node)
  const safeDays = Math.max(1, Math.min(days, 14))
  const isStopped = state === 'stopped' || state === 'terminated'

  const now = new Date()
  const matrix: HeatmapDayRow[] = []

  for (let d = 0; d < safeDays; d++) {
    const dt = new Date(now.getTime() - (safeDays - 1 - d) * 86400_000)
    const dayLabel = dt.toLocaleDateString('en-US', { weekday: 'short', month: '2-digit', day: '2-digit' })
    const dayIso = dt.toISOString().slice(0, 10)
    const cells: HeatmapCell[] = Array.from({ length: 24 }, (_, h) => ({
      hour: h,
      label: `${String(h).padStart(2, '0')}:00`,
      cpu: null,
      mem: null,
      disk: null,
      net_mb: null,
      level: 'no_data',
    }))
    matrix.push({ day: dayLabel, date: dayIso, cells })
  }

  return {
    instance_id: instanceId,
    name: node.name || instanceId,
    instance_type: node.instance_type || node.type || 'unknown',
    state,
    region: node.region || 'us-east-1',
    department,
    os_distro: osDistro,
    source: isStopped ? 'stopped' : 'no_data',
    days: safeDays,
    summary: {
      avg_cpu: 0,
      max_cpu: 0,
      min_cpu: 0,
      avg_mem: null,
      avg_disk: null,
      peak_day: '',
      peak_hour: '—',
      idle_hours: 0,
      hot_hours: 0,
      observed_hours: 0,
      total_hours: safeDays * 24,
      thermal_score: 0,
      status: isStopped ? 'stopped' : 'no_data',
    },
    hourly_strip: Array.from({ length: 24 }, (_, h) => ({
      hour: h,
      label: `${String(h).padStart(2, '0')}:00`,
      cpu: null,
      mem: null,
      disk: null,
      net_mb: null,
    })),
    matrix_7x24: matrix,
  }
}

// Keep alias exported for any existing imports, now returning strictly empty honest data
export const buildFallbackInstanceHeatmap = buildEmptyInstanceHeatmap

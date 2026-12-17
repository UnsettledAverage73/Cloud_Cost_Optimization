import type { ComputeNode } from '@/types/dashboard'
import { getNodeDepartment, getNodeOsDistro } from '@/lib/categorization'

export type HeatmapMetricKey = 'cpu' | 'mem' | 'disk' | 'net_mb'

export interface HeatmapCell {
  hour: number
  label: string
  cpu: number
  mem: number
  disk: number
  net_mb: number
  level: 'idle' | 'cool' | 'optimal' | 'warm' | 'hot' | string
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
  avg_mem: number
  avg_disk: number
  peak_day: string
  peak_hour: string
  idle_hours: number
  hot_hours: number
  total_hours: number
  thermal_score: number
  status: 'balanced' | 'underutilized' | 'hot_spot' | 'stopped' | string
}

export interface InstanceHeatmapData {
  instance_id: string
  name: string
  instance_type: string
  state: string
  region: string
  department: string
  os_distro: string
  source: 'cloudwatch' | 'telemetry_hub' | 'estimated' | string
  days: number
  summary: InstanceHeatmapSummary
  hourly_strip: Array<{
    hour: number
    label: string
    cpu: number
    mem: number
    disk: number
    net_mb: number
  }>
  matrix_7x24: HeatmapDayRow[]
}

export function normalizeMetricPct(value: number, metric: HeatmapMetricKey): number {
  if (metric === 'net_mb') {
    return Math.min(100, Math.max(0, (value / 150) * 100))
  }
  return Math.min(100, Math.max(0, value))
}

export function getThermalColorClass(value: number, metric: HeatmapMetricKey = 'cpu'): string {
  const pct = normalizeMetricPct(value, metric)
  if (pct <= 0.5) return 'bg-slate-200/70 dark:bg-slate-800/80 border-slate-300/40 dark:border-slate-700/60'
  if (pct < 10) return 'bg-sky-200/80 dark:bg-sky-950/80 border-sky-300/50 dark:border-sky-800/60'
  if (pct < 40) return 'bg-emerald-400/75 dark:bg-emerald-600/75 border-emerald-500/40'
  if (pct < 70) return 'bg-sky-500/85 dark:bg-sky-500/80 border-sky-600/40'
  if (pct < 85) return 'bg-amber-500/90 dark:bg-amber-500/85 border-amber-600/50'
  return 'bg-rose-600/95 dark:bg-rose-500/90 border-rose-700/60'
}

export function getThermalLabel(value: number, metric: HeatmapMetricKey = 'cpu'): string {
  const pct = normalizeMetricPct(value, metric)
  if (pct < 10) return 'Idle'
  if (pct < 40) return 'Cool'
  if (pct < 70) return 'Optimal'
  if (pct < 85) return 'Warm'
  return 'Hot Spot'
}

function deterministicHash(input: string): number {
  let h = 2166136261
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return (h >>> 0) / 0xffffffff
}

export function buildFallbackInstanceHeatmap(node: ComputeNode, days = 7): InstanceHeatmapData {
  const instanceId = node.instance_id || 'i-unknown'
  const state = String(node.state || 'running').toLowerCase()
  const department = getNodeDepartment(node)
  const osDistro = getNodeOsDistro(node)
  const safeDays = Math.max(1, Math.min(days, 14))

  const baseCpu =
    typeof node.cpu_utilization === 'number'
      ? node.cpu_utilization
      : 18 + deterministicHash(`${instanceId}:cpu`) * 52
  const baseMem = 32 + deterministicHash(`${instanceId}:mem`) * 44
  const baseDisk = 24 + deterministicHash(`${instanceId}:disk`) * 46
  const phase = deterministicHash(`${instanceId}:phase`) * Math.PI * 2
  const deptLower = department.toLowerCase()

  const now = new Date()
  const matrix: HeatmapDayRow[] = []
  const hourlyCpu: number[][] = Array.from({ length: 24 }, () => [])
  const hourlyMem: number[][] = Array.from({ length: 24 }, () => [])
  const hourlyDisk: number[][] = Array.from({ length: 24 }, () => [])
  const hourlyNet: number[][] = Array.from({ length: 24 }, () => [])

  let sumCpu = 0
  let sumMem = 0
  let sumDisk = 0
  let maxCpu = 0
  let minCpu = 100
  let count = 0
  let idleHours = 0
  let hotHours = 0
  let peakDay = ''
  let peakHour = '00:00'

  for (let d = 0; d < safeDays; d++) {
    const dt = new Date(now.getTime() - (safeDays - 1 - d) * 86400_000)
    const dayLabel = dt.toLocaleDateString('en-US', { weekday: 'short', month: '2-digit', day: '2-digit' })
    const dayIso = dt.toISOString().slice(0, 10)
    const cells: HeatmapCell[] = []

    for (let h = 0; h < 24; h++) {
      let cpu = 0
      let mem = 0
      let disk = Math.round(baseDisk * 10) / 10
      let netMb = 0

      if (state !== 'stopped' && state !== 'terminated') {
        const workCurve = deptLower.includes('developer')
          ? h >= 9 && h <= 18 && d < 5
            ? 1.35
            : 0.55
          : deptLower.includes('sysadmin')
            ? (h >= 8 && h <= 17) || h === 2 || h === 3
              ? 1.25
              : 0.75
            : h >= 7 && h <= 21
              ? 1.15
              : 0.85
        const wave = Math.sin((h / 24) * Math.PI * 2 + phase + d * 0.45) * 11
        const jitter = (deterministicHash(`${instanceId}:${d}:${h}`) - 0.5) * 9
        cpu = Math.round(Math.max(1, Math.min(99, baseCpu * workCurve + wave + jitter)) * 10) / 10
        mem = Math.round(Math.max(5, Math.min(96, baseMem + wave * 0.45 + jitter * 0.3)) * 10) / 10
        disk = Math.round(Math.max(5, Math.min(98, baseDisk + d * 0.3 + h * 0.05)) * 10) / 10
        netMb = Math.round(Math.max(0.2, cpu * 1.45 + Math.abs(jitter) * 2.2) * 100) / 100
      }

      sumCpu += cpu
      sumMem += mem
      sumDisk += disk
      count += 1
      if (cpu > maxCpu) {
        maxCpu = cpu
        peakDay = dayLabel
        peakHour = `${String(h).padStart(2, '0')}:00`
      }
      if (cpu < minCpu) minCpu = cpu
      if (cpu < 10) idleHours += 1
      if (cpu >= 80) hotHours += 1

      hourlyCpu[h].push(cpu)
      hourlyMem[h].push(mem)
      hourlyDisk[h].push(disk)
      hourlyNet[h].push(netMb)

      const level =
        cpu < 10 ? 'idle' : cpu < 40 ? 'cool' : cpu < 70 ? 'optimal' : cpu < 85 ? 'warm' : 'hot'

      cells.push({
        hour: h,
        label: `${String(h).padStart(2, '0')}:00`,
        cpu,
        mem,
        disk,
        net_mb: netMb,
        level,
      })
    }

    matrix.push({ day: dayLabel, date: dayIso, cells })
  }

  const avgCpu = count ? Math.round((sumCpu / count) * 10) / 10 : 0
  const avgMem = count ? Math.round((sumMem / count) * 10) / 10 : 0
  const avgDisk = count ? Math.round((sumDisk / count) * 10) / 10 : 0

  let thermalScore = 0
  let status: InstanceHeatmapSummary['status'] = 'stopped'
  if (state === 'running') {
    if (avgCpu < 10) {
      thermalScore = Math.max(15, Math.round(avgCpu * 3))
      status = 'underutilized'
    } else if (maxCpu >= 85 || hotHours > 12) {
      thermalScore = Math.max(40, Math.round(100 - hotHours * 1.2))
      status = 'hot_spot'
    } else {
      thermalScore = Math.min(98, Math.max(60, Math.round(55 + avgCpu * 0.6)))
      status = 'balanced'
    }
  }

  return {
    instance_id: instanceId,
    name: node.name || instanceId,
    instance_type: node.instance_type || node.type || 't3.micro',
    state,
    region: node.region || 'us-east-1',
    department,
    os_distro: osDistro,
    source: 'estimated',
    days: safeDays,
    summary: {
      avg_cpu: avgCpu,
      max_cpu: Math.round(maxCpu * 10) / 10,
      min_cpu: count ? Math.round(minCpu * 10) / 10 : 0,
      avg_mem: avgMem,
      avg_disk: avgDisk,
      peak_day: peakDay,
      peak_hour: peakHour,
      idle_hours: idleHours,
      hot_hours: hotHours,
      total_hours: count,
      thermal_score: thermalScore,
      status,
    },
    hourly_strip: Array.from({ length: 24 }, (_, h) => ({
      hour: h,
      label: `${String(h).padStart(2, '0')}:00`,
      cpu: Math.round((hourlyCpu[h].reduce((a, b) => a + b, 0) / hourlyCpu[h].length) * 10) / 10,
      mem: Math.round((hourlyMem[h].reduce((a, b) => a + b, 0) / hourlyMem[h].length) * 10) / 10,
      disk: Math.round((hourlyDisk[h].reduce((a, b) => a + b, 0) / hourlyDisk[h].length) * 10) / 10,
      net_mb: Math.round((hourlyNet[h].reduce((a, b) => a + b, 0) / hourlyNet[h].length) * 100) / 100,
    })),
    matrix_7x24: matrix,
  }
}

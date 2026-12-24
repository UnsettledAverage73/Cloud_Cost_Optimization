export type TeamFilter = 'all' | 'dev' | 'staging' | 'prod'
export type TelemetryRange = '15m' | '1h' | '24h' | '7d'
export type HealthState = 'active' | 'idle' | 'stopped' | 'anomaly'

export interface TelemetryEventMarker {
  id: string
  label: string
  timeLabel: string
  action: 'auto_stop' | 'auto_start' | 'rightsize' | 'anomaly'
  instanceId: string
  color: string
  detail: string
}

export interface HeroTelemetryPoint {
  time: string
  instanceId: string
  cpu: number
  hourlyBurnUsd: number
  state: HealthState
}

export interface PreviewInstance {
  instance_id: string
  name: string
  instance_type: string
  state: 'running' | 'stopped' | 'stopping' | 'pending'
  region: string
  environment: 'dev' | 'staging' | 'prod'
  tags: Record<string, string>
  cpu_utilization: number
  cost: number // monthly USD
  hourly_cost_usd: number
  potential_savings_usd: number
  recommended_type?: string
  sparkline: Array<{ t: string; v: number }>
  is_preview: true
}

export const USD_TO_INR = 84

export const PREVIEW_INSTANCES: PreviewInstance[] = [
  {
    instance_id: 'i-03a953bd0c2373f38',
    name: 'prod-api-gateway-01',
    instance_type: 'c6g.xlarge',
    state: 'running',
    region: 'ap-south-1',
    environment: 'prod',
    tags: { Team: 'Core API', Env: 'prod', Tier: 'edge' },
    cpu_utilization: 64.2,
    cost: 99.28,
    hourly_cost_usd: 0.136,
    potential_savings_usd: 0,
    sparkline: [
      { t: '1', v: 48 }, { t: '2', v: 53 }, { t: '3', v: 61 }, { t: '4', v: 58 },
      { t: '5', v: 66 }, { t: '6', v: 62 }, { t: '7', v: 69 }, { t: '8', v: 64 },
    ],
    is_preview: true,
  },
  {
    instance_id: 'i-0ab12cd89f4e71002',
    name: 'dev-analytics-worker',
    instance_type: 'm5.large',
    state: 'running',
    region: 'us-east-1',
    environment: 'dev',
    tags: { Team: 'Data', Env: 'dev', AutoTTL: '2h' },
    cpu_utilization: 2.1,
    cost: 70.08,
    hourly_cost_usd: 0.096,
    potential_savings_usd: 49.05,
    recommended_type: 't4g.small',
    sparkline: [
      { t: '1', v: 3.1 }, { t: '2', v: 2.4 }, { t: '3', v: 1.9 }, { t: '4', v: 2.8 },
      { t: '5', v: 1.7 }, { t: '6', v: 2.0 }, { t: '7', v: 2.3 }, { t: '8', v: 2.1 },
    ],
    is_preview: true,
  },
  {
    instance_id: 'i-0f88e11c29ab4410b',
    name: 'staging-checkout-svc',
    instance_type: 't3.medium',
    state: 'running',
    region: 'ap-south-1',
    environment: 'staging',
    tags: { Team: 'Payments', Env: 'staging', Schedule: '9-19 IST' },
    cpu_utilization: 3.4,
    cost: 30.66,
    hourly_cost_usd: 0.042,
    potential_savings_usd: 19.8,
    recommended_type: 't4g.small',
    sparkline: [
      { t: '1', v: 18 }, { t: '2', v: 12 }, { t: '3', v: 6 }, { t: '4', v: 4.5 },
      { t: '5', v: 3.8 }, { t: '6', v: 3.2 }, { t: '7', v: 3.9 }, { t: '8', v: 3.4 },
    ],
    is_preview: true,
  },
  {
    instance_id: 'i-0d44a90b77fe88123',
    name: 'dev-ml-sandbox',
    instance_type: 'g4dn.xlarge',
    state: 'stopped',
    region: 'us-east-1',
    environment: 'dev',
    tags: { Team: 'AI/ML', Env: 'dev', Policy: 'auto-stop' },
    cpu_utilization: 0,
    cost: 383.98,
    hourly_cost_usd: 0.526,
    potential_savings_usd: 268.78,
    recommended_type: 'g4dn.large (Spot)',
    sparkline: [
      { t: '1', v: 42 }, { t: '2', v: 38 }, { t: '3', v: 11 }, { t: '4', v: 0 },
      { t: '5', v: 0 }, { t: '6', v: 0 }, { t: '7', v: 0 }, { t: '8', v: 0 },
    ],
    is_preview: true,
  },
  {
    instance_id: 'i-0c99d21fa12be6640',
    name: 'prod-realtime-ingest',
    instance_type: 'r6g.large',
    state: 'running',
    region: 'ap-south-1',
    environment: 'prod',
    tags: { Team: 'Platform', Env: 'prod', SLA: '99.99%' },
    cpu_utilization: 88.4,
    cost: 73.73,
    hourly_cost_usd: 0.101,
    potential_savings_usd: 0,
    sparkline: [
      { t: '1', v: 55 }, { t: '2', v: 62 }, { t: '3', v: 74 }, { t: '4', v: 79 },
      { t: '5', v: 83 }, { t: '6', v: 91 }, { t: '7', v: 86 }, { t: '8', v: 88.4 },
    ],
    is_preview: true,
  },
  {
    instance_id: 'i-0b22f09c41aa77211',
    name: 'staging-qa-runner',
    instance_type: 't3.micro',
    state: 'stopped',
    region: 'us-west-2',
    environment: 'staging',
    tags: { Team: 'QA', Env: 'staging', AutoTTL: '1h' },
    cpu_utilization: 0,
    cost: 7.6,
    hourly_cost_usd: 0.0104,
    potential_savings_usd: 5.32,
    sparkline: [
      { t: '1', v: 14 }, { t: '2', v: 9 }, { t: '3', v: 0 }, { t: '4', v: 0 },
      { t: '5', v: 0 }, { t: '6', v: 0 }, { t: '7', v: 0 }, { t: '8', v: 0 },
    ],
    is_preview: true,
  },
]

export const PREVIEW_SPEND_SERIES = [
  { day: 'Dec 18', aws: 28.4, saved: 9.2 },
  { day: 'Dec 19', aws: 26.8, saved: 10.6 },
  { day: 'Dec 20', aws: 19.2, saved: 14.8 },
  { day: 'Dec 21', aws: 18.6, saved: 15.1 },
  { day: 'Dec 22', aws: 25.4, saved: 11.4 },
  { day: 'Dec 23', aws: 23.1, saved: 13.7 },
  { day: 'Dec 24', aws: 21.8, saved: 14.9 },
]

export const PREVIEW_WASTE_CATEGORIES = [
  { name: 'Idle GPU / ML', value: 268.78, color: '#6366F1' },
  { name: 'Idle Non-Prod EC2', value: 68.85, color: '#F59E0B' },
  { name: 'Off-Hours Staging', value: 19.8, color: '#10B981' },
  { name: 'Overprovisioned Storage', value: 14.2, color: '#EF4444' },
]

export function generatePreviewTelemetry(range: TelemetryRange): {
  points: HeroTelemetryPoint[]
  markers: TelemetryEventMarker[]
} {
  const counts: Record<TelemetryRange, number> = {
    '15m': 16,
    '1h': 24,
    '24h': 24,
    '7d': 28,
  }
  const n = counts[range]
  const points: HeroTelemetryPoint[] = []

  for (let i = 0; i < n; i++) {
    const progress = i / Math.max(1, n - 1)
    let label = ''
    if (range === '15m') label = `-${n - 1 - i}m`
    else if (range === '1h') label = `${String(16 + Math.floor(i / 24)).padStart(2, '0')}:${String((i * 2) % 60).padStart(2, '0')}`
    else if (range === '24h') label = `${String(i).padStart(2, '0')}:00`
    else label = `D${Math.floor(i / 4) + 1} ${String((i % 4) * 6).padStart(2, '0')}h`

    const wave = Math.sin(progress * Math.PI * 2.6 + 0.5) * 18
    const cpuRaw = 42 + wave + (i === Math.floor(n * 0.78) ? 31 : 0) - (i > Math.floor(n * 0.35) && i < Math.floor(n * 0.52) ? 28 : 0)
    const cpu = Math.max(0, Math.min(96, Math.round(cpuRaw * 10) / 10))
    const state: HealthState =
      cpu === 0 ? 'stopped' : cpu > 82 ? 'anomaly' : cpu < 12 ? 'idle' : 'active'
    const hourlyBurnUsd = Math.round((0.18 + (cpu / 100) * 0.48) * 1000) / 1000

    points.push({
      time: label,
      instanceId: state === 'anomaly' ? 'i-0c99d21fa12be6640' : state === 'idle' ? 'i-0ab12cd89f4e71002' : 'i-03a953bd0c2373f38',
      cpu,
      hourlyBurnUsd,
      state,
    })
  }

  const markers: TelemetryEventMarker[] = [
    {
      id: 'evt-auto-stop',
      label: 'Auto-Stop',
      timeLabel: points[Math.floor(n * 0.35)].time,
      action: 'auto_stop',
      instanceId: 'i-0d44a90b77fe88123',
      color: '#F59E0B',
      detail: 'Stopped idle g4dn.xlarge via Auto-TTL',
    },
    {
      id: 'evt-auto-start',
      label: 'Auto-Start',
      timeLabel: points[Math.floor(n * 0.56)].time,
      action: 'auto_start',
      instanceId: 'i-0f88e11c29ab4410b',
      color: '#10B981',
      detail: 'Pre-warmed staging-checkout-svc',
    },
    {
      id: 'evt-rightsize',
      label: 'Rightsize',
      timeLabel: points[Math.floor(n * 0.8)].time,
      action: 'rightsize',
      instanceId: 'i-0ab12cd89f4e71002',
      color: '#6366F1',
      detail: 'Recommended m5.large → t4g.small',
    },
  ]

  return { points, markers }
}

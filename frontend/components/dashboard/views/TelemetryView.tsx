'use client'

import { useEffect, useState } from 'react'
import { Activity, Flame, Server } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { EmptyState, ChartSkeleton } from '@/components/empty-state'
import { SectionTitle, SectionStatusBadge, Ec2MonitoringGrid } from '@/components/dashboard'
import { InstanceHeatmapPanel, InstanceMiniHeatmapStrip } from '@/components/dashboard/InstanceHeatmapPanel'
import { getNodeDepartment, getNodeOsDistro } from '@/lib/categorization'
import type { HeatmapMetricKey } from '@/lib/heatmap'
import { ChartTooltip } from '@/components/dashboard/ChartTooltip'
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import type { Timeframe, ComputeNode, TelemetryPoint } from '@/types/dashboard'

interface TelemetryViewProps {
  accessMode?: string
  telemetry: TelemetryPoint[]
  timeframe: Timeframe
  setTimeframe: (tf: Timeframe) => void
  sectionStatus?: 'idle' | 'loading' | 'ready' | 'partial' | 'error'
  nodes: ComputeNode[]
  apiUrl: (path: string) => string
}

export function TelemetryView({
  telemetry = [],
  timeframe = '24h',
  setTimeframe,
  sectionStatus = 'idle',
  nodes = [],
  apiUrl,
}: TelemetryViewProps) {
  const nodeList = Array.isArray(nodes) ? nodes : []
  const TELEMETRY_SESSION_KEY = 'cloudpulse_telemetry_instance'
  const [selectedInstId, setSelectedInstId] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      try {
        const saved = window.sessionStorage.getItem(TELEMETRY_SESSION_KEY)
        if (saved) return saved
      } catch {}
    }
    return nodeList[0]?.instance_id || ''
  })
  const [fleetMetric, setFleetMetric] = useState<HeatmapMetricKey>('cpu')

  useEffect(() => {
    if (!nodeList.length) return
    const exists = nodeList.some((n: any) => n.instance_id === selectedInstId)
    if (!exists) {
      setSelectedInstId(nodeList[0].instance_id)
    }
  }, [nodeList, selectedInstId])

  useEffect(() => {
    if (typeof window === 'undefined' || !selectedInstId) return
    try {
      window.sessionStorage.setItem(TELEMETRY_SESSION_KEY, selectedInstId)
    } catch {}
  }, [selectedInstId])

  const activeNode = nodeList.find((n: any) => n.instance_id === selectedInstId) || nodeList[0]

  return (
    <>
      <SectionTitle
        eyebrow="Live Telemetry & Metrics"
        title="AWS EC2 Real-Time Monitoring Console"
        description="Sub-second streaming of CPU, Memory, Disk, and Network telemetry for every active cloud instance."
        status={<SectionStatusBadge status={sectionStatus} />}
        action={
          nodeList.length > 0 ? (
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs text-muted-foreground font-medium">Select Instance:</span>
              <Select
                value={selectedInstId || nodeList[0]?.instance_id}
                onValueChange={(val) => {
                  if (val) setSelectedInstId(val)
                }}
              >
                <SelectTrigger className="w-56 border-border bg-card text-xs font-mono text-foreground">
                  <Server className="size-3.5 mr-1 text-foreground" />
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {nodeList.map((n: any) => (
                    <SelectItem key={n.instance_id} value={n.instance_id} className="text-xs font-mono">
                      {n.name ? `${n.name} (${n.instance_id})` : n.instance_id}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ) : undefined
        }
      />

      {nodeList.length === 0 ? (
        <Card className="border-border bg-card p-8 text-center my-6">
          <div className="mx-auto flex size-12 items-center justify-center rounded-full border border-border bg-muted mb-4">
            <Server className="size-6 text-foreground" />
          </div>
          <h3 className="text-sm font-semibold text-foreground">No Compute Instances Discovered</h3>
          <p className="mt-1 text-xs text-muted-foreground max-w-md mx-auto">
            Connect your live AWS account in Settings or launch EC2 instances in your configured region to stream real-time CloudWatch telemetry.
          </p>
        </Card>
      ) : (
        /* 8-Card Real-Time Live Monitoring Grid + Per-Instance Heatmap */
        <div className="space-y-6">
          <Ec2MonitoringGrid
            instanceId={selectedInstId || nodeList[0]?.instance_id}
            instanceName={activeNode?.name || 'EC2 Instance'}
            instanceType={(activeNode as any)?.instance_type || (activeNode as any)?.type || 't3.micro'}
            apiUrl={apiUrl}
          />
          {activeNode && (
            <InstanceHeatmapPanel node={activeNode} apiUrl={apiUrl} />
          )}

          {/* Per-Instance 24h Fleet Heatmap Matrix */}
          <Card className="border-border bg-card shadow-xs">
            <CardHeader className="pb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-sm font-semibold flex items-center gap-2">
                  <Flame className="size-4 text-amber-500" />
                  Per-Instance 24h Thermal Matrix ({nodeList.length} instances)
                </CardTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Click any instance row to load its full 7-day × 24-hour utilization heatmap above.
                </p>
              </div>
              <div className="flex items-center rounded-lg border border-border bg-muted/50 p-0.5">
                {(['cpu', 'mem', 'disk', 'net_mb'] as HeatmapMetricKey[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setFleetMetric(m)}
                    className={`px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                      fleetMetric === m
                        ? 'bg-sky-600 text-white shadow-xs'
                        : 'text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {m === 'net_mb' ? 'Network' : m.toUpperCase()}
                  </button>
                ))}
              </div>
            </CardHeader>
            <CardContent className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {nodeList.slice(0, 24).map((n) => {
                const isSelected = (activeNode?.instance_id || '') === n.instance_id
                return (
                  <button
                    key={n.instance_id}
                    type="button"
                    onClick={() => setSelectedInstId(n.instance_id)}
                    className={`text-left rounded-lg border p-2.5 transition-colors ${
                      isSelected
                        ? 'border-sky-500 bg-sky-500/10'
                        : 'border-border bg-muted/20 hover:bg-muted/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{n.name || n.instance_id}</div>
                        <div className="text-[10px] font-mono text-muted-foreground truncate">
                          {n.instance_id} · {getNodeDepartment(n)} · {getNodeOsDistro(n)}
                        </div>
                      </div>
                      <Badge variant="outline" className="text-[10px] shrink-0 capitalize">
                        {n.state || 'running'}
                      </Badge>
                    </div>
                    <InstanceMiniHeatmapStrip node={n} metric={fleetMetric} />
                  </button>
                )
              })}
            </CardContent>
          </Card>
        </div>
      )}

      {/* Fleet-Wide Aggregated Signals */}
      <div className="mt-8 pt-6 border-t border-border space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-foreground">Fleet-Wide Aggregated Telemetry</h3>
            <p className="text-xs text-muted-foreground">Historical utilization patterns across all cluster nodes</p>
          </div>
          <ToggleGroup
            value={[timeframe]}
            onValueChange={(v) => {
              if (v?.[0]) setTimeframe(v[0] as Timeframe)
            }}
          >
            <ToggleGroupItem value="1h">1H</ToggleGroupItem>
            <ToggleGroupItem value="6h">6H</ToggleGroupItem>
            <ToggleGroupItem value="24h">24H</ToggleGroupItem>
            <ToggleGroupItem value="7d">7D</ToggleGroupItem>
          </ToggleGroup>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          {[
            ['CPU utilization', 'cpu', 'CPU %', 'line'],
            ['Memory usage', 'mem', 'Memory %', 'area'],
            ['Network traffic', 'network', 'MB/s', 'network'],
            ['Disk IOPS', 'iops', 'IOPS', 'bar'],
          ].map(([title, key, unit, kind]) => (
            <Card key={title} className="border-border bg-card shadow-xs">
              <CardHeader className="flex-row items-center justify-between pb-2">
                <div>
                  <CardTitle className="text-sm font-semibold">{title}</CardTitle>
                  <p className="mt-1 text-xs text-muted-foreground">{unit} · last {timeframe}</p>
                </div>
                <span className="size-2 rounded-full bg-foreground" />
              </CardHeader>
              <CardContent className="h-56">
                {sectionStatus === 'loading' ? (
                  <ChartSkeleton height="h-full" />
                ) : (!Array.isArray(telemetry) || telemetry.length === 0) ? (
                  <EmptyState
                    icon={Activity}
                    title="No telemetry signals"
                    description={`No ${title.toLowerCase()} data received in the last ${timeframe}.`}
                    className="h-full border-0 py-4"
                  />
                ) : (
                  <ResponsiveContainer width="100%" height="100%">
                    {kind === 'bar' ? (
                      <BarChart data={telemetry}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,.1)" vertical={false} />
                        <XAxis dataKey="time" tickLine={false} axisLine={false} tick={{ fontSize: 10 }} minTickGap={16} interval="preserveStartEnd" />
                        <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 10 }} width={30} />
                        <Tooltip content={<ChartTooltip />} />
                        <Bar dataKey="read" fill="var(--chart-1)" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="write" fill="var(--chart-2)" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    ) : (
                      <LineChart data={telemetry}>
                        <CartesianGrid strokeDasharray="3 3" stroke="rgba(148,163,184,.1)" vertical={false} />
                        <XAxis dataKey="time" tickLine={false} axisLine={false} tick={{ fontSize: 10 }} minTickGap={16} interval="preserveStartEnd" />
                        <YAxis tickLine={false} axisLine={false} tick={{ fontSize: 10 }} width={30} />
                        <Tooltip content={<ChartTooltip />} />
                        {key === 'cpu' && <ReferenceLine y={80} stroke="var(--destructive)" strokeDasharray="4 4" />}
                        <Line type="monotone" dataKey={key === 'network' ? 'netIn' : key} stroke="var(--chart-1)" strokeWidth={2} dot={false} />
                        <Line type="monotone" dataKey={key === 'network' ? 'netOut' : undefined} stroke="var(--chart-2)" strokeWidth={2} dot={false} />
                      </LineChart>
                    )}
                  </ResponsiveContainer>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      </div>
    </>
  )
}
export default TelemetryView

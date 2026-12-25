'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CircleDollarSign,
  Copy,
  Cpu,
  FileCode,
  Layers,
  RefreshCw,
  Server,
  Settings,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { EmptyState, TableSkeleton } from '@/components/empty-state'
import { SectionTitle } from '@/components/dashboard'
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard'
import { createApiClient, isAbortError } from '@/lib/api-client'
import { formatCurrency, formatInteger } from '@/lib/formatters'
import type { Currency } from '@/types/dashboard'

interface K8sStatus {
  connected?: boolean
  provider?: string
  cluster_name?: string
  last_sync?: string
  opencost_url?: string
}

interface K8sEfficiency {
  overall_efficiency_pct?: number
  monthly_requested_cost?: number
  monthly_idle_waste?: number
  monthly_gpu_cost?: number
  total_workloads?: number
}

interface K8sAllocation {
  workload: string
  namespace: string
  kind?: string
  requested_cpu_cores?: number
  utilized_cpu_cores?: number
  requested_ram_gib?: number
  utilized_ram_gib?: number
  monthly_requested_cost?: number
  monthly_idle_waste?: number
  overall_efficiency_pct?: number
}

interface K8sRecommendation {
  workload: string
  namespace: string
  kind?: string
  monthly_savings?: number
  current_cpu?: string
  recommended_cpu?: string
  current_memory?: string
  recommended_memory?: string
  yaml_diff: string
}

interface K8sAutoscalingFinding {
  id: string
  type?: string
  category?: string
  title: string
  description: string
  monthly_savings?: number
  keda_yaml?: string
  karpenter_yaml?: string
}

interface KubernetesViewProps {
  currency?: Currency
  apiUrl: (path: string) => string
}

export function KubernetesView({ currency = 'USD', apiUrl }: KubernetesViewProps) {
  const client = useMemo(() => createApiClient(apiUrl), [apiUrl])
  const abortRef = useRef<AbortController | null>(null)
  const yamlCopy = useCopyToClipboard()

  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)
  const [clearing, setClearing] = useState(false)
  const [status, setStatus] = useState<K8sStatus | null>(null)
  const [efficiency, setEfficiency] = useState<K8sEfficiency | null>(null)
  const [allocations, setAllocations] = useState<K8sAllocation[]>([])
  const [recommendations, setRecommendations] = useState<K8sRecommendation[]>([])
  const [autoscalingAudit, setAutoscalingAudit] = useState<K8sAutoscalingFinding[]>([])
  const [selectedNamespace, setSelectedNamespace] = useState('all')
  const [activeYamlDiff, setActiveYamlDiff] = useState<string | null>(null)
  const [showConfigModal, setShowConfigModal] = useState(false)
  const [customOpencostUrl, setCustomOpencostUrl] = useState('')
  const [configSaving, setConfigSaving] = useState(false)

  const fetchK8s = useCallback(async () => {
    abortRef.current?.abort()
    const controller = new AbortController()
    abortRef.current = controller

    setLoading(true)
    try {
      const [effRes, allocRes, recRes, statusRes, autoRes] = await Promise.allSettled([
        client.get<K8sEfficiency>(`/api/v2/kubernetes/efficiency?currency=${currency}&rate=84.0`, {
          signal: controller.signal,
        }),
        client.get<K8sAllocation[] | { allocations?: K8sAllocation[] }>(
          `/api/v2/kubernetes/allocations?currency=${currency}&rate=84.0`,
          { signal: controller.signal }
        ),
        client.get<K8sRecommendation[] | { recommendations?: K8sRecommendation[] }>(
          `/api/v2/kubernetes/recommendations?currency=${currency}&rate=84.0`,
          { signal: controller.signal }
        ),
        client.get<K8sStatus>('/api/v2/kubernetes/status', { signal: controller.signal }),
        client.get<{ findings?: K8sAutoscalingFinding[] }>('/api/v2/kubernetes/autoscaling/audit', {
          signal: controller.signal,
        }),
      ])
      if (controller.signal.aborted) return

      if (effRes.status === 'fulfilled') setEfficiency(effRes.value)
      if (allocRes.status === 'fulfilled') {
        const a = allocRes.value
        setAllocations(Array.isArray(a) ? a : Array.isArray(a?.allocations) ? a.allocations : [])
      }
      if (recRes.status === 'fulfilled') {
        const r = recRes.value
        setRecommendations(Array.isArray(r) ? r : Array.isArray(r?.recommendations) ? r.recommendations : [])
      }
      if (statusRes.status === 'fulfilled') {
        setStatus(statusRes.value)
        if (statusRes.value?.opencost_url) setCustomOpencostUrl(statusRes.value.opencost_url)
      }
      if (autoRes.status === 'fulfilled') {
        setAutoscalingAudit(Array.isArray(autoRes.value?.findings) ? autoRes.value.findings : [])
      }
    } catch (err) {
      if (!isAbortError(err)) {
        console.error('Failed to load Kubernetes data:', err)
      }
    } finally {
      if (!controller.signal.aborted) setLoading(false)
    }
  }, [client, currency])

  useEffect(() => {
    void fetchK8s()
    return () => {
      abortRef.current?.abort()
    }
  }, [fetchK8s])

  const handleSyncTelemetry = async () => {
    setSyncing(true)
    try {
      await client.post('/api/v2/kubernetes/sync')
      await fetchK8s()
    } catch (e) {
      console.error('Telemetry sync failed:', e)
    } finally {
      setSyncing(false)
    }
  }

  const handleSaveConfig = async () => {
    setConfigSaving(true)
    try {
      await client.post('/api/v2/kubernetes/config', {
        opencost_url: customOpencostUrl,
        mode: 'realtime',
      })
      setShowConfigModal(false)
      await fetchK8s()
    } catch (e) {
      console.error('Config save failed:', e)
    } finally {
      setConfigSaving(false)
    }
  }

  const handleClearDemoData = async () => {
    setClearing(true)
    try {
      await client.post('/api/v2/kubernetes/clear-demo')
      await fetchK8s()
    } catch (e) {
      console.error('Clear demo failed:', e)
    } finally {
      setClearing(false)
    }
  }

  const namespaces = useMemo(() => {
    const set = new Set<string>()
    allocations.forEach((a) => {
      if (a.namespace) set.add(a.namespace)
    })
    return ['all', ...Array.from(set)]
  }, [allocations])

  const filteredAllocations = useMemo(() => {
    if (selectedNamespace === 'all') return allocations
    return allocations.filter((a) => a.namespace === selectedNamespace)
  }, [allocations, selectedNamespace])

  const isConnected = Boolean(status?.connected)
  const providerLabel =
    status?.provider === 'opencost'
      ? 'Live OpenCost API'
      : status?.provider === 'kubectl'
      ? 'Live Kubernetes Cluster (kubectl)'
      : status?.provider === 'ingested'
      ? 'Live Ingested Telemetry'
      : status?.provider === 'demo'
      ? 'Demo Simulation'
      : 'No Live Telemetry Stream'

  return (
    <>
      <SectionTitle
        eyebrow="Container FinOps"
        title="Kubernetes & OpenCost Workload Allocation"
        description="Real-time container-level resource rightsizing, idle waste attribution, and 1-click YAML patch diffs."
        status={
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="outline"
              className={
                isConnected
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                  : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
              }
            >
              <span
                className={`mr-1.5 inline-block size-1.5 rounded-full ${
                  isConnected ? 'bg-emerald-600 dark:bg-emerald-400 animate-pulse' : 'bg-amber-600 dark:bg-amber-400'
                }`}
                aria-hidden="true"
              />
              {providerLabel}
            </Badge>
            <Badge variant="outline" className="border-border bg-muted text-foreground text-xs">
              OpenCost FOCUS 1.0
            </Badge>
          </div>
        }
      />

      <div className="mb-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-border bg-card p-4">
        <div className="flex items-center gap-3">
          <div
            className={`flex size-9 shrink-0 items-center justify-center rounded-lg border border-border ${
              isConnected
                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'bg-muted text-muted-foreground'
            }`}
          >
            <Cpu className="size-4" aria-hidden="true" />
          </div>
          <div>
            <div className="text-xs font-medium text-foreground">
              {isConnected ? (
                <span>
                  Connected:{' '}
                  <span className="font-mono font-semibold text-foreground">
                    {status?.cluster_name || 'Kubernetes Cluster'}
                  </span>{' '}
                  via{' '}
                  <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                    {status?.provider?.toUpperCase()}
                  </span>
                </span>
              ) : (
                <span>
                  Cluster Stream:{' '}
                  <span className="text-muted-foreground">Waiting for Live OpenCost / K8s Telemetry</span>
                </span>
              )}
            </div>
            <div className="text-[11px] text-muted-foreground">
              {status?.last_sync
                ? `Last Synced: ${new Date(status.last_sync).toLocaleTimeString()}`
                : 'No active cluster telemetry stream'}
              {status?.opencost_url && ` • Endpoint: ${status.opencost_url}`}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            disabled={syncing}
            onClick={() => void handleSyncTelemetry()}
            className="border-border bg-background text-xs text-foreground hover:bg-muted"
          >
            <RefreshCw className={`mr-1.5 size-3.5 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
            {syncing ? 'Syncing...' : 'Sync Telemetry'}
          </Button>

          <Button
            size="sm"
            variant="outline"
            onClick={() => setShowConfigModal(true)}
            className="border-border bg-background text-xs text-foreground hover:bg-muted"
          >
            <Settings className="mr-1.5 size-3.5 text-muted-foreground" aria-hidden="true" />
            Configure Endpoint
          </Button>

          {status?.provider === 'demo' && (
            <Button
              size="sm"
              variant="outline"
              disabled={clearing}
              onClick={() => void handleClearDemoData()}
              className="border-amber-500/40 bg-amber-500/10 text-xs text-amber-800 dark:text-amber-300 hover:bg-amber-500/20"
            >
              {clearing ? 'Clearing...' : 'Remove Mock Data'}
            </Button>
          )}
        </div>
      </div>

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Cluster Efficiency</span>
              <Cpu className="size-4 text-foreground" aria-hidden="true" />
            </div>
            <div className="mt-3 text-2xl font-bold text-foreground">
              {efficiency?.overall_efficiency_pct ? `${efficiency.overall_efficiency_pct.toFixed(1)}%` : '0.0%'}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">Active utilization vs requests</div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Monthly Requested</span>
              <CircleDollarSign className="size-4 text-muted-foreground" aria-hidden="true" />
            </div>
            <div className="mt-3 text-2xl font-bold text-foreground">
              {formatCurrency(efficiency?.monthly_requested_cost || 0.0, currency)}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">Allocated cluster cost/mo</div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Recoverable Idle Waste</span>
              <AlertTriangle className="size-4 text-amber-700 dark:text-amber-400" aria-hidden="true" />
            </div>
            <div className="mt-3 text-2xl font-bold text-amber-800 dark:text-amber-300">
              {formatCurrency(efficiency?.monthly_idle_waste || 0.0, currency)}/mo
            </div>
            <div className="mt-1 text-xs text-muted-foreground">Unused reserved CPU & memory</div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Active Workloads</span>
              <Server className="size-4 text-emerald-700 dark:text-emerald-400" aria-hidden="true" />
            </div>
            <div className="mt-3 text-2xl font-bold text-foreground">
              {formatInteger(efficiency?.total_workloads || allocations.length || 0)}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              Across {namespaces.length > 1 ? namespaces.length - 1 : 0} namespaces
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="mb-6">
        <div className="mb-3 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <h2 className="text-base sm:text-lg font-semibold tracking-tight text-foreground">
            Overprovisioned Workloads & Rightsizing Recommendations
          </h2>
          <Badge variant="outline" className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 w-fit">
            {recommendations.length} Actionable Rightsizing Diffs
          </Badge>
        </div>
        {loading ? (
          <div
            role="status"
            aria-busy="true"
            aria-label="Loading rightsizing recommendations"
            className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
          >
            {Array.from({ length: 3 }).map((_, i) => (
              <Card key={i} className="border-border bg-card p-5 space-y-3">
                <Skeleton className="h-5 w-24" />
                <Skeleton className="h-6 w-3/4" />
                <Skeleton className="h-16 w-full" />
                <Skeleton className="h-8 w-28 ml-auto" />
              </Card>
            ))}
          </div>
        ) : recommendations.length === 0 ? (
          <EmptyState
            icon={Layers}
            title="All Workloads Optimized"
            description="Kubernetes CPU and memory requests align with actual telemetry. No rightsizing required."
            className="my-4 py-10"
          />
        ) : (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {recommendations.map((rec, idx) => (
              <Card key={`${rec.workload}-${idx}`} className="border-border bg-card">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between">
                    <Badge variant="outline" className="border-border text-xs">
                      {rec.namespace}
                    </Badge>
                    <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                      +{formatCurrency(rec.monthly_savings, currency)}/mo
                    </span>
                  </div>
                  <CardTitle className="pt-2 text-base font-semibold">{rec.workload}</CardTitle>
                </CardHeader>
                <CardContent className="flex flex-col gap-3 text-xs">
                  <div className="grid grid-cols-2 gap-2 rounded-lg border border-border bg-muted/40 p-2.5">
                    <div>
                      <span className="text-muted-foreground">CPU Request:</span>
                      <div className="font-mono font-medium text-foreground">
                        {rec.current_cpu} → <span className="text-emerald-700 dark:text-emerald-300">{rec.recommended_cpu}</span>
                      </div>
                    </div>
                    <div>
                      <span className="text-muted-foreground">RAM Request:</span>
                      <div className="font-mono font-medium text-foreground">
                        {rec.current_memory} → <span className="text-emerald-700 dark:text-emerald-300">{rec.recommended_memory}</span>
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-muted-foreground">
                      Kind: <b>{rec.kind || 'Deployment'}</b>
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="border-border bg-background text-xs text-foreground hover:bg-muted"
                      onClick={() => setActiveYamlDiff(rec.yaml_diff)}
                    >
                      View YAML Diff
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>

      <Card className="border-border bg-card">
        <CardHeader className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <CardTitle className="text-base font-semibold">Workload Allocations by Namespace</CardTitle>
          <div className="flex items-center gap-2">
            <label htmlFor="k8s-ns-filter" className="text-xs text-muted-foreground">
              Filter Namespace:
            </label>
            <Select
              value={selectedNamespace}
              onValueChange={(val: string | null) => {
                if (val) setSelectedNamespace(val)
              }}
            >
              <SelectTrigger id="k8s-ns-filter" className="h-8 w-36 border-border bg-background text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {namespaces.map((ns) => (
                  <SelectItem key={ns} value={ns}>
                    {ns.toUpperCase()}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <TableSkeleton rows={5} cols={8} />
          ) : filteredAllocations.length === 0 ? (
            selectedNamespace !== 'all' ? (
              <EmptyState
                icon={Server}
                title="No Workload Allocations Found"
                description={`No pods or deployments found in namespace "${selectedNamespace}".`}
                action={
                  <Button variant="outline" size="sm" onClick={() => setSelectedNamespace('all')}>
                    Show all namespaces
                  </Button>
                }
                className="my-4 border-0"
              />
            ) : (
              <div role="status" className="rounded-xl border border-dashed border-border bg-muted/20 p-8 text-center my-4">
                <div className="mx-auto flex size-12 items-center justify-center rounded-xl border border-border bg-muted text-foreground mb-4">
                  <Cpu className="size-6" aria-hidden="true" />
                </div>
                <h3 className="text-base font-semibold text-foreground">Waiting for Live Kubernetes Telemetry</h3>
                <p className="mt-1.5 max-w-md mx-auto text-xs text-muted-foreground">
                  CloudPulse is running in 100% real-time mode with all mock data removed. Connect your OpenCost endpoint or trigger a cluster scan to stream live pod allocations.
                </p>
                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <Button
                    size="sm"
                    onClick={() => setShowConfigModal(true)}
                    className="bg-primary text-primary-foreground hover:opacity-90 text-xs font-medium"
                  >
                    <Settings className="mr-1.5 size-3.5" aria-hidden="true" />
                    Configure OpenCost Endpoint
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={syncing}
                    onClick={() => void handleSyncTelemetry()}
                    className="border-border bg-background text-xs text-foreground hover:bg-muted"
                  >
                    <RefreshCw className={`mr-1.5 size-3.5 ${syncing ? 'animate-spin' : ''}`} aria-hidden="true" />
                    {syncing ? 'Scanning Cluster...' : 'Scan Cluster (kubectl)'}
                  </Button>
                </div>
              </div>
            )
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-border hover:bg-transparent">
                    <TableHead className="text-xs">Workload</TableHead>
                    <TableHead className="text-xs">Namespace</TableHead>
                    <TableHead className="text-xs">Kind</TableHead>
                    <TableHead className="text-xs text-right">CPU (Req / Util)</TableHead>
                    <TableHead className="text-xs text-right">RAM (Req / Util)</TableHead>
                    <TableHead className="text-xs text-right">Monthly Spend</TableHead>
                    <TableHead className="text-xs text-right">Idle Waste</TableHead>
                    <TableHead className="text-xs text-right">Efficiency</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredAllocations.map((alloc, idx) => (
                    <TableRow key={`${alloc.workload}-${idx}`} className="border-border">
                      <TableCell className="font-mono text-xs font-semibold text-foreground">
                        {alloc.workload}
                      </TableCell>
                      <TableCell className="text-xs">{alloc.namespace}</TableCell>
                      <TableCell className="text-xs">{alloc.kind}</TableCell>
                      <TableCell className="text-right font-mono text-xs">
                        {alloc.requested_cpu_cores} / {alloc.utilized_cpu_cores}
                      </TableCell>
                      <TableCell className="text-right font-mono text-xs">
                        {alloc.requested_ram_gib}G / {alloc.utilized_ram_gib}G
                      </TableCell>
                      <TableCell className="text-right font-semibold text-xs">
                        {formatCurrency(alloc.monthly_requested_cost, currency)}
                      </TableCell>
                      <TableCell className="text-right text-xs font-semibold text-amber-800 dark:text-amber-300">
                        {formatCurrency(alloc.monthly_idle_waste, currency)}
                      </TableCell>
                      <TableCell className="text-right text-xs">
                        <Badge
                          variant="outline"
                          className={
                            (alloc.overall_efficiency_pct ?? 0) > 60
                              ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                              : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                          }
                        >
                          {alloc.overall_efficiency_pct?.toFixed(1)}%
                        </Badge>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>

      {autoscalingAudit.length > 0 && (
        <Card className="mt-4 border-border bg-card">
          <CardHeader className="pb-3">
            <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base font-semibold">
              <span className="flex items-center gap-2">
                <Layers className="size-4 text-foreground" aria-hidden="true" />
                Autoscaling & Trough-Aware Floor Audit ({autoscalingAudit.length})
              </span>
              {Number(efficiency?.monthly_gpu_cost ?? 0) > 0 && (
                <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300 font-mono text-xs">
                  GPU Spend: {formatCurrency(efficiency?.monthly_gpu_cost, currency)}/mo
                </Badge>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {autoscalingAudit.map((finding) => (
              <div
                key={finding.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-border bg-muted/20 p-3 text-xs"
              >
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="border-border bg-muted text-foreground text-[10px]">
                      {finding.type || finding.category}
                    </Badge>
                    <span className="font-semibold text-foreground">{finding.title}</span>
                  </div>
                  <p className="text-muted-foreground">{finding.description}</p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                    -{formatCurrency(Number(finding.monthly_savings ?? 0), currency)}/mo
                  </span>
                  {(finding.keda_yaml || finding.karpenter_yaml) && (
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 text-xs border-border"
                      onClick={() => setActiveYamlDiff(finding.keda_yaml || finding.karpenter_yaml || null)}
                    >
                      <FileCode className="mr-1 size-3" aria-hidden="true" />
                      View YAML
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Dialog open={!!activeYamlDiff} onOpenChange={() => setActiveYamlDiff(null)}>
        <DialogContent className="sm:max-w-3xl lg:max-w-4xl w-[95vw] max-h-[88vh] flex flex-col p-0 gap-0 border-border bg-background text-foreground shadow-2xl overflow-hidden">
          <DialogHeader className="p-6 pb-4 border-b border-border shrink-0">
            <DialogTitle className="flex items-center gap-2 text-base">
              <FileCode className="size-4 text-foreground" aria-hidden="true" />
              1-Click Kubernetes Rightsizing YAML Patch
            </DialogTitle>
            <DialogDescription>
              Review the production YAML resource request diff generated against real-world P95 utilization.
            </DialogDescription>
          </DialogHeader>
          <div className="overflow-y-auto px-6 py-4 flex-1">
            <div className="relative">
              <pre className="max-h-96 overflow-auto rounded-lg border border-border bg-muted p-4 font-mono text-xs text-foreground">
                {activeYamlDiff}
              </pre>
              <Button
                size="sm"
                variant="outline"
                aria-label="Copy YAML patch"
                className="absolute right-3 top-3 border-border bg-background text-xs hover:bg-muted"
                onClick={() => {
                  if (activeYamlDiff) void yamlCopy.copy(activeYamlDiff)
                }}
              >
                {yamlCopy.copied ? (
                  <Check className="mr-1 size-3 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
                ) : (
                  <Copy className="mr-1 size-3" aria-hidden="true" />
                )}
                {yamlCopy.copied ? 'Copied' : 'Copy Patch'}
              </Button>
            </div>
          </div>
          <div className="px-6 py-3.5 border-t border-border bg-muted/20 shrink-0 flex justify-end">
            <Button
              size="sm"
              className="bg-primary text-primary-foreground hover:opacity-90 font-semibold"
              onClick={() => setActiveYamlDiff(null)}
            >
              Done
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showConfigModal} onOpenChange={setShowConfigModal}>
        <DialogContent className="border-border bg-background text-foreground sm:max-w-xl w-[95vw] max-h-[90vh] overflow-y-auto p-6 shadow-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base">
              <Settings className="size-4 text-foreground" aria-hidden="true" />
              Configure Live OpenCost Telemetry
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Connect CloudPulse directly to your live Kubernetes cluster OpenCost API or in-cluster proxy.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <label htmlFor="opencost-url-input" className="text-xs font-medium text-foreground">
                OpenCost Allocation Endpoint
              </label>
              <Input
                id="opencost-url-input"
                value={customOpencostUrl}
                onChange={(e) => setCustomOpencostUrl(e.target.value)}
                placeholder="http://localhost:9003"
                className="font-mono text-xs border-border bg-background"
              />
              <p className="text-[11px] text-muted-foreground">
                Default OpenCost port is 9003. When using port-forward:{' '}
                <code className="font-mono text-foreground">kubectl port-forward -n opencost svc/opencost 9003:9003</code>
              </p>
            </div>

            <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs space-y-2">
              <div className="font-semibold text-foreground">How to stream real-time cluster telemetry:</div>
              <div className="text-[11px] text-muted-foreground space-y-1">
                <div>
                  1. <b>Install OpenCost</b>:{' '}
                  <code className="font-mono text-foreground">
                    helm install opencost --repo https://opencost.github.io/opencost-helm-chart opencost --namespace opencost --create-namespace
                  </code>
                </div>
                <div>
                  2. <b>Port-Forward</b>:{' '}
                  <code className="font-mono text-foreground">
                    kubectl port-forward -n opencost svc/opencost 9003:9003
                  </code>
                </div>
                <div>
                  3. <b>Direct Scan</b>: If your kubectl has an active context, CloudPulse automatically discovers pods, deployments, and node allocations.
                </div>
              </div>
            </div>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button variant="ghost" size="sm" onClick={() => setShowConfigModal(false)}>
              Cancel
            </Button>
            <Button
              size="sm"
              disabled={configSaving}
              onClick={() => void handleSaveConfig()}
              className="bg-primary text-primary-foreground hover:opacity-90 font-semibold"
            >
              {configSaving ? 'Connecting...' : 'Connect & Sync'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

export default KubernetesView

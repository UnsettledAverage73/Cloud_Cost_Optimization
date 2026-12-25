'use client'

import { useState, useMemo, useEffect } from 'react'
import {
  Boxes,
  ChevronLeft,
  ChevronRight,
  Cloud,
  Database,
  Download,
  Globe,
  HardDrive,
  Layers,
  Monitor,
  MoreHorizontal,
  Power,
  Search,
  Server,
  SlidersHorizontal,
  Users,
  Zap,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { EmptyState, TableSkeleton } from '@/components/empty-state'
import {
  buildNodeCategorization,
  filterAndPaginateNodes,
  getNodeDepartment,
  getNodeOsDistro,
} from '@/lib/categorization'
import { InstanceMiniHeatmapStrip } from '@/components/dashboard/InstanceHeatmapPanel'
import type { HeatmapMetricKey } from '@/lib/heatmap'
import { SectionTitle, SectionStatusBadge } from '@/components/dashboard'
import { formatCurrency } from '@/lib/formatters'
import { useDashboardStore } from '@/stores/useDashboardStore'
import type {
  CloudFrontDistributionItem,
  CompleteInventoryData,
  ComputeNode,
  Currency,
  DynamoDbTableItem,
  EcsClusterItem,
  LambdaFunctionItem,
  Route53ZoneItem,
  UniversalResource,
} from '@/types/dashboard'

export function normalizeLambdaItem(fn: LambdaFunctionItem) {
  return {
    functionName: fn.function_name || fn.FunctionName || '—',
    functionArn: fn.function_arn || fn.arn || fn.FunctionArn || '',
    runtime: fn.runtime || fn.Runtime || '—',
    region: fn.region || '—',
    memorySize: fn.memory_size ?? fn.memory_mb ?? fn.MemorySize,
    timeout: fn.timeout ?? fn.Timeout,
  }
}

export function normalizeDynamoDbItem(table: DynamoDbTableItem) {
  return {
    tableName: table.table_name || table.TableName || '—',
    status: table.status || table.TableStatus || 'ACTIVE',
    region: table.region || '—',
    billingMode: table.billing_mode || '—',
  }
}

export function normalizeEcsClusterItem(cluster: EcsClusterItem | string) {
  if (typeof cluster === 'string') {
    return {
      clusterName: cluster.includes('/') ? cluster.split('/').pop() || cluster : cluster,
      clusterArn: cluster,
      status: 'ACTIVE',
      region: '—',
      activeServicesCount: 0,
      runningTasksCount: 0,
    }
  }
  return {
    clusterName:
      cluster.cluster_name || cluster.clusterName || cluster.cluster_arn || cluster.clusterArn || '—',
    clusterArn: cluster.cluster_arn || cluster.clusterArn || '',
    status: cluster.status || 'ACTIVE',
    region: cluster.region || '—',
    activeServicesCount: cluster.active_services_count ?? cluster.activeServicesCount ?? 0,
    runningTasksCount: cluster.running_tasks_count ?? cluster.runningTasksCount ?? 0,
  }
}

export function normalizeCloudFrontItem(dist: CloudFrontDistributionItem) {
  return {
    distributionId: dist.distribution_id || dist.id || dist.Id || '—',
    arn: dist.arn || '',
    domainName: dist.domain_name || dist.DomainName || '—',
    status: dist.status || dist.Status || '—',
    enabled: dist.enabled ?? dist.Enabled ?? true,
  }
}

export function normalizeRoute53ZoneItem(zone: Route53ZoneItem) {
  return {
    hostedZoneId: zone.hosted_zone_id || zone.id || zone.Id || '—',
    name: zone.name || zone.Name || '—',
    isPrivate: Boolean(zone.is_private ?? zone.private_zone ?? false),
    recordSetCount: zone.resource_record_set_count ?? zone.record_set_count ?? zone.ResourceRecordSetCount ?? 0,
  }
}

export function normalizeUniversalResourceItem(res: UniversalResource) {
  const arn = res.arn || res.resource_arn || res.ResourceARN || '—'
  const source =
    Array.isArray(res.sources) && res.sources.length > 0
      ? res.sources.join(', ')
      : res.source || 'resourcegroupstaggingapi'
  return {
    arn,
    service: res.service || 'aws',
    resourceType: res.resource_type || res.type || 'resource',
    displayName: res.name || res.tags?.Name || res.resource_id || arn,
    region: res.region || 'global',
    source,
  }
}

interface InventoryViewProps {
  accessMode?: string
  search: string
  setSearch: (search: string) => void
  status: string
  setStatus: (status: string) => void
  filteredNodes: ComputeNode[]
  setSelectedNode: (node: ComputeNode | null) => void
  completeInventory?: CompleteInventoryData | null
  sectionStatus?: 'idle' | 'loading' | 'ready' | 'partial' | 'error'
  apiUrl: (path: string) => string
  currency?: Currency
}

export function InventoryView({
  search,
  setSearch,
  status,
  setStatus,
  filteredNodes = [],
  setSelectedNode,
  completeInventory: completeInventoryProp,
  sectionStatus = 'idle',
  apiUrl,
  currency = 'USD',
}: InventoryViewProps) {
  const storeCompleteInventory = useDashboardStore((s) => s.completeInventory)
  const completeInventory =
    completeInventoryProp !== undefined ? completeInventoryProp : storeCompleteInventory
  const [inventoryTab, setInventoryTab] = useState<'compute' | 'serverless' | 'storage_edge' | 'universal'>('compute')
  const [regionFilter, setRegionFilter] = useState<string>('all')
  const [departmentFilter, setDepartmentFilter] = useState<string>('all')
  const [osFilter, setOsFilter] = useState<string>('all')
  const applyInstanceStateUpdate = useDashboardStore((s) => s.applyInstanceStateUpdate)
  const [turningOnId, setTurningOnId] = useState<string | null>(null)

  const handleTurnOnInstance = async (e: React.MouseEvent, node: ComputeNode) => {
    e.stopPropagation()
    setTurningOnId(node.instance_id)
    try {
      const res = await fetch(apiUrl(`/api/v1/instances/${encodeURIComponent(node.instance_id)}/start`), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dry_run: false, region: node.region }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data?.detail || data?.message || 'Failed to turn on instance')
      }
      const nextState = data?.state || 'running'
      applyInstanceStateUpdate(node.instance_id, nextState, { region: node.region })
    } catch {
      // Errors surface via live telemetry/drawer feedback if needed
    } finally {
      setTurningOnId(null)
    }
  }

  const [computePage, setComputePage] = useState<number>(1)
  const [computePageSize, setComputePageSize] = useState<number>(25)
  const [heatmapMetric, setHeatmapMetric] = useState<HeatmapMetricKey>('cpu')

  const nodeCategorization = useMemo(
    () => buildNodeCategorization(Array.isArray(filteredNodes) ? filteredNodes : []),
    [filteredNodes]
  )

  const {
    filtered: categorizedNodes,
    pageItems: pagedNodes,
    page: safeComputePage,
    totalPages: totalComputePages,
  } = useMemo(
    () =>
      filterAndPaginateNodes(Array.isArray(filteredNodes) ? filteredNodes : [], {
        department: departmentFilter,
        osDistro: osFilter,
        region: regionFilter,
        page: computePage,
        pageSize: computePageSize,
      }),
    [filteredNodes, departmentFilter, osFilter, regionFilter, computePage, computePageSize]
  )

  useEffect(() => {
    setComputePage(1)
  }, [search, status, departmentFilter, osFilter, regionFilter, computePageSize])

  const pdfUrl = typeof apiUrl === 'function'
    ? apiUrl(`/api/v2/analytics/pov/report.pdf?currency=${currency || 'USD'}&inline=true`)
    : `/api/v2/analytics/pov/report.pdf?currency=${currency || 'USD'}&inline=true`

  const scannedRegions = completeInventory?.scanned_regions || []
  const lambdaFunctions = completeInventory?.lambda_functions || []
  const dynamodbTables = completeInventory?.dynamodb_tables || []
  const ecsClusters = completeInventory?.ecs_clusters || []
  const cloudfrontDistributions = completeInventory?.cloudfront_distributions || []
  const route53Zones = completeInventory?.route53_zones || []
  const universalResources = completeInventory?.universal_inventory || []
  const s3Buckets = completeInventory?.s3_buckets || []
  const rdsInstances = completeInventory?.rds_instances || []

  const q = (search || '').toLowerCase()
  const matchesSearchAndRegion = (item: any, nameFields: string[]) => {
    const region = item?.region || 'global'
    if (regionFilter !== 'all' && region !== regionFilter) return false
    if (!q) return true
    if (typeof item === 'string') return item.toLowerCase().includes(q)
    return nameFields.some((f) => String(item?.[f] || '').toLowerCase().includes(q))
  }

  const filteredLambdas = useMemo(
    () =>
      lambdaFunctions.filter((fn) =>
        matchesSearchAndRegion(fn, [
          'function_name',
          'FunctionName',
          'function_arn',
          'arn',
          'FunctionArn',
          'runtime',
          'Runtime',
          'region',
        ])
      ),
    [lambdaFunctions, q, regionFilter]
  )
  const filteredDynamo = useMemo(
    () =>
      dynamodbTables.filter((t) =>
        matchesSearchAndRegion(t, ['table_name', 'TableName', 'region', 'billing_mode', 'status', 'TableStatus'])
      ),
    [dynamodbTables, q, regionFilter]
  )
  const filteredEcs = useMemo(
    () =>
      ecsClusters.filter((c) =>
        matchesSearchAndRegion(c, ['cluster_name', 'clusterName', 'cluster_arn', 'clusterArn', 'region'])
      ),
    [ecsClusters, q, regionFilter]
  )
  const filteredCloudFront = useMemo(
    () =>
      cloudfrontDistributions.filter((d) =>
        matchesSearchAndRegion(d, [
          'distribution_id',
          'id',
          'Id',
          'arn',
          'domain_name',
          'DomainName',
          'status',
          'Status',
          'price_class',
        ])
      ),
    [cloudfrontDistributions, q, regionFilter]
  )
  const filteredRoute53 = useMemo(
    () => route53Zones.filter((z) => matchesSearchAndRegion(z, ['name', 'Name', 'hosted_zone_id', 'id', 'Id'])),
    [route53Zones, q, regionFilter]
  )
  const filteredUniversal = useMemo(
    () =>
      universalResources.filter((r) =>
        matchesSearchAndRegion(r, [
          'name',
          'resource_id',
          'service',
          'resource_type',
          'type',
          'arn',
          'resource_arn',
          'ResourceARN',
          'region',
          'owning_account_id',
        ])
      ),
    [universalResources, q, regionFilter]
  )

  return (
    <>
      <SectionTitle
        eyebrow="Inventory"
        title="Compute & storage"
        description="Track every node, volume, and exposure across your estate."
        status={<SectionStatusBadge status={sectionStatus} />}
        action={
          <a href={pdfUrl} target="_blank" rel="noopener noreferrer">
            <Button variant="outline" className="border-sky-500/30 text-sky-700 dark:text-sky-300 hover:bg-sky-500/10 text-xs font-medium">
              <Download className="mr-1.5 size-3.5" />Export Complete Cost & Inventory PDF
            </Button>
          </a>
        }
      />
      <div className="mb-4 flex flex-col sm:flex-row gap-3">
        <div className="relative w-full sm:flex-1">
          <Search className="absolute left-3 top-2.5 size-4 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search instances, IDs, IPs, types..."
            className="border-border bg-card pl-9 text-sm focus:border-sky-500/50 shadow-xs"
          />
        </div>
        <Select value={status} onValueChange={(val) => setStatus(val ?? 'all')}>
          <SelectTrigger className="w-full sm:w-40 border-border bg-card text-sm shadow-xs">
            <SlidersHorizontal className="mr-2 size-3.5 text-muted-foreground" />
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="running">Running</SelectItem>
            <SelectItem value="stopped">Stopped</SelectItem>
            <SelectItem value="orphaned">Orphaned</SelectItem>
          </SelectContent>
        </Select>
        {scannedRegions.length > 0 && (
          <Select value={regionFilter} onValueChange={(val) => setRegionFilter(val ?? 'all')}>
            <SelectTrigger className="w-full sm:w-44 border-border bg-card text-sm shadow-xs font-mono">
              <Globe className="mr-2 size-3.5 text-muted-foreground" />
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All regions ({scannedRegions.length})</SelectItem>
              {scannedRegions.map((reg) => (
                <SelectItem key={reg} value={reg}>{reg}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
      </div>

      {/* Complete Multi-Region Cloud Inventory Summary */}
      <Card className="mb-5 border border-border bg-card shadow-xs">
        <CardHeader className="pb-3 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Cloud className="size-4 text-sky-600 dark:text-sky-400" />
              Complete Multi-Region Cloud Inventory
            </CardTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              {scannedRegions.length > 0
                ? `Scanned ${scannedRegions.length} region${scannedRegions.length === 1 ? '' : 's'}: ${scannedRegions.slice(0, 6).join(', ')}${scannedRegions.length > 6 ? ` +${scannedRegions.length - 6} more` : ''}`
                : 'Unified discovery across EC2, Lambda, DynamoDB, ECS, CloudFront, Route53, and Resource Tagging API.'}
            </p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            <Badge variant="outline" className="text-[11px] font-mono">EC2: {categorizedNodes.length}</Badge>
            <Badge variant="outline" className="text-[11px] font-mono">Tagged: {nodeCategorization.taggingCoveragePct}%</Badge>
            <Badge variant="outline" className="text-[11px] font-mono">Lambda: {lambdaFunctions.length}</Badge>
            <Badge variant="outline" className="text-[11px] font-mono">DynamoDB: {dynamodbTables.length}</Badge>
            <Badge variant="outline" className="text-[11px] font-mono">ECS: {ecsClusters.length}</Badge>
            <Badge variant="outline" className="text-[11px] font-mono">CloudFront: {cloudfrontDistributions.length}</Badge>
            <Badge variant="outline" className="text-[11px] font-mono">Route53: {route53Zones.length}</Badge>
            <Badge variant="outline" className="text-[11px] font-mono">S3: {s3Buckets.length}</Badge>
            <Badge variant="outline" className="text-[11px] font-mono">RDS: {rdsInstances.length}</Badge>
            <Badge variant="outline" className="border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300 text-[11px] font-mono">
              Universal: {universalResources.length}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="pt-0">
          <Tabs value={inventoryTab} onValueChange={(v) => setInventoryTab(v as any)}>
            <TabsList className="grid w-full grid-cols-2 sm:grid-cols-4 h-auto gap-1 p-1">
              <TabsTrigger value="compute" className="text-xs py-1.5">
                <Server className="size-3.5" />EC2 Compute ({categorizedNodes.length})
              </TabsTrigger>
              <TabsTrigger value="serverless" className="text-xs py-1.5">
                <Zap className="size-3.5" />Lambda, DynamoDB &amp; ECS ({filteredLambdas.length + filteredDynamo.length + filteredEcs.length})
              </TabsTrigger>
              <TabsTrigger value="storage_edge" className="text-xs py-1.5">
                <Globe className="size-3.5" />CloudFront &amp; Route53 ({filteredCloudFront.length + filteredRoute53.length})
              </TabsTrigger>
              <TabsTrigger value="universal" className="text-xs py-1.5">
                <Layers className="size-3.5" />Universal Resources ({filteredUniversal.length})
              </TabsTrigger>
            </TabsList>

            <TabsContent value="compute" className="mt-4 space-y-3">
              {/* Multi-Dimensional AWS Tag (Department / Group) & Operating System Facets */}
              {Array.isArray(filteredNodes) && filteredNodes.length > 0 && (
                <div className="rounded-xl border border-border bg-muted/20 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted-foreground mr-1">
                      <Users className="size-3.5 text-sky-500" />AWS Group / Dept:
                    </span>
                    <button
                      type="button"
                      onClick={() => setDepartmentFilter('all')}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${
                        departmentFilter === 'all'
                          ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/40'
                          : 'bg-card text-muted-foreground border-border hover:text-foreground'
                      }`}
                    >
                      All ({nodeCategorization.totalCount})
                    </button>
                    {nodeCategorization.departments.map((dept) => (
                      <button
                        key={dept.name}
                        type="button"
                        onClick={() => setDepartmentFilter(departmentFilter === dept.name ? 'all' : dept.name)}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${
                          departmentFilter.toLowerCase() === dept.name.toLowerCase()
                            ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/40'
                            : 'bg-card text-muted-foreground border-border hover:text-foreground'
                        }`}
                      >
                        {dept.name} ({dept.count}) · {formatCurrency(dept.monthlyCost, currency)}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted-foreground mr-1">
                      <Monitor className="size-3.5 text-indigo-500" />Operating System:
                    </span>
                    <button
                      type="button"
                      onClick={() => setOsFilter('all')}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${
                        osFilter === 'all'
                          ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/40'
                          : 'bg-card text-muted-foreground border-border hover:text-foreground'
                      }`}
                    >
                      All OS ({nodeCategorization.totalCount})
                    </button>
                    {nodeCategorization.osDistros.map((os) => (
                      <button
                        key={os.name}
                        type="button"
                        onClick={() => setOsFilter(osFilter === os.name ? 'all' : os.name)}
                        className={`px-2 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${
                          osFilter.toLowerCase() === os.name.toLowerCase()
                            ? 'bg-indigo-500/15 text-indigo-700 dark:text-indigo-300 border-indigo-500/40'
                            : 'bg-card text-muted-foreground border-border hover:text-foreground'
                        }`}
                      >
                        {os.name} ({os.count})
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-border/60">
                    <span className="text-[11px] text-muted-foreground">
                      Each row includes a 24h per-instance thermal heatmap (click any instance for its full 7d × 24h matrix).
                    </span>
                    <div className="flex items-center gap-1">
                      {(['cpu', 'mem', 'disk', 'net_mb'] as HeatmapMetricKey[]).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setHeatmapMetric(m)}
                          className={`px-2 py-0.5 rounded text-[10px] font-medium border transition-colors ${
                            heatmapMetric === m
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/40'
                              : 'bg-card text-muted-foreground border-border hover:text-foreground'
                          }`}
                        >
                          {m === 'net_mb' ? 'Net' : m.toUpperCase()}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <Card className="overflow-hidden border border-border bg-card shadow-xs">
        {sectionStatus === 'loading' ? (
          <TableSkeleton rows={6} cols={9} />
        ) : categorizedNodes.length === 0 ? (
          <EmptyState
            icon={Server}
            title="No compute instances found"
            description={
              search || status !== 'all' || departmentFilter !== 'all' || osFilter !== 'all' || regionFilter !== 'all'
                ? 'No instances match your current filter criteria.'
                : 'No live EC2 nodes discovered in this connected region.'
            }
            action={
              search || status !== 'all' || departmentFilter !== 'all' || osFilter !== 'all' || regionFilter !== 'all' ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setSearch('')
                    setStatus('all')
                    setDepartmentFilter('all')
                    setOsFilter('all')
                    setRegionFilter('all')
                  }}
                >
                  Clear filters
                </Button>
              ) : undefined
            }
            className="my-6 border-0"
          />
        ) : (
          <>
          <Table>
            <TableHeader>
              <TableRow className="border-b border-border bg-muted/30 hover:bg-muted/30">
                <TableHead className="w-10" />
                <TableHead className="font-semibold text-foreground">Instance</TableHead>
                <TableHead className="font-semibold text-foreground">Group / OS</TableHead>
                <TableHead className="font-semibold text-foreground">24h Heatmap ({heatmapMetric === 'net_mb' ? 'NET' : heatmapMetric.toUpperCase()})</TableHead>
                <TableHead className="font-semibold text-foreground">Status</TableHead>
                <TableHead className="font-semibold text-foreground">Type</TableHead>
                <TableHead className="font-semibold text-foreground">Region</TableHead>
                <TableHead className="font-semibold text-foreground">Public IP</TableHead>
                <TableHead className="font-semibold text-foreground">Volumes</TableHead>
                <TableHead className="text-right font-semibold text-foreground">Monthly cost</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {pagedNodes.map((n: any) => {
                const dept = getNodeDepartment(n)
                const osDistro = getNodeOsDistro(n)
                return (
                <TableRow
                  key={n.instance_id}
                  onClick={() => setSelectedNode(n)}
                  className="cursor-pointer border-b border-border hover:bg-muted/50 transition-colors duration-150"
                >
                  <TableCell>
                    <input
                      type="checkbox"
                      aria-label={`Select ${n.name}`}
                      className="accent-sky-600 rounded"
                      onClick={(e) => e.stopPropagation()}
                    />
                  </TableCell>
                  <TableCell>
                    <div className="font-semibold text-foreground tracking-tight">{n.name}</div>
                    <div className="font-mono text-[11px] text-muted-foreground">{n.instance_id}</div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1">
                      <Badge variant="outline" className="border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300 text-[10px]">
                        {dept}
                      </Badge>
                      <Badge variant="outline" className="border-indigo-500/30 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 text-[10px]">
                        {osDistro}
                      </Badge>
                    </div>
                    {n.team && n.team !== 'unallocated' && (
                      <div className="text-[10px] text-muted-foreground mt-0.5 font-mono">team: {n.team}</div>
                    )}
                  </TableCell>
                  <TableCell>
                    <InstanceMiniHeatmapStrip node={n} metric={heatmapMetric} />
                  </TableCell>
                  <TableCell>
                    <span className="flex items-center gap-2 text-xs capitalize">
                      <span className="relative flex size-2">
                        {n.state === 'running' && (
                          <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                        )}
                        <span
                          className={`relative inline-flex rounded-full size-2 ${
                            n.state === 'running' ? 'bg-emerald-500' : n.state === 'stopped' ? 'bg-amber-500' : 'bg-rose-500'
                          }`}
                        />
                      </span>
                      <span className={n.state === 'running' ? 'text-emerald-700 dark:text-emerald-300 font-semibold' : 'text-muted-foreground'}>
                        {n.state}
                      </span>
                    </span>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline" className="border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300 font-mono text-[11px]">
                      {n.instance_type || n.type || '—'}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground font-medium">{n.region}</TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">{n.public_ip || '—'}</TableCell>
                  <TableCell className="text-xs text-muted-foreground font-medium">{n.volumes} attached</TableCell>
                  <TableCell className="text-right font-mono text-xs font-bold text-foreground">
                    {formatCurrency(Number(n.cost), currency)}
                  </TableCell>
                  <TableCell>
                    <div className="flex items-center justify-end gap-1">
                      {n.state === 'stopped' && (
                        <Button
                          variant="outline"
                          size="sm"
                          disabled={turningOnId === n.instance_id}
                          onClick={(e) => handleTurnOnInstance(e, n)}
                          className="h-7 px-2 text-[11px] font-semibold border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20"
                          title="Turn on stopped instance"
                        >
                          <Power className="size-3 mr-1" />
                          {turningOnId === n.instance_id ? 'Starting...' : 'Turn On'}
                        </Button>
                      )}
                      <Button variant="ghost" size="icon" aria-label="More actions" onClick={(e) => e.stopPropagation()}>
                        <MoreHorizontal className="size-4 text-muted-foreground" />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
                )
              })}
            </TableBody>
          </Table>
          <div className="flex flex-col sm:flex-row items-center justify-between gap-2 px-4 py-2.5 border-t border-border bg-muted/20 text-xs text-muted-foreground">
            <div>
              Showing {(safeComputePage - 1) * computePageSize + 1}–
              {Math.min(safeComputePage * computePageSize, categorizedNodes.length)} of {categorizedNodes.length} instances
            </div>
            <div className="flex items-center gap-2">
              <Select value={String(computePageSize)} onValueChange={(v) => setComputePageSize(Number(v || 25))}>
                <SelectTrigger className="h-7 w-24 text-xs bg-card">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="25">25 / page</SelectItem>
                  <SelectItem value="50">50 / page</SelectItem>
                  <SelectItem value="100">100 / page</SelectItem>
                </SelectContent>
              </Select>
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2"
                disabled={safeComputePage <= 1}
                onClick={() => setComputePage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft className="size-3.5" />
              </Button>
              <span className="font-mono text-[11px]">
                {safeComputePage} / {totalComputePages}
              </span>
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2"
                disabled={safeComputePage >= totalComputePages}
                onClick={() => setComputePage((p) => Math.min(totalComputePages, p + 1))}
              >
                <ChevronRight className="size-3.5" />
              </Button>
            </div>
          </div>
          </>
        )}
      </Card>
            </TabsContent>

            <TabsContent value="serverless" className="mt-4 space-y-4">
              {/* Lambda Functions */}
              <div className="rounded-xl border border-border overflow-hidden">
                <div className="bg-muted/30 px-4 py-2.5 text-xs font-semibold flex items-center gap-2 border-b border-border">
                  <Zap className="size-3.5 text-amber-500" />AWS Lambda Functions ({filteredLambdas.length})
                </div>
                {filteredLambdas.length === 0 ? (
                  <div className="p-4 text-xs text-muted-foreground">No Lambda functions discovered across scanned regions.</div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Function Name</TableHead>
                        <TableHead>Runtime</TableHead>
                        <TableHead>Region</TableHead>
                        <TableHead>Memory / Timeout</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredLambdas.map((rawFn, i) => {
                        const fn = normalizeLambdaItem(rawFn)
                        return (
                          <TableRow key={`${fn.functionArn || fn.functionName}-${i}`}>
                            <TableCell className="font-medium text-xs">{fn.functionName}</TableCell>
                            <TableCell className="font-mono text-xs">{fn.runtime}</TableCell>
                            <TableCell className="font-mono text-xs">{fn.region}</TableCell>
                            <TableCell className="font-mono text-xs">{fn.memorySize ?? '—'} MB / {fn.timeout ?? '—'}s</TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                )}
              </div>

              {/* DynamoDB Tables */}
              <div className="rounded-xl border border-border overflow-hidden">
                <div className="bg-muted/30 px-4 py-2.5 text-xs font-semibold flex items-center gap-2 border-b border-border">
                  <Database className="size-3.5 text-sky-500" />DynamoDB Tables ({filteredDynamo.length})
                </div>
                {filteredDynamo.length === 0 ? (
                  <div className="p-4 text-xs text-muted-foreground">No DynamoDB tables discovered across scanned regions.</div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Table Name</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Region</TableHead>
                        <TableHead>Billing Mode</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredDynamo.map((rawTable, i) => {
                        const t = normalizeDynamoDbItem(rawTable)
                        return (
                          <TableRow key={`${t.tableName}-${t.region}-${i}`}>
                            <TableCell className="font-medium text-xs">{t.tableName}</TableCell>
                            <TableCell className="text-xs">{t.status}</TableCell>
                            <TableCell className="font-mono text-xs">{t.region}</TableCell>
                            <TableCell className="font-mono text-xs">{t.billingMode}</TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                )}
              </div>

              {/* ECS Clusters */}
              <div className="rounded-xl border border-border overflow-hidden">
                <div className="bg-muted/30 px-4 py-2.5 text-xs font-semibold flex items-center gap-2 border-b border-border">
                  <Boxes className="size-3.5 text-emerald-500" />ECS Clusters ({filteredEcs.length})
                </div>
                {filteredEcs.length === 0 ? (
                  <div className="p-4 text-xs text-muted-foreground">No ECS clusters discovered across scanned regions.</div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Cluster</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Region</TableHead>
                        <TableHead>Services / Tasks</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredEcs.map((rawCluster, i) => {
                        const c = normalizeEcsClusterItem(rawCluster)
                        return (
                          <TableRow key={`${c.clusterArn || c.clusterName}-${i}`}>
                            <TableCell className="font-medium text-xs">{c.clusterName}</TableCell>
                            <TableCell className="text-xs">{c.status}</TableCell>
                            <TableCell className="font-mono text-xs">{c.region}</TableCell>
                            <TableCell className="font-mono text-xs">
                              {c.activeServicesCount} svc / {c.runningTasksCount} tasks
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                )}
              </div>
            </TabsContent>

            <TabsContent value="storage_edge" className="mt-4 space-y-4">
              {/* CloudFront Distributions */}
              <div className="rounded-xl border border-border overflow-hidden">
                <div className="bg-muted/30 px-4 py-2.5 text-xs font-semibold flex items-center gap-2 border-b border-border">
                  <Globe className="size-3.5 text-indigo-500" />CloudFront Distributions ({filteredCloudFront.length})
                </div>
                {filteredCloudFront.length === 0 ? (
                  <div className="p-4 text-xs text-muted-foreground">No CloudFront distributions discovered.</div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Distribution ID</TableHead>
                        <TableHead>Domain Name</TableHead>
                        <TableHead>Status</TableHead>
                        <TableHead>Enabled</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredCloudFront.map((rawDist, i) => {
                        const d = normalizeCloudFrontItem(rawDist)
                        return (
                          <TableRow key={`${d.distributionId}-${i}`}>
                            <TableCell className="font-mono text-xs">{d.distributionId}</TableCell>
                            <TableCell className="font-mono text-xs">{d.domainName}</TableCell>
                            <TableCell className="text-xs">{d.status}</TableCell>
                            <TableCell className="text-xs">{String(d.enabled)}</TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                )}
              </div>

              {/* Route53 Hosted Zones */}
              <div className="rounded-xl border border-border overflow-hidden">
                <div className="bg-muted/30 px-4 py-2.5 text-xs font-semibold flex items-center gap-2 border-b border-border">
                  <HardDrive className="size-3.5 text-emerald-500" />Route 53 Hosted Zones ({filteredRoute53.length})
                </div>
                {filteredRoute53.length === 0 ? (
                  <div className="p-4 text-xs text-muted-foreground">No Route 53 hosted zones discovered.</div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Zone Name</TableHead>
                        <TableHead>Zone ID</TableHead>
                        <TableHead>Visibility</TableHead>
                        <TableHead>Record Sets</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredRoute53.map((rawZone, i) => {
                        const z = normalizeRoute53ZoneItem(rawZone)
                        return (
                          <TableRow key={`${z.hostedZoneId}-${i}`}>
                            <TableCell className="font-medium text-xs">{z.name}</TableCell>
                            <TableCell className="font-mono text-xs">{z.hostedZoneId}</TableCell>
                            <TableCell className="text-xs">{z.isPrivate ? 'Private' : 'Public'}</TableCell>
                            <TableCell className="font-mono text-xs">{z.recordSetCount}</TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                )}
              </div>
            </TabsContent>

            <TabsContent value="universal" className="mt-4">
              <div className="rounded-xl border border-border overflow-hidden">
                <div className="bg-muted/30 px-4 py-2.5 text-xs font-semibold flex items-center gap-2 border-b border-border">
                  <Layers className="size-3.5 text-sky-500" />Universal Tagged &amp; Resource Explorer Inventory ({filteredUniversal.length})
                </div>
                {filteredUniversal.length === 0 ? (
                  <div className="p-4 text-xs text-muted-foreground">
                    No tagged or Resource Explorer items discovered yet across scanned regions.
                  </div>
                ) : (
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Service / Type</TableHead>
                        <TableHead>Resource Name / ARN</TableHead>
                        <TableHead>Region</TableHead>
                        <TableHead>Source</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {filteredUniversal.map((rawRes, i) => {
                        const res = normalizeUniversalResourceItem(rawRes)
                        return (
                          <TableRow key={`${res.arn}-${i}`}>
                            <TableCell className="font-mono text-xs">
                              {res.service} · {res.resourceType}
                            </TableCell>
                            <TableCell className="max-w-md">
                              <div className="font-medium text-xs truncate">{res.displayName}</div>
                              <div className="font-mono text-[11px] text-muted-foreground truncate">{res.arn}</div>
                            </TableCell>
                            <TableCell className="font-mono text-xs">{res.region}</TableCell>
                            <TableCell>
                              <Badge variant="outline" className="text-[10px] font-mono">
                                {res.source}
                              </Badge>
                            </TableCell>
                          </TableRow>
                        )
                      })}
                    </TableBody>
                  </Table>
                )}
              </div>
            </TabsContent>
          </Tabs>
        </CardContent>
      </Card>
    </>
  )
}
export default InventoryView

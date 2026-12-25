'use client'

import React, { useMemo, useState } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronRight,
  Cpu,
  FlaskConical,
  Loader2,
  Plug,
  RefreshCw,
  Rocket,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { formatCurrency } from '@/lib/formatters'
import { useDashboardStore } from '@/stores/useDashboardStore'
import type { Currency, OptimizationRecommendation } from '@/types/dashboard'

interface OptimizationPipelinePanelProps {
  items?: OptimizationRecommendation[]
  appliedIds?: string[]
  recommendationsCount: number
  appliedCount: number
  accessMode?: string
  currency?: Currency
  apiUrl: (path: string) => string
  onOpenConnect?: () => void
  onTriggerSandbox?: (item: any) => void
  onApplyRecommendation?: (id: string) => Promise<void>
}

type StepNum = 1 | 2 | 3 | 4 | 5

const OPTIMIZATION_TECHNIQUES = [
  {
    category: 'Compute',
    title: 'Auto Turn-On & Off-Hours Schedules',
    savings: '60–71%',
    risk: 'Low',
    mode: 'EventBridge / SSM / Wake+TTL',
    desc: 'Stop non-prod EC2, RDS & clusters outside work hours and auto-wake in DB→App waves.',
  },
  {
    category: 'Compute',
    title: 'Graviton ARM64 Modernization',
    savings: '20–40%',
    risk: 'Low–Med',
    mode: 'Terraform PR + Canary',
    desc: 'Migrate compatible x86 families (m5/c5/t3) to ARM64 (m6g/c7g/t4g) with equal or better throughput.',
  },
  {
    category: 'Compute',
    title: 'P95/P99 Percentile Rightsizing',
    savings: '15–35%',
    risk: 'Low',
    mode: 'Compute Optimizer + CloudWatch',
    desc: 'Size instances from real 95th/99th percentile utilization + memory headroom instead of average CPU.',
  },
  {
    category: 'Compute',
    title: 'Spot & Capacity-Type Diversification',
    savings: '50–70%',
    risk: 'Medium',
    mode: 'ASG Mixed Instances / Karpenter',
    desc: 'Move stateless workers, batch jobs & CI runners to Spot with On-Demand fallback pools.',
  },
  {
    category: 'Storage',
    title: 'EBS gp2 → gp3 Volume Upgrade',
    savings: '20%',
    risk: 'Zero',
    mode: 'Online ModifyVolume',
    desc: 'Upgrade gp2 volumes to gp3 for lower $/GB and decoupled baseline 3,000 IOPS / 125 MB/s.',
  },
  {
    category: 'Storage',
    title: 'Orphaned EBS & Snapshot Lifecycle',
    savings: '100%',
    risk: 'Low',
    mode: 'Snapshot Archive / DLM',
    desc: 'Delete unattached volumes older than 30 days and move stale AMI snapshots to Glacier/Archive.',
  },
  {
    category: 'Storage',
    title: 'S3 Intelligent-Tiering & Abort Rules',
    savings: '30–68%',
    risk: 'Zero',
    mode: 'S3 Lifecycle Policy',
    desc: 'Auto-tier infrequent objects and abort incomplete multipart uploads after 7 days.',
  },
  {
    category: 'Network',
    title: 'S3 / DynamoDB Gateway VPC Endpoints',
    savings: '25–60%',
    risk: 'Zero',
    mode: 'VPC Route Table',
    desc: 'Eliminate NAT Gateway per-GB data processing charges for intra-AWS S3 & DynamoDB traffic.',
  },
  {
    category: 'Network',
    title: 'Unattached EIP & Idle NAT/ALB Cleanup',
    savings: '100%',
    risk: 'Low',
    mode: 'Sandbox Verify + Release',
    desc: 'Release idle Elastic IPs, remove zero-traffic load balancers, and consolidate redundant ALBs.',
  },
  {
    category: 'Observability',
    title: 'CloudWatch Log Retention Caps',
    savings: '40–80%',
    risk: 'Zero',
    mode: 'Retention Policy (14–30d)',
    desc: 'Replace infinite "Never expire" log groups with structured retention & S3 export.',
  },
  {
    category: 'Containers',
    title: 'Kubernetes HPA / VPA & Scale-to-Zero',
    savings: '30–65%',
    risk: 'Low–Med',
    mode: 'OpenCost / KEDA / Karpenter',
    desc: 'Rightsize CPU/RAM requests, bin-pack nodes, and scale queue consumers down to zero when idle.',
  },
  {
    category: 'Commitments',
    title: 'Compute Savings Plans & RIs',
    savings: '28–66%',
    risk: 'Low',
    mode: 'Coverage Target ~70–80%',
    desc: 'Cover steady-state 24/7 baseline compute AFTER rightsizing so you never commit to waste.',
  },
]

export function OptimizationPipelinePanel({
  items = [],
  appliedIds = [],
  recommendationsCount,
  appliedCount,
  accessMode,
  currency = 'USD',
  apiUrl,
  onOpenConnect,
  onTriggerSandbox,
  onApplyRecommendation,
}: OptimizationPipelinePanelProps) {
  const connectionState = useDashboardStore((s) => s.connectionState)
  const nodes = useDashboardStore((s) => s.nodes)
  const syncing = useDashboardStore((s) => s.syncing)
  const realtimeConnected = useDashboardStore((s) => s.realtimeConnected)
  const setConnectOpen = useDashboardStore((s) => s.setConnectOpen)
  const storeFetchData = useDashboardStore((s) => s.fetchData)
  const securityAudit = useDashboardStore((s) => s.securityAudit)

  const appliedSet = useMemo(() => new Set(appliedIds), [appliedIds])
  const pendingItems = useMemo(
    () => items.filter((i: any) => !appliedSet.has(i.id)),
    [items, appliedSet]
  )

  const [showCatalog, setShowCatalog] = useState(false)
  const [selectedStep, setSelectedStep] = useState<StepNum | null>(null)
  const [selectedItemId, setSelectedItemId] = useState<string>('')
  const [sandboxLoading, setSandboxLoading] = useState(false)
  const [sandboxVerdict, setSandboxVerdict] = useState<{
    resourceId: string
    canExecute: boolean
    summary: string
    checksCount: number
  } | null>(null)
  const [applyingLive, setApplyingLive] = useState(false)
  const [inlineNotice, setInlineNotice] = useState<{
    type: 'info' | 'success' | 'warning'
    message: string
  } | null>(null)

  const isConnected = Boolean(connectionState?.connected)
  const hasNodes = nodes.length > 0
  const hasFindings = recommendationsCount > 0
  const hasSandboxPass = Boolean(sandboxVerdict?.canExecute)
  const hasApplied = appliedCount > 0
  const isSimulated = accessMode === 'demo' || accessMode === 'simulated'

  // Auto-select the best zero-noise candidate (highest monthly savings pending item)
  const activeCandidate: any = useMemo(() => {
    if (selectedItemId) {
      const matched = pendingItems.find((i: any) => i.id === selectedItemId)
      if (matched) return matched
    }
    return [...pendingItems].sort(
      (a: any, b: any) => Number(b.savings || 0) - Number(a.savings || 0)
    )[0]
  }, [pendingItems, selectedItemId])

  // Compute the natural next step for a non-cloud-engineer
  const recommendedStep: StepNum = !isConnected
    ? 1
    : !hasNodes
      ? 2
      : !hasFindings
        ? 3
        : !hasSandboxPass && !hasApplied
          ? 4
          : 5

  const openStep: StepNum = selectedStep ?? recommendedStep

  const completedCount = [
    isConnected,
    hasNodes,
    hasFindings || (isConnected && hasNodes),
    hasSandboxPass || hasApplied,
    hasApplied,
  ].filter(Boolean).length

  const progressPct = Math.round((completedCount / 5) * 100)

  const steps = [
    {
      num: 1 as StepNum,
      code: '01',
      title: 'Connect AWS',
      subtitle: isConnected
        ? `${connectionState.account_name || 'Account'} (${connectionState.region || 'us-east-1'})`
        : 'Link your account safely',
      done: isConnected,
      icon: Plug,
    },
    {
      num: 2 as StepNum,
      code: '02',
      title: 'Scan Real Data',
      subtitle: hasNodes
        ? `${nodes.length} servers · ${realtimeConnected ? 'TCP Live' : 'Synced'}`
        : isConnected
          ? '0 servers found — scan now'
          : 'Waiting for connection',
      done: hasNodes,
      icon: Activity,
    },
    {
      num: 3 as StepNum,
      code: '03',
      title: 'Pick Safe Savings',
      subtitle: hasFindings
        ? `${pendingItems.length} options to save`
        : hasNodes
          ? 'No waste detected yet'
          : 'Needs Step 2 scan',
      done: hasFindings,
      icon: Sparkles,
    },
    {
      num: 4 as StepNum,
      code: '04',
      title: 'Test in Sandbox',
      subtitle: hasSandboxPass
        ? 'Safety check passed'
        : 'Zero-risk dry run first',
      done: hasSandboxPass || hasApplied,
      icon: FlaskConical,
    },
    {
      num: 5 as StepNum,
      code: '05',
      title: 'Apply Safely',
      subtitle: hasApplied
        ? `${appliedCount} applied · Auto-undo ready`
        : '60m rollback protection',
      done: hasApplied,
      icon: Rocket,
    },
  ]

  const handleOpenConnect = () => {
    if (onOpenConnect) {
      onOpenConnect()
    } else {
      setConnectOpen(true)
    }
  }

  const handleScanNow = async () => {
    setInlineNotice({ type: 'info', message: 'Scanning your AWS account for real-time servers, disks, and risks...' })
    await storeFetchData(apiUrl, true)
    const freshNodes = useDashboardStore.getState().nodes
    if (freshNodes.length > 0) {
      setInlineNotice({
        type: 'success',
        message: `Scan complete — found ${freshNodes.length} live server(s). Moving you to Step 3.`,
      })
      setSelectedStep(3)
    } else {
      setInlineNotice({
        type: 'warning',
        message:
          'Scan finished with 0 running/stopped EC2 servers in this region. Check your AWS region or IAM ReadOnly permissions.',
      })
    }
  }

  const handleRunSandboxCheck = async () => {
    if (!activeCandidate?.resource_id && !nodes[0]?.instance_id) {
      setInlineNotice({
        type: 'warning',
        message: 'No target server found to test yet. Complete Step 2 (Scan) and Step 3 first.',
      })
      return
    }
    const targetId = activeCandidate?.resource_id || nodes[0]?.instance_id
    setSandboxLoading(true)
    setInlineNotice({ type: 'info', message: `Running 5-layer safety check on ${targetId} (no real AWS changes)...` })
    try {
      const res = await fetch(apiUrl('/api/v2/remediation/sandbox-simulate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resource_id: targetId,
          action: activeCandidate?.action || 'stop_instance',
          allow_force: false,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        throw new Error(data?.detail || `Safety check failed (HTTP ${res.status})`)
      }
      const canExec = Boolean(data?.can_execute ?? true)
      const checksCount = Array.isArray(data?.checks) ? data.checks.length : 5
      setSandboxVerdict({
        resourceId: targetId,
        canExecute: canExec,
        summary:
          data?.summary ||
          data?.message ||
          (canExec
            ? `All ${checksCount} safety checks passed. Ready to apply in Step 5.`
            : 'Safety guardrail paused this change — review warnings before applying.'),
        checksCount,
      })
      setInlineNotice({
        type: canExec ? 'success' : 'warning',
        message: canExec
          ? `Sandbox passed for ${targetId}! You can safely proceed to Step 5.`
          : `Sandbox flagged a safety warning on ${targetId}. Review before applying live.`,
      })
      if (canExec) setSelectedStep(5)
    } catch (err: any) {
      setInlineNotice({
        type: 'warning',
        message: err?.message || 'Could not reach the pre-execution sandbox right now.',
      })
    } finally {
      setSandboxLoading(false)
    }
  }

  const handleApplyLive = async () => {
    if (!activeCandidate?.id || !onApplyRecommendation) {
      setInlineNotice({ type: 'warning', message: 'Select a recommendation in Step 3 before applying.' })
      return
    }
    setApplyingLive(true)
    try {
      await onApplyRecommendation(activeCandidate.id)
      setInlineNotice({
        type: 'success',
        message: `Applied safely for ${activeCandidate.resource_id || activeCandidate.id}. 60-minute auto-rollback protection is armed.`,
      })
    } catch (err: any) {
      setInlineNotice({
        type: 'warning',
        message: err?.message || 'Apply failed — no changes were finalized.',
      })
    } finally {
      setApplyingLive(false)
    }
  }

  const exposedSgs = Array.isArray(securityAudit?.exposed_security_groups)
    ? securityAudit.exposed_security_groups.length
    : 0

  return (
    <div className="mb-5 space-y-3">
      <Card className="border-border bg-card shadow-xs overflow-hidden">
        <CardContent className="p-4 space-y-4">
          {/* Header + Progress Meter */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-mono uppercase tracking-[0.14em] text-muted-foreground">
                  Guided 5-Step Optimization
                </span>
                <Badge variant="outline" className="text-[10px] font-mono border-border bg-muted/40">
                  {progressPct}% complete
                </Badge>
              </div>
              <p className="text-xs text-muted-foreground mt-0.5">
                No cloud engineering required — click any step below to run it in plain English with zero risk.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                variant="outline"
                size="sm"
                className="h-7 text-[11px] border-border bg-background hover:bg-muted"
                onClick={() => setShowCatalog((prev) => !prev)}
              >
                {showCatalog ? 'Hide 12 Techniques' : 'View All 12 Techniques'}
              </Button>
            </div>
          </div>

          {/* Thin Monochrome Progress Bar */}
          <div className="h-1 w-full rounded-full bg-muted overflow-hidden" aria-hidden="true">
            <div
              className="h-full bg-foreground transition-all duration-500 ease-out"
              style={{ width: `${progressPct}%` }}
            />
          </div>

          {/* Clickable 5-Step Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
            {steps.map((s, idx) => {
              const Icon = s.icon
              const isOpen = openStep === s.num
              return (
                <button
                  key={s.code}
                  type="button"
                  onClick={() => setSelectedStep(s.num)}
                  aria-pressed={isOpen}
                  className={`text-left relative rounded-lg border p-2.5 transition-all focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                    isOpen
                      ? 'border-foreground bg-muted/50 shadow-xs'
                      : s.done
                        ? 'border-foreground/25 bg-card hover:border-foreground/50'
                        : 'border-border bg-background opacity-80 hover:opacity-100 hover:border-foreground/30'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] text-muted-foreground">{s.code}</span>
                      <Icon className="size-3.5 text-foreground" aria-hidden="true" />
                    </div>
                    {s.done ? (
                      <CheckCircle2 className="size-3.5 text-foreground" aria-hidden="true" />
                    ) : idx < steps.length - 1 ? (
                      <ChevronRight className="size-3 text-muted-foreground hidden lg:block" aria-hidden="true" />
                    ) : null}
                  </div>
                  <div className="text-xs font-semibold text-foreground leading-tight">{s.title}</div>
                  <div className="text-[11px] text-muted-foreground truncate mt-0.5">{s.subtitle}</div>
                </button>
              )
            })}
          </div>

          {/* Active Step Action Drawer (FDE Outcome-First UX) */}
          <div className="rounded-xl border border-border bg-muted/25 p-4 flex flex-col md:flex-row md:items-center justify-between gap-4">
            {openStep === 1 && (
              <>
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-foreground">
                    Step 1 — Connect your AWS account safely
                  </div>
                  <p className="text-xs text-muted-foreground max-w-2xl">
                    {isConnected
                      ? `Connected to ${connectionState.account_name || 'AWS Account'} (${connectionState.region || 'us-east-1'}). Your credentials stay encrypted and isolated to this browser.`
                      : 'Add a read-only IAM Role or AWS keys in under 60 seconds. Nothing is changed or deleted.'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button variant="outline" size="sm" onClick={handleOpenConnect} className="h-8 text-xs">
                    {isConnected ? 'Switch / Manage Account' : 'Connect AWS Account'}
                  </Button>
                  {isConnected && (
                    <Button size="sm" onClick={() => setSelectedStep(2)} className="h-8 text-xs">
                      Next: Scan Data <ArrowRight className="ml-1 size-3.5" />
                    </Button>
                  )}
                </div>
              </>
            )}

            {openStep === 2 && (
              <>
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-foreground">
                    Step 2 — Pull your real-time AWS servers &amp; bills
                  </div>
                  <p className="text-xs text-muted-foreground max-w-2xl">
                    {hasNodes
                      ? `Found ${nodes.length} real server(s) and ${exposedSgs} security exposure alert(s). You can re-scan anytime for the latest metrics.`
                      : 'We read your live AWS inventory right now — no mock numbers. If 0 servers appear, try checking your region or IAM permissions.'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    size="sm"
                    disabled={!isConnected || syncing}
                    onClick={() => void handleScanNow()}
                    className="h-8 text-xs"
                  >
                    {syncing ? (
                      <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="mr-1.5 size-3.5" />
                    )}
                    {syncing ? 'Scanning AWS...' : 'Scan My AWS Now'}
                  </Button>
                  {hasNodes && (
                    <Button variant="outline" size="sm" onClick={() => setSelectedStep(3)} className="h-8 text-xs">
                      Next: Pick Savings <ArrowRight className="ml-1 size-3.5" />
                    </Button>
                  )}
                </div>
              </>
            )}

            {openStep === 3 && (
              <>
                <div className="space-y-1.5 flex-1">
                  <div className="text-xs font-semibold text-foreground">
                    Step 3 — Choose a safe way to save money
                  </div>
                  {pendingItems.length > 0 ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <select
                        aria-label="Choose optimization recommendation"
                        value={activeCandidate?.id || ''}
                        onChange={(e) => {
                          setSelectedItemId(e.target.value)
                          setSandboxVerdict(null)
                        }}
                        className="h-8 max-w-full rounded-md border border-border bg-background px-2.5 text-xs text-foreground"
                      >
                        {pendingItems.map((it: any) => (
                          <option key={it.id} value={it.id}>
                            {it.resource_id || it.title || it.id} — save{' '}
                            {formatCurrency(Number(it.savings || 0), currency)}/mo ({it.type || 'optimization'})
                          </option>
                        ))}
                      </select>
                      <span className="text-xs text-muted-foreground">
                        Recommended first because it saves the most with low risk.
                      </span>
                    </div>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      No wasteful resources are pending right now. You can browse all 12 ways to cut cloud bills above.
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    size="sm"
                    disabled={pendingItems.length === 0}
                    onClick={() => setSelectedStep(4)}
                    className="h-8 text-xs"
                  >
                    Test in Sandbox <ArrowRight className="ml-1 size-3.5" />
                  </Button>
                </div>
              </>
            )}

            {openStep === 4 && (
              <>
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-foreground">
                    Step 4 — Dry run on Sandbox (100% safe, changes nothing)
                  </div>
                  <p className="text-xs text-muted-foreground max-w-2xl">
                    {sandboxVerdict
                      ? `${sandboxVerdict.resourceId}: ${sandboxVerdict.summary}`
                      : activeCandidate
                        ? `We simulate ${activeCandidate.resource_id || 'this change'} against 5 safety checks before touching AWS.`
                        : 'Select a recommendation in Step 3 or scan your account in Step 2 first.'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    size="sm"
                    disabled={sandboxLoading || (!activeCandidate && !hasNodes)}
                    onClick={() => void handleRunSandboxCheck()}
                    className="h-8 text-xs"
                  >
                    {sandboxLoading ? (
                      <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                    ) : (
                      <FlaskConical className="mr-1.5 size-3.5" />
                    )}
                    {sandboxLoading ? 'Checking...' : 'Run Safety Check'}
                  </Button>
                  {activeCandidate && onTriggerSandbox && (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => onTriggerSandbox(activeCandidate)}
                      className="h-8 text-xs"
                    >
                      Open Details
                    </Button>
                  )}
                </div>
              </>
            )}

            {openStep === 5 && (
              <>
                <div className="space-y-1">
                  <div className="text-xs font-semibold text-foreground">
                    Step 5 — Apply live with 60-minute auto-undo protection
                  </div>
                  <p className="text-xs text-muted-foreground max-w-2xl">
                    {activeCandidate
                      ? `Ready to apply ${activeCandidate.resource_id || activeCandidate.id} and save ~${formatCurrency(Number(activeCandidate.savings || 0), currency)}/mo. If anything slows down, our watchdog automatically rolls it back.`
                      : 'All pending optimizations are applied. Check back after your next real-time AWS scan.'}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <Button
                    size="sm"
                    disabled={applyingLive || !activeCandidate || !onApplyRecommendation}
                    onClick={() => void handleApplyLive()}
                    className="h-8 text-xs"
                  >
                    {applyingLive ? (
                      <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                    ) : (
                      <Rocket className="mr-1.5 size-3.5" />
                    )}
                    {applyingLive ? 'Applying...' : 'Apply Safely Now'}
                  </Button>
                </div>
              </>
            )}
          </div>

          {/* Inline Live Feedback Banner */}
          {inlineNotice && (
            <div
              role="status"
              className="rounded-lg border border-border bg-background px-3 py-2 text-xs text-foreground flex items-center justify-between gap-2"
            >
              <span>{inlineNotice.message}</span>
              <button
                type="button"
                onClick={() => setInlineNotice(null)}
                className="text-[11px] text-muted-foreground hover:text-foreground"
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Ground-Truth Verification & Reality Check */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2 text-[11px]">
            <div className="flex items-center gap-2 text-foreground">
              {isSimulated ? (
                <AlertTriangle className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" aria-hidden="true" />
              ) : (
                <ShieldCheck className="size-3.5 shrink-0 text-foreground" aria-hidden="true" />
              )}
              <span>
                <strong>Reality Check:</strong>{' '}
                {isSimulated
                  ? 'Demo mode active — connect a live IAM Role before acting on savings figures.'
                  : hasNodes
                    ? 'Grounded in live AWS APIs. Always validate P95/P99 memory & peak traffic before downsizing or committing Savings Plans.'
                    : 'Connected, but 0 live servers scanned yet. Click Step 2 → "Scan My AWS Now" to refresh.'}
              </span>
            </div>
            <Badge variant="outline" className="font-mono text-[10px] border-border bg-background text-foreground">
              {isSimulated ? 'SIMULATED' : hasNodes ? 'REALTIME AWS' : 'NEEDS SCAN'}
            </Badge>
          </div>
        </CardContent>
      </Card>

      {/* Expanded 12-Technique Cloud Cost Optimization Catalog */}
      {showCatalog && (
        <Card className="border-border bg-card shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <Cpu className="size-4 text-foreground" />
              Cloud Cost Optimization Techniques Catalog (12 Methods)
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Recommended order: eliminate waste &amp; schedule off-hours first, rightsize with P95/P99 second, then
              commit Savings Plans last.
            </p>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {OPTIMIZATION_TECHNIQUES.map((t) => (
              <div
                key={t.title}
                className="rounded-lg border border-border bg-background p-3 flex flex-col justify-between gap-2"
              >
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <Badge variant="outline" className="text-[10px] font-mono border-border">
                      {t.category}
                    </Badge>
                    <span className="text-[10px] font-mono font-semibold text-foreground">
                      {t.savings} savings
                    </span>
                  </div>
                  <div className="text-xs font-semibold text-foreground">{t.title}</div>
                  <p className="text-[11px] text-muted-foreground mt-1 leading-relaxed">{t.desc}</p>
                </div>
                <div className="pt-2 border-t border-border/60 flex items-center justify-between text-[10px] font-mono text-muted-foreground">
                  <span>{t.mode}</span>
                  <span>Risk: {t.risk}</span>
                </div>
              </div>
            ))}
          </CardContent>
        </Card>
      )}
    </div>
  )
}

'use client'

import React, { useState } from 'react'
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Cpu,
  FlaskConical,
  Plug,
  Rocket,
  ShieldCheck,
  Sparkles,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useDashboardStore } from '@/stores/useDashboardStore'

interface OptimizationPipelinePanelProps {
  recommendationsCount: number
  appliedCount: number
  accessMode?: string
  onOpenConnect?: () => void
  onTriggerSandbox?: () => void
}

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
  recommendationsCount,
  appliedCount,
  accessMode,
  onOpenConnect,
  onTriggerSandbox,
}: OptimizationPipelinePanelProps) {
  const connectionState = useDashboardStore((s) => s.connectionState)
  const nodes = useDashboardStore((s) => s.nodes)
  const realtimeConnected = useDashboardStore((s) => s.realtimeConnected)
  const lastFetchedAt = useDashboardStore((s) => s.lastFetchedAt)
  const [showCatalog, setShowCatalog] = useState(false)

  const isConnected = Boolean(connectionState?.connected)
  const hasLiveData = isConnected && (nodes.length > 0 || Boolean(lastFetchedAt))
  const hasFindings = recommendationsCount > 0
  const hasApplied = appliedCount > 0
  const isSimulated = accessMode === 'demo' || accessMode === 'simulated'

  const steps = [
    {
      num: '01',
      title: 'Connect AWS',
      subtitle: isConnected
        ? `${connectionState.account_name || 'Account'} (${connectionState.region || 'us-east-1'})`
        : 'Link IAM Role or keys',
      status: isConnected ? 'done' : 'active',
      icon: Plug,
    },
    {
      num: '02',
      title: 'Ingest Real-Time Data',
      subtitle: hasLiveData
        ? `${nodes.length} nodes · ${realtimeConnected ? 'TCP Live' : 'Synced'}`
        : 'Waiting for AWS scan',
      status: hasLiveData ? 'done' : isConnected ? 'active' : 'pending',
      icon: Activity,
    },
    {
      num: '03',
      title: 'Optimization Suggestions',
      subtitle: hasFindings
        ? `${recommendationsCount} findings ready`
        : hasLiveData
          ? 'Estate clean / analyzing'
          : '12 techniques available',
      status: hasFindings ? 'done' : hasLiveData ? 'active' : 'pending',
      icon: Sparkles,
    },
    {
      num: '04',
      title: 'Sandbox Dry Run',
      subtitle: '5-layer safety check',
      status: hasApplied ? 'done' : hasFindings ? 'active' : 'pending',
      icon: FlaskConical,
    },
    {
      num: '05',
      title: 'Live Execution',
      subtitle: hasApplied ? `${appliedCount} enacted · 60m SLA watch` : 'Canary + auto-rollback',
      status: hasApplied ? 'done' : 'pending',
      icon: Rocket,
    },
  ] as const

  return (
    <div className="mb-5 space-y-3">
      {/* 5-Step Optimization Pipeline Bar */}
      <Card className="border-border bg-card shadow-xs">
        <CardContent className="p-3 sm:p-4">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="text-[11px] font-mono uppercase tracking-[0.14em] text-muted-foreground">
              5-Step Optimization Pipeline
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
              {!isConnected && onOpenConnect && (
                <Button size="sm" className="h-7 text-[11px]" onClick={onOpenConnect}>
                  Connect AWS
                </Button>
              )}
              {isConnected && hasFindings && onTriggerSandbox && (
                <Button size="sm" className="h-7 text-[11px]" onClick={onTriggerSandbox}>
                  <FlaskConical className="mr-1 size-3" /> Run Sandbox
                </Button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
            {steps.map((s, idx) => {
              const Icon = s.icon
              const isDone = s.status === 'done'
              const isActive = s.status === 'active'
              return (
                <div
                  key={s.num}
                  className={`relative rounded-lg border p-2.5 transition-colors ${
                    isDone
                      ? 'border-foreground/30 bg-muted/40'
                      : isActive
                        ? 'border-foreground bg-card shadow-xs'
                        : 'border-border bg-background opacity-75'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1 mb-1">
                    <div className="flex items-center gap-1.5">
                      <span className="font-mono text-[10px] text-muted-foreground">{s.num}</span>
                      <Icon className="size-3.5 text-foreground" aria-hidden="true" />
                    </div>
                    {isDone ? (
                      <CheckCircle2 className="size-3.5 text-foreground" aria-hidden="true" />
                    ) : idx < steps.length - 1 ? (
                      <ChevronRight className="size-3 text-muted-foreground hidden lg:block" aria-hidden="true" />
                    ) : null}
                  </div>
                  <div className="text-xs font-semibold text-foreground leading-tight">{s.title}</div>
                  <div className="text-[11px] text-muted-foreground truncate mt-0.5">{s.subtitle}</div>
                </div>
              )
            })}
          </div>

          {/* Ground-Truth Verification & Sanity Feedback Strip */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/25 px-3 py-2 text-[11px]">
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
                  : hasLiveData
                    ? 'Grounded in live AWS APIs. Always validate P95/P99 memory & peak traffic before downsizing or committing Savings Plans.'
                    : 'No live scan data yet — run Step 1 & 2 before generating rightsizing recommendations.'}
              </span>
            </div>
            <Badge variant="outline" className="font-mono text-[10px] border-border bg-background text-foreground">
              {isSimulated ? 'SIMULATED' : hasLiveData ? 'REALTIME AWS' : 'AWAITING SYNC'}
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

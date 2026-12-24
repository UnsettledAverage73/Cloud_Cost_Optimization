'use client'

import React, { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  Gauge,
  GitBranch,
  GitPullRequest,
  History,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { SectionTitle } from '@/components/dashboard'
import { AuditTrailTab } from './gitops-sla/AuditTrailTab'
import { GitOpsModals } from './gitops-sla/GitOpsModals'
import { SreSignalsTab } from './gitops-sla/SreSignalsTab'
import type { GitOpsSlaTab, GitOpsSlaViewProps, SlaWatch } from './gitops-sla/types'
import { useGitOpsSlaData } from './gitops-sla/useGitOpsSlaData'
import { WatchdogTab } from './gitops-sla/WatchdogTab'

export function GitOpsSlaView({
  currency = 'USD',
  apiUrl,
  items = [],
  nodes = [],
}: GitOpsSlaViewProps) {
  const runningNode = useMemo(() => {
    if (!Array.isArray(nodes) || nodes.length === 0) return null
    return nodes.find((n) => n.state === 'running' || n.instance_state === 'running') || nodes[0]
  }, [nodes])

  const defaultInstanceId = runningNode?.instance_id || ''

  const [activeTab, setActiveTab] = useState<GitOpsSlaTab>('watchdog')
  const [postmortemOpen, setPostmortemOpen] = useState(false)
  const [postmortemTitle, setPostmortemTitle] = useState('P95 Tail Latency Regression on Downsized EC2 Cluster')
  const [postmortemSeverity, setPostmortemSeverity] = useState('P1')
  const [postmortemIncidentId] = useState('')
  const [enrollModalOpen, setEnrollModalOpen] = useState(false)
  const [enrollResourceId, setEnrollResourceId] = useState(defaultInstanceId)
  const [enrollAction, setEnrollAction] = useState('migrate_graviton')
  const [rollbackWatch, setRollbackWatch] = useState<SlaWatch | null>(null)
  const [batchOpen, setBatchOpen] = useState(false)

  useEffect(() => {
    if (defaultInstanceId && !enrollResourceId) {
      setEnrollResourceId(defaultInstanceId)
    }
  }, [defaultInstanceId, enrollResourceId])

  const {
    watches,
    auditLog,
    loading,
    sreSignals,
    sreBudget,
    sreCanary,
    sreLoading,
    postmortemLoading,
    postmortemData,
    enrolling,
    evaluatingId,
    evalFeedback,
    rollingBack,
    rollbackPackage,
    setRollbackPackage,
    batchGenerating,
    batchResult,
    fetchSlaData,
    fetchSreData,
    enrollWatch,
    evaluateWatch,
    triggerRollback,
    generateBatchPr,
    generatePostmortem,
  } = useGitOpsSlaData({ apiUrl, items })

  const healthyWatches = watches.filter(
    (w) => w.status === 'HEALTHY' || (!w.sla_breached && w.status !== 'ROLLED_BACK')
  )
  const breachedWatches = watches.filter((w) => w.status === 'ROLLED_BACK' || w.sla_breached)

  const handleEnrollSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const ok = await enrollWatch(enrollResourceId, enrollAction)
    if (ok) setEnrollModalOpen(false)
  }

  const handleGeneratePostmortem = () => {
    void generatePostmortem({
      incidentId: postmortemIncidentId,
      title: postmortemTitle,
      severity: postmortemSeverity,
    })
  }

  const handleGenerateBatch = () => {
    setBatchOpen(true)
    void generateBatchPr()
  }

  return (
    <>
      <SectionTitle
        eyebrow="Safe Autonomous Ops"
        title="GitOps Autopilot & SLA Watchdog"
        description="Autonomous Terraform HCL PR generation across 5 resource vectors paired with 60-minute CloudWatch SLA watchdog monitoring."
        status={
          <Badge variant="outline" className="border-border bg-muted text-foreground">
            60-min Rollback Guarantee
          </Badge>
        }
        action={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={fetchSlaData}
              disabled={loading}
              className="border-border bg-background text-foreground hover:bg-muted"
            >
              <RefreshCw className={`mr-1.5 size-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                if (!enrollResourceId && defaultInstanceId) setEnrollResourceId(defaultInstanceId)
                setEnrollModalOpen(true)
              }}
              className="border-border bg-background text-foreground hover:bg-muted"
            >
              <Plus className="mr-1.5 size-3.5" /> Enroll Watch
            </Button>
            <Button
              size="sm"
              className="bg-primary text-primary-foreground hover:opacity-90 font-medium"
              onClick={handleGenerateBatch}
            >
              <GitBranch className="mr-1.5 size-4" /> Synthesize Batch GitOps PR
            </Button>
          </div>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Active 60-Min Watches</span>
              <Activity className="size-4 text-foreground" />
            </div>
            <div className="mt-3 text-2xl font-bold text-foreground">{watches.length}</div>
            <div className="mt-1 text-xs text-muted-foreground">Live monitored workloads</div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Meeting SLA Targets</span>
              <ShieldCheck className="size-4 text-foreground" />
            </div>
            <div className="mt-3 text-2xl font-bold text-foreground">{healthyWatches.length}</div>
            <div className="mt-1 text-xs text-muted-foreground">P95 latency degradation &lt; 15%</div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Protected by Auto-Rollback</span>
              <RotateCcw className="size-4 text-foreground" />
            </div>
            <div className="mt-3 text-2xl font-bold text-foreground">{breachedWatches.length}</div>
            <div className="mt-1 text-xs text-muted-foreground">Safe git revert PRs issued</div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Total GitOps PRs</span>
              <GitPullRequest className="size-4 text-foreground" />
            </div>
            <div className="mt-3 text-2xl font-bold text-foreground">{auditLog.length}</div>
            <div className="mt-1 text-xs text-muted-foreground">Audit log entries recorded</div>
          </CardContent>
        </Card>
      </div>

      <Tabs
        value={activeTab}
        onValueChange={(v) => {
          if (v === 'watchdog' || v === 'audit' || v === 'sre') setActiveTab(v)
        }}
      >
        <TabsList className="mb-4 bg-white/5 w-full sm:w-auto overflow-x-auto justify-start max-w-full">
          <TabsTrigger value="watchdog" className="flex items-center gap-1.5 text-xs whitespace-nowrap">
            <Activity className="size-3.5" />
            <span className="hidden sm:inline">60-Minute SLA Watchdog Tracker</span>
            <span className="sm:hidden">SLA Watchdog</span>
            <span>({watches.length})</span>
          </TabsTrigger>
          <TabsTrigger value="audit" className="flex items-center gap-1.5 text-xs whitespace-nowrap">
            <History className="size-3.5" />
            <span className="hidden sm:inline">GitOps Pull Request Audit Trail</span>
            <span className="sm:hidden">PR Audit</span>
            <span>({auditLog.length})</span>
          </TabsTrigger>
          <TabsTrigger value="sre" className="flex items-center gap-1.5 text-xs whitespace-nowrap">
            <Gauge className="size-3.5" />
            <span className="hidden sm:inline">Google SRE & Golden Signals</span>
            <span className="sm:hidden">Google SRE</span>
            {sreSignals?.overall_health && (
              <span
                className={`ml-1 size-2 rounded-full ${
                  sreSignals.overall_health === 'HEALTHY' ? 'bg-emerald-400' : 'bg-amber-400 animate-pulse'
                }`}
              />
            )}
          </TabsTrigger>
        </TabsList>

        <TabsContent value="watchdog">
          <WatchdogTab
            watches={watches}
            loading={loading}
            evaluatingId={evaluatingId}
            evalFeedback={evalFeedback}
            onEvaluate={evaluateWatch}
            onSelectRollbackPackage={setRollbackPackage}
            onSelectRollbackWatch={setRollbackWatch}
          />
        </TabsContent>

        <TabsContent value="audit">
          <AuditTrailTab auditLog={auditLog} currency={currency} />
        </TabsContent>

        <TabsContent value="sre">
          <SreSignalsTab
            sreSignals={sreSignals}
            sreBudget={sreBudget}
            sreCanary={sreCanary}
            sreLoading={sreLoading}
            onRefresh={fetchSreData}
            onOpenPostmortem={() => {
              setPostmortemOpen(true)
              if (!postmortemData) handleGeneratePostmortem()
            }}
          />
        </TabsContent>
      </Tabs>

      <GitOpsModals
        currency={currency}
        nodes={nodes}
        defaultInstanceId={defaultInstanceId}
        rollbackWatch={rollbackWatch}
        onCloseRollbackWatch={() => setRollbackWatch(null)}
        rollingBack={rollingBack}
        onConfirmRollback={triggerRollback}
        rollbackPackage={rollbackPackage}
        onCloseRollbackPackage={() => setRollbackPackage(null)}
        batchOpen={batchOpen}
        onBatchOpenChange={setBatchOpen}
        batchGenerating={batchGenerating}
        batchResult={batchResult}
        enrollModalOpen={enrollModalOpen}
        onEnrollModalOpenChange={setEnrollModalOpen}
        enrollResourceId={enrollResourceId}
        onEnrollResourceIdChange={setEnrollResourceId}
        enrollAction={enrollAction}
        onEnrollActionChange={setEnrollAction}
        enrolling={enrolling}
        onSubmitEnroll={handleEnrollSubmit}
        postmortemOpen={postmortemOpen}
        onPostmortemOpenChange={setPostmortemOpen}
        postmortemTitle={postmortemTitle}
        onPostmortemTitleChange={setPostmortemTitle}
        postmortemSeverity={postmortemSeverity}
        onPostmortemSeverityChange={setPostmortemSeverity}
        postmortemLoading={postmortemLoading}
        postmortemData={postmortemData}
        onGeneratePostmortem={handleGeneratePostmortem}
      />
    </>
  )
}

export default GitOpsSlaView

'use client'

import React, { useEffect, useRef, useState } from 'react'
import {
  Activity,
  Check,
  Copy,
  ExternalLink,
  FileCode,
  FileText,
  GitBranch,
  Loader2,
  RefreshCw,
  RotateCcw,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCurrency } from '@/lib/formatters'
import type { Currency } from '@/types/dashboard'
import type {
  BatchPrResult,
  GitOpsSlaNode,
  RollbackPrPackage,
  SlaWatch,
  SrePostmortem,
} from './types'

interface GitOpsModalsProps {
  currency: Currency
  nodes: GitOpsSlaNode[]
  defaultInstanceId: string
  rollbackWatch: SlaWatch | null
  onCloseRollbackWatch: () => void
  rollingBack: boolean
  onConfirmRollback: (watch: SlaWatch) => Promise<void>
  rollbackPackage: RollbackPrPackage | null
  onCloseRollbackPackage: () => void
  batchOpen: boolean
  onBatchOpenChange: (open: boolean) => void
  batchGenerating: boolean
  batchResult: BatchPrResult | null
  enrollModalOpen: boolean
  onEnrollModalOpenChange: (open: boolean) => void
  enrollResourceId: string
  onEnrollResourceIdChange: (value: string) => void
  enrollAction: string
  onEnrollActionChange: (value: string) => void
  enrolling: boolean
  onSubmitEnroll: (e: React.FormEvent) => void
  postmortemOpen: boolean
  onPostmortemOpenChange: (open: boolean) => void
  postmortemTitle: string
  onPostmortemTitleChange: (value: string) => void
  postmortemSeverity: string
  onPostmortemSeverityChange: (value: string) => void
  postmortemLoading: boolean
  postmortemData: SrePostmortem | null
  onGeneratePostmortem: () => void
}

function useSafeCopy() {
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [])

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      setCopied(true)
      if (timerRef.current) clearTimeout(timerRef.current)
      timerRef.current = setTimeout(() => setCopied(false), 2000)
    } catch {
      setCopied(false)
    }
  }

  return { copied, copy }
}

export function GitOpsModals({
  currency,
  nodes,
  defaultInstanceId,
  rollbackWatch,
  onCloseRollbackWatch,
  rollingBack,
  onConfirmRollback,
  rollbackPackage,
  onCloseRollbackPackage,
  batchOpen,
  onBatchOpenChange,
  batchGenerating,
  batchResult,
  enrollModalOpen,
  onEnrollModalOpenChange,
  enrollResourceId,
  onEnrollResourceIdChange,
  enrollAction,
  onEnrollActionChange,
  enrolling,
  onSubmitEnroll,
  postmortemOpen,
  onPostmortemOpenChange,
  postmortemTitle,
  onPostmortemTitleChange,
  postmortemSeverity,
  onPostmortemSeverityChange,
  postmortemLoading,
  postmortemData,
  onGeneratePostmortem,
}: GitOpsModalsProps) {
  const batchCopy = useSafeCopy()
  const postmortemCopy = useSafeCopy()

  return (
    <>
      {/* Manual Rollback Trigger Dialog */}
      <Dialog open={!!rollbackWatch} onOpenChange={() => onCloseRollbackWatch()}>
        <DialogContent className="sm:max-w-lg w-[95vw] max-h-[88vh] overflow-y-auto border-border bg-background text-foreground p-6 shadow-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base text-foreground font-semibold">
              <RotateCcw className="size-4" /> Trigger Safe Rollback PR
            </DialogTitle>
            <DialogDescription>
              Are you sure you want to revert the optimization on{' '}
              <span className="font-mono text-foreground font-semibold">{rollbackWatch?.resource_id}</span>?
            </DialogDescription>
          </DialogHeader>
          <div className="py-3 text-xs text-muted-foreground space-y-2">
            <p>
              CloudPulse will immediately open a Git revert Pull Request to restore the workload configuration from{' '}
              <span className="text-foreground font-semibold font-mono">{rollbackWatch?.applied_config?.instance_type}</span>{' '}
              back to{' '}
              <span className="text-foreground font-semibold font-mono">{rollbackWatch?.previous_config?.instance_type}</span>.
            </p>
          </div>
          <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-2">
            <Button variant="ghost" size="sm" onClick={onCloseRollbackWatch}>
              Cancel
            </Button>
            <Button
              size="sm"
              className="bg-primary text-primary-foreground hover:opacity-90 font-medium"
              disabled={rollingBack}
              onClick={async () => {
                if (rollbackWatch) {
                  await onConfirmRollback(rollbackWatch)
                  onCloseRollbackWatch()
                }
              }}
            >
              {rollingBack ? (
                <Loader2 className="mr-1 size-3.5 animate-spin" />
              ) : (
                <RotateCcw className="mr-1 size-3.5" />
              )}
              Generate Revert PR
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Rollback Details Modal */}
      <Dialog open={!!rollbackPackage} onOpenChange={() => onCloseRollbackPackage()}>
        <DialogContent className="sm:max-w-3xl lg:max-w-4xl w-[95vw] max-h-[88vh] flex flex-col p-0 gap-0 border-border bg-background text-foreground shadow-2xl overflow-hidden">
          <DialogHeader className="p-6 pb-4 border-b border-border shrink-0">
            <DialogTitle className="flex items-center gap-2 text-base text-foreground font-semibold">
              <RotateCcw className="size-4" /> Automated Safe Revert Pull Request Ready
            </DialogTitle>
            <DialogDescription>
              A safety pull request has been synthesized to protect production performance SLA.
            </DialogDescription>
          </DialogHeader>
          {rollbackPackage && (
            <>
              <div className="overflow-y-auto px-6 py-4 space-y-4 flex-1">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="rounded-lg border border-border bg-muted p-3">
                    <span className="text-[11px] text-muted-foreground">Rollback Branch</span>
                    <div className="mt-1 font-mono text-xs font-semibold text-foreground truncate">
                      {rollbackPackage.branch_name}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border bg-muted p-3">
                    <span className="text-[11px] text-muted-foreground">Restored Configuration</span>
                    <div className="mt-1 font-mono text-xs font-semibold text-foreground truncate">
                      {rollbackPackage.restored_config?.instance_type || 'Original Spec'}
                    </div>
                  </div>
                </div>

                <div>
                  <span className="text-xs text-muted-foreground block mb-1.5 font-medium">
                    Terraform Git Revert Diff:
                  </span>
                  <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-muted p-3.5 font-mono text-xs text-foreground">
                    {rollbackPackage.revert_diff || rollbackPackage.diff || '# Revert diff generated'}
                  </pre>
                </div>
              </div>

              <div className="px-6 py-3.5 border-t border-border bg-muted/20 shrink-0 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3">
                <span className="text-xs text-muted-foreground">
                  Target: <span className="font-mono text-foreground">main</span>
                </span>
                <div className="flex items-center gap-2">
                  <Button variant="ghost" size="sm" onClick={onCloseRollbackPackage}>
                    Close
                  </Button>
                  <a
                    href={
                      rollbackPackage.pull_request_url ||
                      `https://github.com/infrastructure/aws-workloads/pull/new/${rollbackPackage.branch_name}`
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Button
                      size="sm"
                      className="w-full sm:w-auto bg-primary text-primary-foreground hover:opacity-90 font-medium"
                    >
                      <ExternalLink className="mr-1.5 size-3.5" /> View Rollback on GitHub
                    </Button>
                  </a>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      {/* Batch GitOps PR Modal */}
      <Dialog open={batchOpen} onOpenChange={onBatchOpenChange}>
        <DialogContent className="sm:max-w-3xl lg:max-w-4xl w-[95vw] max-h-[88vh] flex flex-col p-0 gap-0 border-border bg-background text-foreground shadow-2xl overflow-hidden">
          <DialogHeader className="p-6 pb-4 border-b border-border shrink-0">
            <DialogTitle className="flex items-center gap-2 text-base text-foreground font-semibold">
              <GitBranch className="size-4" /> Multi-Resource Batch GitOps Pull Request
            </DialogTitle>
            <DialogDescription>
              Synthesized Terraform changes across all 5 resource vectors into a unified Pull Request.
            </DialogDescription>
          </DialogHeader>
          {batchGenerating ? (
            <div className="py-16 flex flex-col items-center justify-center gap-3 flex-1">
              <Loader2 className="size-8 animate-spin text-foreground" />
              <span className="text-xs text-muted-foreground">
                Synthesizing batch Terraform changes across all 5 vectors...
              </span>
            </div>
          ) : batchResult ? (
            <>
              <div className="overflow-y-auto px-6 py-4 space-y-4 flex-1">
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-lg border border-border bg-muted p-3">
                    <span className="text-[11px] text-muted-foreground">Branch</span>
                    <div className="mt-1 font-mono text-xs font-semibold text-foreground truncate">
                      {batchResult.branch_name}
                    </div>
                  </div>
                  <div className="rounded-lg border border-border bg-muted p-3">
                    <span className="text-[11px] text-muted-foreground">Monthly Net Savings</span>
                    <div className="mt-1 text-xs font-bold text-foreground">
                      {formatCurrency(batchResult.total_monthly_savings, currency)}/mo
                    </div>
                  </div>
                  <div className="rounded-lg border border-border bg-muted p-3">
                    <span className="text-[11px] text-muted-foreground">Annual Run-Rate ROI</span>
                    <div className="mt-1 text-xs font-bold text-foreground">
                      {formatCurrency(batchResult.total_annual_savings, currency)}/yr
                    </div>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between text-xs text-muted-foreground mb-1.5">
                    <span className="flex items-center gap-1">
                      <FileCode className="size-3.5 text-foreground" /> Batch Terraform HCL Diff
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-6 text-[11px]"
                      onClick={() => batchCopy.copy(batchResult.diff || '')}
                    >
                      {batchCopy.copied ? (
                        <Check className="mr-1 size-3 text-foreground" />
                      ) : (
                        <Copy className="mr-1 size-3" />
                      )}
                      {batchCopy.copied ? 'Copied' : 'Copy Diff'}
                    </Button>
                  </div>
                  <pre className="max-h-72 overflow-auto rounded-lg border border-border bg-muted p-3.5 font-mono text-xs text-foreground">
                    {batchResult.diff || '# Batch diff synthesized'}
                  </pre>
                </div>
              </div>

              <div className="px-6 py-3.5 border-t border-border bg-muted/20 shrink-0 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-3">
                <span className="text-xs text-muted-foreground">
                  Target:{' '}
                  <span className="font-mono text-foreground">{batchResult.target_branch || 'main'}</span>
                </span>
                <div className="flex items-center gap-2">
                  <Button variant="ghost" size="sm" onClick={() => onBatchOpenChange(false)}>
                    Close
                  </Button>
                  <a
                    href={
                      batchResult.pull_request_url ||
                      `https://github.com/${batchResult.repo_name || 'infrastructure/aws-workloads'}/pull/new/${batchResult.branch_name}`
                    }
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <Button
                      size="sm"
                      className="w-full sm:w-auto bg-primary text-primary-foreground hover:opacity-90 font-medium"
                    >
                      <ExternalLink className="mr-1.5 size-3.5" /> View Batch PR on GitHub
                    </Button>
                  </a>
                </div>
              </div>
            </>
          ) : (
            <div className="py-12 text-center text-xs text-muted-foreground flex-1">
              Failed to generate batch GitOps package.
            </div>
          )}
        </DialogContent>
      </Dialog>

      {/* Enroll SLA Watch Modal */}
      <Dialog open={enrollModalOpen} onOpenChange={onEnrollModalOpenChange}>
        <DialogContent className="border-border bg-background text-foreground sm:max-w-lg w-[95vw] max-h-[88vh] overflow-y-auto p-6 shadow-2xl">
          <DialogHeader>
            <DialogTitle className="text-base font-semibold flex items-center gap-2">
              <Activity className="size-4 text-foreground" />
              Enroll in 60-Minute SLA Watchdog
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Launches automated post-remediation CloudWatch P95 latency & error monitoring with zero-downtime rollback protection.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={onSubmitEnroll} className="space-y-4 pt-2">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-xs font-medium text-foreground">Target AWS Resource</label>
                {nodes.length > 0 && (
                  <span className="text-[10px] text-muted-foreground">
                    Discovered:{' '}
                    {nodes.find((n) => n.instance_id === enrollResourceId)?.name || defaultInstanceId || 'None'}
                  </span>
                )}
              </div>
              {nodes.length > 0 ? (
                <div className="space-y-1.5">
                  <Select
                    value={enrollResourceId || defaultInstanceId}
                    onValueChange={(val) => {
                      if (val) onEnrollResourceIdChange(val)
                    }}
                  >
                    <SelectTrigger className="bg-background border-border text-foreground text-xs font-mono">
                      <SelectValue placeholder="Select instance..." />
                    </SelectTrigger>
                    <SelectContent className="bg-background border-border text-foreground text-xs">
                      {nodes.map((n) => (
                        <SelectItem key={n.instance_id} value={n.instance_id}>
                          {n.instance_id} ({n.name || 'EC2'} · {n.state})
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    placeholder="e.g. i-1234567890abcdef0"
                    value={enrollResourceId}
                    onChange={(e) => onEnrollResourceIdChange(e.target.value)}
                    className="bg-background border-border text-foreground text-xs font-mono"
                    required
                  />
                </div>
              ) : (
                <Input
                  placeholder="e.g. i-1234567890abcdef0"
                  value={enrollResourceId}
                  onChange={(e) => onEnrollResourceIdChange(e.target.value)}
                  className="bg-background border-border text-foreground text-xs font-mono"
                  required
                />
              )}
            </div>

            <div>
              <label className="text-xs font-medium text-foreground">Remediation Action Type</label>
              <Select
                value={enrollAction}
                onValueChange={(val) => {
                  if (val) onEnrollActionChange(val)
                }}
              >
                <SelectTrigger className="mt-1 bg-background border-border text-foreground text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent className="bg-background border-border text-foreground text-xs">
                  <SelectItem value="migrate_graviton">Migrate to AWS Graviton (t4g/m7g)</SelectItem>
                  <SelectItem value="downsize">Downsize Idle Compute</SelectItem>
                  <SelectItem value="upgrade_gp3">Modernize Storage gp2 -&gt; gp3</SelectItem>
                  <SelectItem value="release_eip">Release Unattached Elastic IP</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="rounded-lg border border-border bg-muted p-3 text-xs text-foreground">
              🛡️ <strong>Safety Guarantee:</strong> During the 60-minute window, if P95 latency degrades by &gt;15%, CloudPulse automatically generates an autonomous git revert PR.
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => onEnrollModalOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={enrolling}
                className="bg-primary text-primary-foreground hover:opacity-90 font-medium"
              >
                {enrolling ? (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                ) : (
                  <Activity className="mr-1.5 size-3.5" />
                )}
                Enroll in Watchdog
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Google SRE Blameless Postmortem Dialog (Chapter 15) */}
      <Dialog open={postmortemOpen} onOpenChange={onPostmortemOpenChange}>
        <DialogContent className="sm:max-w-3xl lg:max-w-4xl w-[95vw] max-h-[88vh] flex flex-col p-0 gap-0 border-border bg-background text-foreground shadow-2xl overflow-hidden">
          <DialogHeader className="p-6 pb-4 border-b border-border shrink-0">
            <div className="flex items-center justify-between">
              <DialogTitle className="flex items-center gap-2 text-base text-foreground font-semibold">
                <FileText className="size-4" /> Google SRE Blameless Postmortem Generator
              </DialogTitle>
              <Badge variant="outline" className="text-[10px] border-border bg-muted">
                Google SRE Book Ch. 15
              </Badge>
            </div>
            <DialogDescription className="text-xs text-muted-foreground mt-0.5">
              Automated root-cause analysis, 5 Whys deduction, timeline reconstruction, and prioritized remediation actions.
            </DialogDescription>
          </DialogHeader>

          <div className="overflow-y-auto px-6 py-4 space-y-4 flex-1">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-lg border border-border bg-muted/40">
              <div className="sm:col-span-2 space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Incident Title</label>
                <Input
                  value={postmortemTitle}
                  onChange={(e) => onPostmortemTitleChange(e.target.value)}
                  placeholder="e.g. P95 Tail Latency Spike on Downsized EC2 Workloads"
                  className="bg-background border-border text-xs h-8"
                />
              </div>
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-muted-foreground">Severity</label>
                <div className="flex gap-2">
                  <Select
                    value={postmortemSeverity}
                    onValueChange={(val) => {
                      if (val) onPostmortemSeverityChange(val)
                    }}
                  >
                    <SelectTrigger className="bg-background border-border text-xs h-8">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-background border-border text-xs">
                      <SelectItem value="P0">P0 - Critical Outage</SelectItem>
                      <SelectItem value="P1">P1 - High Degradation</SelectItem>
                      <SelectItem value="P2">P2 - Moderate Latency</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button
                    size="sm"
                    className="h-8 text-xs bg-primary text-primary-foreground shrink-0"
                    disabled={postmortemLoading}
                    onClick={onGeneratePostmortem}
                    aria-label="Regenerate postmortem"
                  >
                    {postmortemLoading ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <RefreshCw className="size-3.5" />
                    )}
                  </Button>
                </div>
              </div>
            </div>

            {postmortemLoading ? (
              <div className="py-16 flex flex-col items-center justify-center gap-3">
                <Loader2 className="size-8 animate-spin text-foreground" />
                <span className="text-xs text-muted-foreground">
                  Synthesizing blameless postmortem &amp; 5 Whys root cause analysis...
                </span>
              </div>
            ) : postmortemData ? (
              <div className="space-y-5">
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="p-3 rounded-lg border border-border bg-muted/30">
                    <span className="text-[10px] text-muted-foreground">Incident ID</span>
                    <div className="mt-0.5 font-mono text-xs font-semibold truncate">
                      {postmortemData.incident_id}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-border bg-muted/30">
                    <span className="text-[10px] text-muted-foreground">Lead SRE</span>
                    <div className="mt-0.5 text-xs font-semibold truncate">
                      {postmortemData.lead_sre}
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-border bg-muted/30">
                    <span className="text-[10px] text-muted-foreground">MTTD (Mean Time to Detect)</span>
                    <div className="mt-0.5 font-mono text-xs font-bold text-foreground">
                      {postmortemData.mttd_minutes} mins
                    </div>
                  </div>
                  <div className="p-3 rounded-lg border border-border bg-muted/30">
                    <span className="text-[10px] text-muted-foreground">MTTR (Mean Time to Resolve)</span>
                    <div className="mt-0.5 font-mono text-xs font-bold text-foreground">
                      {postmortemData.mttr_minutes} mins
                    </div>
                  </div>
                </div>

                <div className="p-3.5 rounded-lg border border-border bg-muted/20">
                  <span className="text-xs font-semibold text-foreground block mb-1">
                    User Impact Summary
                  </span>
                  <p className="text-xs text-muted-foreground leading-relaxed">
                    {postmortemData.user_impact_summary}
                  </p>
                </div>

                <div className="p-3.5 rounded-lg border border-border bg-muted/20 space-y-2">
                  <span className="text-xs font-semibold text-foreground block">
                    Root Cause Analysis (Google SRE 5 Whys Chain)
                  </span>
                  <div className="space-y-2 pt-1">
                    {postmortemData.root_cause_5_whys?.map((why, idx) => (
                      <div key={idx} className="flex items-start gap-2.5 text-xs">
                        <span className="font-mono font-bold text-primary shrink-0">Why {idx + 1}:</span>
                        <span className="text-muted-foreground">{why}</span>
                      </div>
                    ))}
                  </div>
                </div>

                <div className="space-y-2">
                  <span className="text-xs font-semibold text-foreground block">
                    Chronological Incident Timeline
                  </span>
                  <div className="rounded-lg border border-border overflow-hidden">
                    <Table>
                      <TableHeader>
                        <TableRow className="border-border hover:bg-transparent">
                          <TableHead className="text-xs w-28">Timestamp</TableHead>
                          <TableHead className="text-xs w-24">Phase</TableHead>
                          <TableHead className="text-xs">Event Description</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {postmortemData.timeline?.map((event, idx) => (
                          <TableRow key={idx} className="border-border hover:bg-muted/50">
                            <TableCell className="font-mono text-xs text-muted-foreground">
                              {event.timestamp}
                            </TableCell>
                            <TableCell>
                              <Badge variant="outline" className="text-[10px] border-border bg-muted">
                                {event.phase}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-xs text-foreground">
                              {event.event}
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>

                <div className="space-y-2">
                  <span className="text-xs font-semibold text-foreground block">
                    Prioritized SRE Action Items (Google Book Standard)
                  </span>
                  <div className="rounded-lg border border-border overflow-hidden">
                    <Table>
                      <TableHeader>
                        <TableRow className="border-border hover:bg-transparent">
                          <TableHead className="text-xs w-20">Priority</TableHead>
                          <TableHead className="text-xs">Action Item</TableHead>
                          <TableHead className="text-xs w-28">Owner</TableHead>
                          <TableHead className="text-xs w-20 text-center">Status</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {postmortemData.action_items?.map((item, idx) => (
                          <TableRow key={idx} className="border-border hover:bg-muted/50">
                            <TableCell>
                              <Badge
                                variant="outline"
                                className={`text-[10px] font-mono ${
                                  item.priority === 'P0'
                                    ? 'border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300 font-bold'
                                    : item.priority === 'P1'
                                    ? 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300 font-semibold'
                                    : 'border-border bg-muted text-foreground'
                                }`}
                              >
                                {item.priority}
                              </Badge>
                            </TableCell>
                            <TableCell className="text-xs text-foreground font-medium">
                              {item.action}
                            </TableCell>
                            <TableCell className="text-xs text-muted-foreground font-mono">
                              {item.owner}
                            </TableCell>
                            <TableCell className="text-center">
                              <Badge variant="outline" className="text-[9px] border-border bg-muted">
                                {item.status}
                              </Badge>
                            </TableCell>
                          </TableRow>
                        ))}
                      </TableBody>
                    </Table>
                  </div>
                </div>

                {postmortemData.lessons_learned && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                    <div className="p-3 rounded-lg border border-emerald-500/20 bg-emerald-500/5">
                      <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 block mb-1.5">What went well</span>
                      <ul className="text-xs text-muted-foreground space-y-1 list-disc list-inside">
                        {postmortemData.lessons_learned.what_went_well?.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="p-3 rounded-lg border border-red-500/20 bg-red-500/5">
                      <span className="text-xs font-semibold text-red-700 dark:text-red-300 block mb-1.5">What went wrong</span>
                      <ul className="text-xs text-muted-foreground space-y-1 list-disc list-inside">
                        {postmortemData.lessons_learned.what_went_wrong?.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                    <div className="p-3 rounded-lg border border-sky-500/20 bg-sky-500/5">
                      <span className="text-xs font-semibold text-sky-700 dark:text-sky-300 block mb-1.5">Where we got lucky</span>
                      <ul className="text-xs text-muted-foreground space-y-1 list-disc list-inside">
                        {postmortemData.lessons_learned.where_we_got_lucky?.map((item, idx) => (
                          <li key={idx}>{item}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="py-12 text-center text-xs text-muted-foreground">
                Click &quot;Synthesize Postmortem&quot; to generate blameless postmortem report.
              </div>
            )}
          </div>

          <div className="px-6 py-3.5 border-t border-border bg-muted/20 shrink-0 flex items-center justify-between gap-3">
            <span className="text-xs text-muted-foreground">
              Format: <span className="font-mono text-foreground">Google SRE Postmortem Template</span>
            </span>
            <div className="flex items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => onPostmortemOpenChange(false)}>
                Close
              </Button>
              {postmortemData && (
                <Button
                  size="sm"
                  className="bg-primary text-primary-foreground hover:opacity-90 font-medium text-xs"
                  onClick={() => {
                    const md = `# Google SRE Blameless Postmortem: ${postmortemData.title}
**Incident ID:** ${postmortemData.incident_id}
**Severity:** ${postmortemData.severity} | **Lead SRE:** ${postmortemData.lead_sre}
**Duration:** ${postmortemData.duration_minutes}m | **MTTD:** ${postmortemData.mttd_minutes}m | **MTTR:** ${postmortemData.mttr_minutes}m

## User Impact
${postmortemData.user_impact_summary}

## Root Cause Analysis (5 Whys)
${postmortemData.root_cause_5_whys?.map((w, i) => `${i + 1}. ${w}`).join('\n')}

## Incident Timeline
${postmortemData.timeline?.map((t) => `- **${t.timestamp}**: [${t.phase}] ${t.event}`).join('\n')}

## Action Items
| Priority | Action | Owner | Status |
|---|---|---|---|
${postmortemData.action_items?.map((a) => `| ${a.priority} | ${a.action} | ${a.owner} | ${a.status} |`).join('\n')}
`
                    postmortemCopy.copy(md)
                  }}
                >
                  {postmortemCopy.copied ? (
                    <Check className="mr-1.5 size-3.5" />
                  ) : (
                    <Copy className="mr-1.5 size-3.5" />
                  )}
                  {postmortemCopy.copied ? 'Copied Markdown' : 'Copy Postmortem Markdown'}
                </Button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}

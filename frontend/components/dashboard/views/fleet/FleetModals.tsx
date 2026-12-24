'use client'

import React from 'react'
import { Check, Copy, GitPullRequest, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard'
import { formatCurrency } from '@/lib/formatters'
import type { Currency } from '@/types/dashboard'
import type { PolicyRemediationResult } from './types'

interface FleetModalsProps {
  currency: Currency
  enrollOpen: boolean
  onEnrollOpenChange: (open: boolean) => void
  newAccId: string
  onNewAccIdChange: (value: string) => void
  newAccName: string
  onNewAccNameChange: (value: string) => void
  newAccRole: string
  onNewAccRoleChange: (value: string) => void
  newAccRegion: string
  onNewAccRegionChange: (value: string) => void
  isMgmtAcc: boolean
  onIsMgmtAccChange: (value: boolean) => void
  enrolling: boolean
  enrollErrors: Record<string, string>
  onSubmitEnroll: (e: React.FormEvent) => void
  remediateModalOpen: boolean
  onRemediateModalOpenChange: (open: boolean) => void
  remediationData: PolicyRemediationResult | null
}

export function FleetModals({
  currency,
  enrollOpen,
  onEnrollOpenChange,
  newAccId,
  onNewAccIdChange,
  newAccName,
  onNewAccNameChange,
  newAccRole,
  onNewAccRoleChange,
  newAccRegion,
  onNewAccRegionChange,
  isMgmtAcc,
  onIsMgmtAccChange,
  enrolling,
  enrollErrors,
  onSubmitEnroll,
  remediateModalOpen,
  onRemediateModalOpenChange,
  remediationData,
}: FleetModalsProps) {
  const tfCopy = useCopyToClipboard()

  return (
    <>
      <Dialog open={enrollOpen} onOpenChange={onEnrollOpenChange}>
        <DialogContent className="border-border bg-background sm:max-w-lg w-[95vw] max-h-[90vh] overflow-y-auto p-6 text-foreground shadow-2xl">
          <DialogHeader>
            <DialogTitle className="text-sm font-semibold">Enroll AWS Account in Fleet</DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Register an AWS member account for multi-account parallel FinOps auditing and FOCUS lakehouse ingestion.
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={onSubmitEnroll} className="space-y-3 pt-2 text-xs">
            <div>
              <label className="text-xs text-muted-foreground block mb-1">AWS Account ID (12 digits) *</label>
              <Input
                placeholder="123456789012"
                value={newAccId}
                onChange={(e) => onNewAccIdChange(e.target.value)}
                className="font-mono border-border bg-background text-xs text-foreground"
              />
              {enrollErrors.account_id && (
                <p className="mt-1 text-[11px] text-muted-foreground underline">{enrollErrors.account_id}</p>
              )}
            </div>
            <div>
              <label className="text-xs text-muted-foreground block mb-1">Account Display Name</label>
              <Input
                placeholder="Production-Workloads-EKS"
                value={newAccName}
                onChange={(e) => onNewAccNameChange(e.target.value)}
                className="border-border bg-background text-xs text-foreground"
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground block mb-1">Cross-Account IAM Role ARN</label>
              <Input
                placeholder="arn:aws:iam::123456789012:role/CloudPulseReadOnlyRole"
                value={newAccRole}
                onChange={(e) => onNewAccRoleChange(e.target.value)}
                className="font-mono border-border bg-background text-xs text-foreground"
              />
            </div>
            <div>
              <label className="text-xs text-muted-foreground block mb-1">Primary Region</label>
              <Input
                placeholder="us-east-1"
                value={newAccRegion}
                onChange={(e) => onNewAccRegionChange(e.target.value)}
                className="border-border bg-background text-xs text-foreground"
              />
            </div>
            <div className="flex items-center gap-2 pt-1">
              <input
                type="checkbox"
                id="isMgmtAcc"
                checked={isMgmtAcc}
                onChange={(e) => onIsMgmtAccChange(e.target.checked)}
                className="rounded border-border accent-primary"
              />
              <label htmlFor="isMgmtAcc" className="text-xs text-muted-foreground cursor-pointer">
                Mark as AWS Organizations Management (Payer) Account
              </label>
            </div>
            <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2 pt-3">
              <Button type="button" variant="ghost" size="sm" onClick={() => onEnrollOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                className="bg-primary text-primary-foreground hover:opacity-90 font-medium"
                disabled={enrolling}
              >
                {enrolling ? <Loader2 className="mr-1 size-3 animate-spin" /> : null} Enroll Account
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={remediateModalOpen} onOpenChange={onRemediateModalOpenChange}>
        <DialogContent className="border-border bg-background sm:max-w-2xl lg:max-w-3xl w-[95vw] max-h-[88vh] flex flex-col p-0 gap-0 text-foreground shadow-2xl overflow-hidden">
          <DialogHeader className="p-6 pb-4 border-b border-border shrink-0">
            <DialogTitle className="text-sm font-semibold flex items-center gap-2">
              <GitPullRequest className="size-4" /> Autonomous FinOps GitOps PR Generated
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Production Terraform PR constructed with closed-loop SLA watchdog canary monitoring.
            </DialogDescription>
          </DialogHeader>

          {remediationData && (
            <>
              <div className="overflow-y-auto px-6 py-4 space-y-4 flex-1 text-xs">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 p-3 rounded-xl border border-border bg-muted/20">
                  <div>
                    <span className="text-muted-foreground block text-[11px]">GitOps Target Branch</span>
                    <span className="font-mono font-semibold text-foreground truncate block">
                      {remediationData.branch_name}
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block text-[11px]">Estimated Monthly Recovery</span>
                    <span className="font-semibold text-foreground">
                      {formatCurrency(remediationData.estimated_monthly_savings, currency)}/mo
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block text-[11px]">SLA Canary Watchdog</span>
                    <span className="font-mono text-foreground">
                      {remediationData.canary_watchdog_id} (60m Window)
                    </span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block text-[11px]">Policy Rule</span>
                    <span className="font-semibold text-foreground">{remediationData.policy_name}</span>
                  </div>
                </div>

                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <span className="font-semibold text-xs text-foreground">
                      Generated Terraform / OpenTofu HCL
                    </span>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-6 text-[11px] border-border"
                      onClick={() => void tfCopy.copy(remediationData.terraform_hcl)}
                    >
                      {tfCopy.copied ? <Check className="size-3 mr-1" /> : <Copy className="size-3 mr-1" />}
                      {tfCopy.copied ? 'Copied HCL' : 'Copy HCL'}
                    </Button>
                  </div>
                  <pre className="p-3.5 rounded-xl bg-muted/40 border border-border font-mono text-[11px] text-foreground max-h-64 overflow-y-auto whitespace-pre">
                    {remediationData.terraform_hcl}
                  </pre>
                </div>
              </div>

              <div className="px-6 py-3.5 border-t border-border bg-muted/20 shrink-0 flex items-center justify-end gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  className="text-xs border-border"
                  onClick={() => onRemediateModalOpenChange(false)}
                >
                  Close
                </Button>
                <Button
                  size="sm"
                  className="bg-primary text-primary-foreground text-xs font-medium"
                  onClick={() => onRemediateModalOpenChange(false)}
                >
                  Merge via CI/CD GitOps
                </Button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

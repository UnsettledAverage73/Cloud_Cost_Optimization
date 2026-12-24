'use client'

import React from 'react'
import { ExternalLink } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { formatCurrency } from '@/lib/formatters'
import type { Currency } from '@/types/dashboard'
import type { GitOpsAuditEntry } from './types'

interface AuditTrailTabProps {
  auditLog: GitOpsAuditEntry[]
  currency: Currency
}

export function AuditTrailTab({ auditLog, currency }: AuditTrailTabProps) {
  return (
    <Card className="border-border bg-card">
      <CardHeader>
        <CardTitle className="text-base">GitOps Infrastructure Pull Request Audit Trail</CardTitle>
        <p className="text-xs text-muted-foreground mt-1">
          Full cryptographic history of all synthesized pull requests, branches, and approvals for compliance audits.
        </p>
      </CardHeader>
      <CardContent>
        {auditLog.length === 0 ? (
          <div className="py-12 text-center text-xs text-muted-foreground">
            No GitOps PRs generated yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow className="border-border hover:bg-transparent">
                  <TableHead className="text-xs">Timestamp</TableHead>
                  <TableHead className="text-xs">PR Title / Summary</TableHead>
                  <TableHead className="text-xs">Resource</TableHead>
                  <TableHead className="text-xs">Branch</TableHead>
                  <TableHead className="text-xs">Repository</TableHead>
                  <TableHead className="text-xs text-center">Status</TableHead>
                  <TableHead className="text-xs text-right">Monthly Impact</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {auditLog.map((log, idx) => {
                  const rawTime = log.created_at || log.timestamp
                  const timeStr = rawTime
                    ? new Date(
                        typeof rawTime === 'number' && rawTime < 1e11 ? rawTime * 1000 : rawTime
                      ).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                    : 'Recent'
                  const savingsVal =
                    log.monthly_savings || log.estimated_monthly_savings || log.total_monthly_savings || 0
                  const targetRes =
                    log.resource_id ||
                    log.target_resource ||
                    (log.findings_count ? `${log.findings_count} resources` : 'multi-resource')
                  const isRollback =
                    log.is_rollback || log.status === 'rolled_back' || log.status === 'rollback_pr_ready'

                  return (
                    <TableRow key={`${log.pr_id || idx}`} className="border-border hover:bg-muted/50">
                      <TableCell className="text-xs text-muted-foreground font-mono">
                        {timeStr}
                      </TableCell>
                      <TableCell className="text-xs font-medium max-w-xs">
                        {log.pull_request_url ? (
                          <a
                            href={log.pull_request_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="text-foreground hover:underline flex items-center gap-1"
                          >
                            <span className="truncate">
                              {log.title || log.pr_title || 'Autonomous Optimization PR'}
                            </span>
                            <ExternalLink className="size-3 shrink-0" />
                          </a>
                        ) : (
                          <span className="truncate">
                            {log.title || log.pr_title || 'Autonomous Optimization PR'}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-xs font-mono font-semibold text-foreground">
                        {targetRes}
                      </TableCell>
                      <TableCell className="text-xs font-mono text-muted-foreground">
                        {log.branch_name || 'main'}
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground">
                        {log.repo_name || 'infrastructure/aws-workloads'}
                      </TableCell>
                      <TableCell className="text-center">
                        <Badge
                          variant="outline"
                          className="border-border bg-muted text-foreground text-[10px]"
                        >
                          {isRollback ? 'ROLLBACK PR' : log.status || 'PR_READY'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right text-xs font-semibold text-foreground">
                        {savingsVal > 0
                          ? `Saves ${formatCurrency(savingsVal, currency)}`
                          : isRollback
                          ? 'Safety Revert'
                          : 'Optimized'}
                      </TableCell>
                    </TableRow>
                  )
                })}
              </TableBody>
            </Table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

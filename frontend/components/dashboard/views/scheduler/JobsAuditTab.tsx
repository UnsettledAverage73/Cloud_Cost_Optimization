'use client'

import React from 'react'
import { History } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { EmptyState, TableSkeleton } from '@/components/empty-state'
import type { SchedulerJob } from './types'

interface JobsAuditTabProps {
  jobs: SchedulerJob[]
  loading: boolean
  onOverride: (jobId: string, action: 'KEEP_RUNNING' | 'STOP_NOW', hours?: number) => void
}

export function JobsAuditTab({ jobs, loading, onOverride }: JobsAuditTabProps) {
  return (
    <Card className="border-border bg-card">
      <CardHeader className="pb-3">
        <CardTitle className="text-base font-medium flex items-center justify-between">
          <span>Auditable Job Pipeline & Guardian Safety Gate</span>
          <span className="text-xs font-normal text-muted-foreground">Full state lifecycle history</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <TableSkeleton rows={4} cols={6} />
        ) : jobs.length === 0 ? (
          <EmptyState
            icon={History}
            title="No Execution Jobs Recorded"
            description="Jobs triggered by schedules, pre-warming, or manual interventions will appear here."
            className="my-4 border-0"
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted">
                <TableRow className="border-border">
                  <TableHead className="text-xs">Job ID / Time</TableHead>
                  <TableHead className="text-xs">Instance</TableHead>
                  <TableHead className="text-xs">Action</TableHead>
                  <TableHead className="text-xs">Status</TableHead>
                  <TableHead className="text-xs">Reason / Validation Details</TableHead>
                  <TableHead className="text-xs text-right">Grace Period Action</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {jobs.map((j) => {
                  const isBlocked = j.status === 'BLOCKED'
                  const isNotifying = j.status === 'NOTIFYING'

                  return (
                    <TableRow key={j.id} className="border-border hover:bg-muted/50">
                      <TableCell className="text-xs">
                        <div className="font-mono text-foreground font-semibold">{j.id.slice(0, 8)}...</div>
                        <div className="text-[10px] text-muted-foreground">
                          {j.scheduled_at ? new Date(j.scheduled_at).toLocaleTimeString() : 'N/A'}
                        </div>
                      </TableCell>
                      <TableCell className="font-mono text-xs text-foreground font-semibold">
                        {j.instance_id}
                      </TableCell>
                      <TableCell>
                        <span className="text-xs font-semibold px-2 py-0.5 rounded border border-border bg-muted text-foreground">
                          {j.action}
                        </span>
                      </TableCell>
                      <TableCell>
                        <Badge
                          className={`text-[10px] border-border ${
                            isBlocked
                              ? 'bg-muted text-muted-foreground line-through'
                              : isNotifying
                              ? 'bg-muted text-foreground animate-pulse'
                              : 'bg-muted text-foreground'
                          }`}
                        >
                          {j.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-xs max-w-xs">
                        {isBlocked ? (
                          <div className="text-foreground font-medium underline">Blocked: {j.blocked_reason}</div>
                        ) : (
                          <div className="text-muted-foreground">{j.reason || 'Normal schedule dispatch'}</div>
                        )}
                        {j.execution_details?.guardian_checks && (
                          <div className="text-[10px] text-muted-foreground mt-0.5">
                            SSH: {j.execution_details.guardian_checks.active_ssh ? 'Active' : 'Clear'} · Backup:{' '}
                            {j.execution_details.guardian_checks.backup_running ? 'Active' : 'Clear'}
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="text-right">
                        {isNotifying && (
                          <div className="flex items-center justify-end gap-1.5">
                            <Button
                              size="sm"
                              variant="ghost"
                              onClick={() => onOverride(j.id, 'KEEP_RUNNING', 2)}
                              className="text-foreground border border-border bg-background hover:bg-muted h-6 px-2 text-[10px]"
                            >
                              Override (2h)
                            </Button>
                            <Button
                              size="sm"
                              onClick={() => onOverride(j.id, 'STOP_NOW')}
                              className="bg-primary text-primary-foreground hover:opacity-90 h-6 px-2 text-[10px]"
                            >
                              Stop Now
                            </Button>
                          </div>
                        )}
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

'use client'

import React from 'react'
import { Calendar, Plus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { EmptyState, TableSkeleton } from '@/components/empty-state'
import type { InstanceSchedule } from './types'

interface SchedulesTabProps {
  schedules: InstanceSchedule[]
  loading: boolean
  onOpenCreate: () => void
  onDelete: (id: string) => void
}

export function SchedulesTab({ schedules, loading, onOpenCreate, onDelete }: SchedulesTabProps) {
  return (
    <Card className="border-white/8 bg-card/70 backdrop-blur">
      <CardHeader className="pb-3">
        <CardTitle className="text-base font-medium flex items-center justify-between">
          <span>Configured Instance Schedules</span>
          <span className="text-xs font-normal text-muted-foreground">Evaluates every 60 seconds</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="p-0">
        {loading ? (
          <TableSkeleton rows={4} cols={7} />
        ) : schedules.length === 0 ? (
          <EmptyState
            icon={Calendar}
            title="No Active Schedules"
            description="Configure working windows, grace periods, and pre-warm leads to eliminate off-hours idle waste."
            action={
              <Button
                size="sm"
                className="bg-primary text-primary-foreground hover:opacity-90 font-medium"
                onClick={onOpenCreate}
              >
                <Plus className="mr-1.5 size-3.5" />
                New Schedule
              </Button>
            }
            className="my-4 border-0"
          />
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader className="bg-muted">
                <TableRow className="border-border">
                  <TableHead className="text-xs">Instance ID</TableHead>
                  <TableHead className="text-xs">Working Window</TableHead>
                  <TableHead className="text-xs">Active Days</TableHead>
                  <TableHead className="text-xs">Pre-Warm Lead</TableHead>
                  <TableHead className="text-xs">Grace Period</TableHead>
                  <TableHead className="text-xs">Status</TableHead>
                  <TableHead className="text-xs text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {schedules.map((s) => {
                  const daysActive = [
                    s.monday && 'M',
                    s.tuesday && 'Tu',
                    s.wednesday && 'W',
                    s.thursday && 'Th',
                    s.friday && 'F',
                    s.saturday && 'Sa',
                    s.sunday && 'Su',
                  ]
                    .filter(Boolean)
                    .join(', ')

                  return (
                    <TableRow key={s.id} className="border-border hover:bg-muted/50">
                      <TableCell className="font-mono text-xs font-semibold text-foreground">
                        {s.instance_id}
                      </TableCell>
                      <TableCell className="text-xs">
                        <span className="font-medium text-foreground">{s.start_time}</span>
                        <span className="text-muted-foreground mx-1.5">to</span>
                        <span className="font-medium text-foreground">{s.stop_time}</span>
                        <span className="text-[10px] text-muted-foreground ml-1.5">({s.timezone})</span>
                      </TableCell>
                      <TableCell className="text-xs text-muted-foreground font-mono">
                        {daysActive || 'None'}
                      </TableCell>
                      <TableCell className="text-xs font-mono text-foreground">
                        {s.prewarm_minutes} mins
                      </TableCell>
                      <TableCell className="text-xs font-mono text-muted-foreground">
                        {s.grace_period_minutes} mins
                      </TableCell>
                      <TableCell>
                        <Badge className="border-border bg-muted text-foreground text-[10px]">
                          ENABLED
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => onDelete(s.id)}
                          className="text-muted-foreground hover:text-foreground underline h-7 px-2 text-xs"
                        >
                          Delete
                        </Button>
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

'use client'

import React from 'react'
import { Loader2, ShieldCheck, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type { SchedulerDays, SchedulerNode } from './types'

const WEEKDAYS: Array<{ key: keyof SchedulerDays; label: string }> = [
  { key: 'monday', label: 'Mon' },
  { key: 'tuesday', label: 'Tue' },
  { key: 'wednesday', label: 'Wed' },
  { key: 'thursday', label: 'Thu' },
  { key: 'friday', label: 'Fri' },
  { key: 'saturday', label: 'Sat' },
  { key: 'sunday', label: 'Sun' },
]

interface InstanceIdFieldProps {
  nodes: SchedulerNode[]
  defaultInstanceId: string
  value: string
  onChange: (value: string) => void
}

function InstanceIdField({ nodes, defaultInstanceId, value, onChange }: InstanceIdFieldProps) {
  return (
    <div>
      <div className="flex items-center justify-between">
        <label className="text-xs font-medium text-foreground">EC2 Instance ID</label>
        {nodes.length > 0 && (
          <span className="text-[10px] text-muted-foreground">
            Discovered: {nodes.find((n) => n.instance_id === value)?.name || defaultInstanceId || 'None'}
          </span>
        )}
      </div>
      {nodes.length > 0 ? (
        <div className="space-y-1.5 mt-1">
          <Select
            value={value || defaultInstanceId}
            onValueChange={(val) => {
              if (val) onChange(val)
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
            value={value}
            onChange={(e) => onChange(e.target.value)}
            className="bg-background border-border text-foreground text-xs font-mono"
            required
          />
        </div>
      ) : (
        <Input
          placeholder="e.g. i-1234567890abcdef0"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          className="mt-1 bg-background border-border text-foreground text-xs font-mono"
          required
        />
      )}
    </div>
  )
}

interface SchedulerModalsProps {
  nodes: SchedulerNode[]
  defaultInstanceId: string
  createModalOpen: boolean
  onCreateModalOpenChange: (open: boolean) => void
  formInstanceId: string
  onFormInstanceIdChange: (value: string) => void
  formTimezone: string
  onFormTimezoneChange: (value: string) => void
  formPrewarmMins: number
  onFormPrewarmMinsChange: (value: number) => void
  formStartTime: string
  onFormStartTimeChange: (value: string) => void
  formStopTime: string
  onFormStopTimeChange: (value: string) => void
  formDays: SchedulerDays
  onToggleDay: (day: keyof SchedulerDays) => void
  onSaveSchedule: (e: React.FormEvent) => void
  triggerModalOpen: boolean
  onTriggerModalOpenChange: (open: boolean) => void
  manualInstanceId: string
  onManualInstanceIdChange: (value: string) => void
  manualAction: string
  onManualActionChange: (value: string) => void
  manualDryRun: boolean
  onManualDryRunChange: (value: boolean) => void
  triggering: boolean
  onManualTrigger: (e: React.FormEvent) => void
}

export function SchedulerModals({
  nodes,
  defaultInstanceId,
  createModalOpen,
  onCreateModalOpenChange,
  formInstanceId,
  onFormInstanceIdChange,
  formTimezone,
  onFormTimezoneChange,
  formPrewarmMins,
  onFormPrewarmMinsChange,
  formStartTime,
  onFormStartTimeChange,
  formStopTime,
  onFormStopTimeChange,
  formDays,
  onToggleDay,
  onSaveSchedule,
  triggerModalOpen,
  onTriggerModalOpenChange,
  manualInstanceId,
  onManualInstanceIdChange,
  manualAction,
  onManualActionChange,
  manualDryRun,
  onManualDryRunChange,
  triggering,
  onManualTrigger,
}: SchedulerModalsProps) {
  return (
    <>
      <Dialog open={createModalOpen} onOpenChange={onCreateModalOpenChange}>
        <DialogContent className="border-border bg-background text-foreground sm:max-w-lg w-[95vw] max-h-[90vh] overflow-y-auto p-6 shadow-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold flex items-center gap-2">
              <Zap className="size-4 text-foreground" />
              Create Operational Schedule
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Define daily operating windows, pre-warming lead times, and grace periods for an EC2 instance.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={onSaveSchedule} className="space-y-4 pt-2">
            <InstanceIdField
              nodes={nodes}
              defaultInstanceId={defaultInstanceId}
              value={formInstanceId}
              onChange={onFormInstanceIdChange}
            />

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-foreground">Timezone</label>
                <Select
                  value={formTimezone}
                  onValueChange={(val) => {
                    if (val) onFormTimezoneChange(val)
                  }}
                >
                  <SelectTrigger className="mt-1 bg-background border-border text-foreground text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-background border-border text-foreground text-xs">
                    <SelectItem value="Asia/Kolkata">Asia/Kolkata (IST)</SelectItem>
                    <SelectItem value="UTC">UTC</SelectItem>
                    <SelectItem value="America/New_York">America/New_York (EST)</SelectItem>
                    <SelectItem value="Europe/London">Europe/London (GMT)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <label className="text-xs font-medium text-foreground">Pre-Warm Lead (Mins)</label>
                <Input
                  type="number"
                  min="0"
                  max="60"
                  value={formPrewarmMins}
                  onChange={(e) => onFormPrewarmMinsChange(Number(e.target.value))}
                  className="mt-1 bg-background border-border text-foreground text-xs font-mono"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-foreground">START Time (24h)</label>
                <Input
                  type="time"
                  value={formStartTime}
                  onChange={(e) => onFormStartTimeChange(e.target.value)}
                  className="mt-1 bg-background border-border text-foreground text-xs font-mono"
                  required
                />
              </div>
              <div>
                <label className="text-xs font-medium text-foreground">STOP Time (24h)</label>
                <Input
                  type="time"
                  value={formStopTime}
                  onChange={(e) => onFormStopTimeChange(e.target.value)}
                  className="mt-1 bg-background border-border text-foreground text-xs font-mono"
                  required
                />
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-foreground block mb-1.5">Active Days</label>
              <div className="grid grid-cols-7 gap-1 text-center">
                {WEEKDAYS.map((d) => (
                  <button
                    type="button"
                    key={d.key}
                    aria-pressed={formDays[d.key]}
                    onClick={() => onToggleDay(d.key)}
                    className={`py-1.5 text-xs rounded border transition-colors ${
                      formDays[d.key]
                        ? 'bg-primary text-primary-foreground font-semibold border-primary'
                        : 'bg-background border-border text-muted-foreground hover:text-foreground'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => onCreateModalOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" size="sm" className="bg-primary text-primary-foreground hover:opacity-90 font-medium">
                Save Operational Schedule
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={triggerModalOpen} onOpenChange={onTriggerModalOpenChange}>
        <DialogContent className="border-border bg-background text-foreground sm:max-w-lg w-[95vw] max-h-[90vh] overflow-y-auto p-6 shadow-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-semibold flex items-center gap-2">
              <ShieldCheck className="size-4 text-foreground" />
              Manual Trigger (Guardian Protected)
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              Immediately dispatch an EC2 power state request through the Guardian validation layer.
            </DialogDescription>
          </DialogHeader>

          <form onSubmit={onManualTrigger} className="space-y-4 pt-2">
            <InstanceIdField
              nodes={nodes}
              defaultInstanceId={defaultInstanceId}
              value={manualInstanceId}
              onChange={onManualInstanceIdChange}
            />

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs font-medium text-foreground">Action</label>
                <Select
                  value={manualAction}
                  onValueChange={(val) => {
                    if (val) onManualActionChange(val)
                  }}
                >
                  <SelectTrigger className="mt-1 bg-background border-border text-foreground text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-background border-border text-foreground text-xs">
                    <SelectItem value="START">START Instance</SelectItem>
                    <SelectItem value="STOP">STOP Instance</SelectItem>
                    <SelectItem value="PREWARM">PREWARM Instance</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div>
                <label className="text-xs font-medium text-foreground">Execution Mode</label>
                <Select
                  value={manualDryRun ? 'dry_run' : 'live'}
                  onValueChange={(v) => onManualDryRunChange(v === 'dry_run')}
                >
                  <SelectTrigger className="mt-1 bg-background border-border text-foreground text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-background border-border text-foreground text-xs">
                    <SelectItem value="dry_run">Dry Run (Simulate)</SelectItem>
                    <SelectItem value="live">Live AWS Execution</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted p-3 text-xs text-foreground">
              <span className="font-semibold">Guardian Gate:</span> Every request will verify active SSH sessions, EBS snapshots, and tag guardrails before any cloud action.
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button type="button" variant="outline" size="sm" onClick={() => onTriggerModalOpenChange(false)}>
                Cancel
              </Button>
              <Button
                type="submit"
                size="sm"
                disabled={triggering}
                className="bg-primary text-primary-foreground hover:opacity-90 font-medium"
              >
                {triggering ? <Loader2 className="size-3.5 animate-spin mr-1.5" /> : <Zap className="size-3.5 mr-1.5" />}
                Dispatch through Guardian
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}

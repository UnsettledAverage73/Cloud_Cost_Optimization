'use client'

import React, { useEffect, useMemo, useState } from 'react'
import {
  AlertCircle,
  Bell,
  Bot,
  Check,
  CheckCircle2,
  CircleDollarSign,
  Loader2,
  Plus,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  X,
  Zap,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { MetricCard, SectionTitle } from '@/components/dashboard'
import { JobsAuditTab } from './scheduler/JobsAuditTab'
import { PoliciesTab } from './scheduler/PoliciesTab'
import { SchedulerModals } from './scheduler/SchedulerModals'
import { SchedulesTab } from './scheduler/SchedulesTab'
import { TurnOnTab } from './scheduler/TurnOnTab'
import type { SchedulerDays, SchedulerJob, SchedulerPrewarmViewProps, SchedulerTab } from './scheduler/types'
import { useSchedulerData } from './scheduler/useSchedulerData'

export function SchedulerPrewarmView({ apiUrl, nodes = [] }: SchedulerPrewarmViewProps) {
  const runningNode = useMemo(() => {
    if (!Array.isArray(nodes) || nodes.length === 0) return null
    return nodes.find((n) => n.state === 'running' || n.instance_state === 'running') || nodes[0]
  }, [nodes])

  const defaultInstanceId = runningNode?.instance_id || ''

  const [activeTab, setActiveTab] = useState<SchedulerTab>('turnon')
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [triggerModalOpen, setTriggerModalOpen] = useState(false)
  const [wakeEnv, setWakeEnv] = useState('dev')
  const [wakeTtlMinutes, setWakeTtlMinutes] = useState(120)

  const [formInstanceId, setFormInstanceId] = useState(defaultInstanceId)
  const [formTimezone, setFormTimezone] = useState('Asia/Kolkata')
  const [formStartTime, setFormStartTime] = useState('08:00')
  const [formStopTime, setFormStopTime] = useState('20:00')
  const [formDays, setFormDays] = useState<SchedulerDays>({
    monday: true,
    tuesday: true,
    wednesday: true,
    thursday: true,
    friday: true,
    saturday: false,
    sunday: false,
  })
  const [formPrewarmMins, setFormPrewarmMins] = useState(15)
  const [formGraceMins] = useState(10)

  const [manualInstanceId, setManualInstanceId] = useState(defaultInstanceId)
  const [manualAction, setManualAction] = useState('STOP')
  const [manualDryRun, setManualDryRun] = useState(true)

  useEffect(() => {
    if (defaultInstanceId) {
      if (!formInstanceId) setFormInstanceId(defaultInstanceId)
      if (!manualInstanceId) setManualInstanceId(defaultInstanceId)
    }
  }, [defaultInstanceId, formInstanceId, manualInstanceId])

  const {
    schedules,
    jobs,
    envPolicies,
    waves,
    rdsAlerts,
    turnOnStrategies,
    wakeups,
    selectedStrategyArtifact,
    setSelectedStrategyArtifact,
    predictiveRecommendation,
    loading,
    evaluating,
    waking,
    triggering,
    analyzingTelemetry,
    feedback,
    setFeedback,
    saveSchedule,
    deleteSchedule,
    overrideJob,
    evaluateNow,
    triggerManualJob,
    analyzeTelemetry,
    applyPredictive,
    wakeEnvironment,
    generateTurnOnTemplate,
    sleepWakeup,
    createNonProdPolicy,
    executePolicyWave,
    startInstance,
  } = useSchedulerData(apiUrl)

  const notifyingJobs = useMemo(() => {
    const active = jobs.filter(
      (j) =>
        (j.status === 'NOTIFYING' || (j.status === 'PENDING' && j.action === 'STOP')) &&
        j.instance_id !== 'i-0a1b2c3d4e5f60718'
    )
    const seen = new Set<string>()
    const unique: SchedulerJob[] = []
    for (const j of active) {
      if (!seen.has(j.instance_id)) {
        seen.add(j.instance_id)
        unique.push(j)
      }
    }
    return unique
  }, [jobs])

  const activeNotifyingOnly = useMemo(() => jobs.filter((j) => j.status === 'NOTIFYING'), [jobs])

  const handleSaveSchedule = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!formInstanceId.trim()) return
    const ok = await saveSchedule({
      instance_id: formInstanceId.trim(),
      timezone: formTimezone,
      start_time: formStartTime,
      stop_time: formStopTime,
      ...formDays,
      prewarm_minutes: Number(formPrewarmMins),
      grace_period_minutes: Number(formGraceMins),
      enabled: true,
    })
    if (ok) {
      setCreateModalOpen(false)
      setFormInstanceId('')
    }
  }

  const handleManualTrigger = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!manualInstanceId.trim()) return
    const ok = await triggerManualJob({
      instance_id: manualInstanceId.trim(),
      action: manualAction,
      dry_run: manualDryRun,
    })
    if (ok) {
      setTriggerModalOpen(false)
      setManualInstanceId('')
    }
  }

  return (
    <div className="space-y-6">
      <SectionTitle
        eyebrow="FINOPS AUTOMATION & PRE-WARMING"
        title="OptiScale Operational Scheduling & Guardian Pipeline"
        description="Autonomous instance lifecycle scheduling, 10-minute developer grace periods, and pre-flight Guardian safety validations."
        action={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={() => void analyzeTelemetry(formInstanceId.trim() || defaultInstanceId)}
              disabled={analyzingTelemetry}
              className="border-border bg-background text-foreground hover:bg-muted"
            >
              {analyzingTelemetry ? (
                <Loader2 className="size-3.5 animate-spin mr-1.5" />
              ) : (
                <Bot className="size-3.5 mr-1.5" />
              )}
              AI Telemetry Analysis
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => void evaluateNow(true)}
              disabled={evaluating}
              className="border-border bg-background text-foreground hover:bg-muted"
            >
              {evaluating ? (
                <Loader2 className="size-3.5 animate-spin mr-1.5" />
              ) : (
                <RefreshCw className="size-3.5 mr-1.5" />
              )}
              Evaluate Now
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => setTriggerModalOpen(true)}
              className="border-border bg-background text-foreground hover:bg-muted"
            >
              <Zap className="size-3.5 mr-1.5" />
              Manual Trigger
            </Button>
            <Button
              size="sm"
              onClick={() => setCreateModalOpen(true)}
              className="bg-primary text-primary-foreground hover:opacity-90 font-medium"
            >
              <Plus className="size-3.5 mr-1.5" />
              New Schedule
            </Button>
          </div>
        }
      />

      {predictiveRecommendation && (
        <div className="rounded-xl border border-border bg-card p-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="size-10 rounded-xl border border-border bg-muted flex items-center justify-center text-foreground shrink-0">
                <Sparkles className="size-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-semibold text-foreground">Predictive Pre-Warming Pattern Detected</span>
                  <Badge className="border-border bg-muted text-foreground">
                    {Math.round(predictiveRecommendation.confidence * 100)}% Confidence
                  </Badge>
                </div>
                <p className="mt-1 text-xs sm:text-sm text-muted-foreground">
                  {predictiveRecommendation.reason}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-3 text-xs">
                  <span className="text-muted-foreground">
                    Target:{' '}
                    <code className="text-foreground font-mono font-semibold">
                      {predictiveRecommendation.instance_id}
                    </code>
                  </span>
                  <span className="text-muted-foreground">
                    User Activity:{' '}
                    <strong className="text-foreground">{predictiveRecommendation.detected_activity_start}</strong>
                  </span>
                  <span className="text-muted-foreground">
                    Pre-Warm Start:{' '}
                    <strong className="text-foreground">{predictiveRecommendation.recommended_start_time}</strong>
                  </span>
                  <span className="text-muted-foreground">
                    Stop Time:{' '}
                    <strong className="text-foreground">{predictiveRecommendation.recommended_stop_time}</strong>
                  </span>
                  <span className="text-foreground font-medium">
                    Est. Waste Reduction: ~{predictiveRecommendation.estimated_savings_percent}%
                  </span>
                </div>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <Button
                size="sm"
                onClick={() => void applyPredictive()}
                className="bg-primary text-primary-foreground hover:opacity-90 font-medium"
              >
                <Check className="size-3.5 mr-1.5" />
                Activate Schedule
              </Button>
            </div>
          </div>
        </div>
      )}

      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className="flex items-center justify-between p-3.5 rounded-xl border text-sm border-border bg-muted text-foreground"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="size-4 shrink-0" />
            <span>{feedback.message}</span>
          </div>
          <button
            type="button"
            aria-label="Dismiss message"
            onClick={() => setFeedback(null)}
            className="text-muted-foreground hover:text-foreground"
          >
            <X className="size-4" />
          </button>
        </div>
      )}

      {notifyingJobs.length > 0 && (
        <div className="space-y-3">
          {notifyingJobs.map((job) => (
            <div key={job.id} className="rounded-xl border border-border bg-card p-5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="flex items-start gap-3">
                  <div className="size-10 rounded-xl border border-border bg-muted flex items-center justify-center text-foreground shrink-0 animate-pulse">
                    <Bell className="size-5" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-foreground">10-Minute Grace Period Active</span>
                      <Badge className="border-border bg-muted text-foreground">PENDING STOP</Badge>
                    </div>
                    <p className="mt-1 text-xs sm:text-sm text-foreground">
                      Instance <code className="font-mono text-foreground font-bold">{job.instance_id}</code> will shut down according to scheduled business closure.
                    </p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      Reason: {job.reason || 'Evening operational power-off window reached.'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void overrideJob(job.id, 'KEEP_RUNNING', 2)}
                    className="border-border bg-background text-foreground hover:bg-muted"
                  >
                    <CheckCircle2 className="size-3.5 mr-1.5" />
                    KEEP RUNNING (2h)
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => void overrideJob(job.id, 'STOP_NOW')}
                    className="bg-primary text-primary-foreground hover:opacity-90 font-medium"
                  >
                    <Zap className="size-3.5 mr-1.5" />
                    STOP NOW
                  </Button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          icon={Server}
          label="Managed EC2 Schedules"
          value={schedules.length}
          detail="Active operational time windows"
          tone="neutral"
        />
        <MetricCard
          icon={Zap}
          label="Predictive Pre-Warming"
          value="15m Lead"
          detail="Pre-heats instances before user surge"
          tone="neutral"
        />
        <MetricCard
          icon={ShieldCheck}
          label="Guardian Safety Gate"
          value="Online"
          detail="SSH, Backup & Tag checks enforced"
          tone="neutral"
        />
        <MetricCard
          icon={CircleDollarSign}
          label="Est. Off-Hours Savings"
          value="~68%"
          detail="Eliminates overnight & weekend waste"
          tone="neutral"
        />
      </div>

      {activeNotifyingOnly.length > 0 && (
        <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 space-y-3 shadow-sm">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="relative flex size-3">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-amber-400 opacity-75" />
                <span className="relative inline-flex rounded-full size-3 bg-amber-500" />
              </span>
              <span className="text-sm font-bold text-amber-800 dark:text-amber-200">
                Active 10-Minute Pre-Stop Grace Period ({activeNotifyingOnly.length} instances pending shutdown)
              </span>
            </div>
            <Badge variant="outline" className="border-amber-500/40 bg-card text-amber-700 dark:text-amber-300 font-mono text-xs">
              Slack Alert Dispatched
            </Badge>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {activeNotifyingOnly.map((nj) => (
              <div
                key={nj.id}
                className="p-3 rounded-lg border border-border bg-card/90 flex flex-col justify-between gap-2.5"
              >
                <div>
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-foreground">{nj.instance_id}</span>
                    <Badge
                      variant="outline"
                      className="border-amber-500/30 text-amber-600 dark:text-amber-400 text-[10px] animate-pulse"
                    >
                      10m Grace Countdown
                    </Badge>
                  </div>
                  <p className="text-xs text-muted-foreground mt-1 line-clamp-2">
                    {nj.reason || 'Sustained idle inactivity detected across CPU & Network I/O.'}
                  </p>
                </div>

                <div className="flex items-center justify-end gap-2 pt-2 border-t border-border/60">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void overrideJob(nj.id, 'KEEP_RUNNING', 2)}
                    className="h-7 text-xs border-sky-500/40 text-sky-700 dark:text-sky-300 bg-sky-500/10 hover:bg-sky-500/20 font-semibold"
                  >
                    ⏳ Keep Running (+2h)
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => void overrideJob(nj.id, 'STOP_NOW')}
                    className="h-7 text-xs border-rose-500/40 text-rose-700 dark:text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 font-semibold"
                  >
                    ⚡ Stop Now
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center justify-between border-b border-border pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant={activeTab === 'turnon' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setActiveTab('turnon')}
            className={
              activeTab === 'turnon'
                ? 'bg-primary text-primary-foreground font-medium'
                : 'text-muted-foreground hover:text-foreground'
            }
          >
            Priority Auto Turn-On ({turnOnStrategies.length || 4})
          </Button>
          <Button
            variant={activeTab === 'schedules' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setActiveTab('schedules')}
            className={
              activeTab === 'schedules'
                ? 'bg-primary text-primary-foreground font-medium'
                : 'text-muted-foreground hover:text-foreground'
            }
          >
            Operational Schedules ({schedules.length})
          </Button>
          <Button
            variant={activeTab === 'jobs' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setActiveTab('jobs')}
            className={
              activeTab === 'jobs'
                ? 'bg-primary text-primary-foreground font-medium'
                : 'text-muted-foreground hover:text-foreground'
            }
          >
            Execution & Guardian Audit ({jobs.length})
          </Button>
          <Button
            variant={activeTab === 'policies' ? 'default' : 'ghost'}
            size="sm"
            onClick={() => setActiveTab('policies')}
            className={
              activeTab === 'policies'
                ? 'bg-primary text-primary-foreground font-medium'
                : 'text-muted-foreground hover:text-foreground'
            }
          >
            Environment Policies ({envPolicies.length})
          </Button>
        </div>
        <span className="text-xs text-muted-foreground hidden sm:inline">
          Timezone: <span className="font-mono text-foreground font-medium">Asia/Kolkata (IST)</span>
        </span>
      </div>

      {activeTab === 'turnon' && (
        <TurnOnTab
          nodes={nodes}
          wakeEnv={wakeEnv}
          onWakeEnvChange={setWakeEnv}
          wakeTtlMinutes={wakeTtlMinutes}
          onWakeTtlChange={setWakeTtlMinutes}
          waking={waking}
          onWakeOnDemand={() => void wakeEnvironment(wakeEnv, wakeTtlMinutes)}
          onStartInstance={(instanceId, ttl, region) => void startInstance(instanceId, ttl, region)}
          onEnableAutoTurnOn={(instanceId) =>
            void saveSchedule({
              instance_id: instanceId,
              timezone: formTimezone,
              start_time: '08:00',
              stop_time: '20:00',
              ...formDays,
              prewarm_minutes: formPrewarmMins,
              grace_period_minutes: formGraceMins,
              enabled: true,
            })
          }
          turnOnStrategies={turnOnStrategies}
          onGenerateTemplate={(id) =>
            void generateTurnOnTemplate(id, {
              tag_value: wakeEnv || 'dev',
              timezone: formTimezone,
              ttl_minutes: wakeTtlMinutes,
            })
          }
          selectedStrategyArtifact={selectedStrategyArtifact}
          onCloseArtifact={() => setSelectedStrategyArtifact(null)}
          wakeups={wakeups}
          onSleepWakeup={(id) => void sleepWakeup(id)}
        />
      )}

      {activeTab === 'schedules' && (
        <SchedulesTab
          schedules={schedules}
          loading={loading}
          onOpenCreate={() => setCreateModalOpen(true)}
          onDelete={(id) => void deleteSchedule(id)}
        />
      )}

      {activeTab === 'jobs' && (
        <JobsAuditTab
          jobs={jobs}
          loading={loading}
          onOverride={(jobId, action, hours) => void overrideJob(jobId, action, hours)}
        />
      )}

      {activeTab === 'policies' && (
        <PoliciesTab
          rdsAlerts={rdsAlerts}
          envPolicies={envPolicies}
          waves={waves}
          onCreatePolicy={() => void createNonProdPolicy(formTimezone)}
          onExecuteWave={(policy) => void executePolicyWave(policy)}
        />
      )}

      <SchedulerModals
        nodes={nodes}
        defaultInstanceId={defaultInstanceId}
        createModalOpen={createModalOpen}
        onCreateModalOpenChange={setCreateModalOpen}
        formInstanceId={formInstanceId}
        onFormInstanceIdChange={setFormInstanceId}
        formTimezone={formTimezone}
        onFormTimezoneChange={setFormTimezone}
        formPrewarmMins={formPrewarmMins}
        onFormPrewarmMinsChange={setFormPrewarmMins}
        formStartTime={formStartTime}
        onFormStartTimeChange={setFormStartTime}
        formStopTime={formStopTime}
        onFormStopTimeChange={setFormStopTime}
        formDays={formDays}
        onToggleDay={(day) => setFormDays((prev) => ({ ...prev, [day]: !prev[day] }))}
        onSaveSchedule={(e) => void handleSaveSchedule(e)}
        triggerModalOpen={triggerModalOpen}
        onTriggerModalOpenChange={setTriggerModalOpen}
        manualInstanceId={manualInstanceId}
        onManualInstanceIdChange={setManualInstanceId}
        manualAction={manualAction}
        onManualActionChange={setManualAction}
        manualDryRun={manualDryRun}
        onManualDryRunChange={setManualDryRun}
        triggering={triggering}
        onManualTrigger={(e) => void handleManualTrigger(e)}
      />
    </div>
  )
}

export default SchedulerPrewarmView

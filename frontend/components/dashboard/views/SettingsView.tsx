'use client'

import { useState, useEffect, useCallback } from 'react'
import { Bell, History, Loader2, RefreshCw, Send, Zap } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { SectionTitle } from '@/components/dashboard'
import type { ConnectionState, ConnectedAccount, CloudProfile } from '@/types/dashboard'

function connectionKey(account: any) {
  return [
    account?.provider || '',
    account?.account_name || '',
    account?.region || '',
    account?.role_arn || '',
    account?.access_key_last4 || '',
  ].join('::')
}

interface SettingsViewProps {
  connectionState?: ConnectionState
  connectedAccounts?: ConnectedAccount[]
  rememberedProfile?: CloudProfile | null
  onSwitchAccount?: (account: any) => void
  selectedAccountKey?: string
  apiUrl: (path: string) => string
}

export function SettingsView({
  connectionState,
  connectedAccounts = [],
  rememberedProfile,
  onSwitchAccount,
  selectedAccountKey,
  apiUrl,
}: SettingsViewProps) {
  const [orgName, setOrgName] = useState('')
  const [slackWebhookUrl, setSlackWebhookUrl] = useState('')
  const [teamsWebhookUrl, setTeamsWebhookUrl] = useState('')
  const [slackBotToken, setSlackBotToken] = useState('')
  const [slackChannel, setSlackChannel] = useState('all-average')
  const [whatsappTo, setWhatsappTo] = useState('')
  const [alertRules, setAlertRules] = useState({
    on_waste_found: true,
    on_batch_digest: true,
    on_anomaly: true,
    on_grace_period: true,
    on_sla_breach: true,
    on_gitops_pr: true,
    idle_evaluation_window_minutes: 120,
    idle_cpu_threshold_percent: 5.0,
    idle_network_threshold_kbps: 10.0,
    grace_period_minutes: 10,
    auto_stop_on_grace_expiry: true,
  })
  const [deliveryHistory, setDeliveryHistory] = useState<any[]>([])
  const [loadingHistory, setLoadingHistory] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testingChannel, setTestingChannel] = useState<string | null>(null)
  const [verifyingActions, setVerifyingActions] = useState(false)
  const [testFeedback, setTestFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)

  const fetchHistory = useCallback(async () => {
    setLoadingHistory(true)
    try {
      const res = await fetch(apiUrl('/api/v2/notifications/history'))
      const data = await res.json()
      if (Array.isArray(data?.history)) {
        setDeliveryHistory(data.history)
      }
    } catch {
      // Ignore background error
    } finally {
      setLoadingHistory(false)
    }
  }, [apiUrl])

  useEffect(() => {
    let cancelled = false

    const loadSettings = async () => {
      try {
        const [settingsRes, configRes, historyRes] = await Promise.allSettled([
          fetch(apiUrl('/api/settings')),
          fetch(apiUrl('/api/v2/notifications/config')),
          fetch(apiUrl('/api/v2/notifications/history')),
        ])

        if (!cancelled && settingsRes.status === 'fulfilled') {
          const data = await settingsRes.value.json()
          setOrgName(data?.organization || '')
          setSlackWebhookUrl(data?.slack_webhook_url || '')
          setTeamsWebhookUrl(data?.teams_webhook_url || '')
          setSlackBotToken(data?.slack_bot_token || '')
          setSlackChannel(data?.slack_channel || 'all-average')
          setWhatsappTo(data?.whatsapp_to || '')
        }

        if (!cancelled && configRes.status === 'fulfilled') {
          const cfg = await configRes.value.json()
          if (cfg?.alert_rules) {
            setAlertRules((prev) => ({ ...prev, ...cfg.alert_rules }))
          }
          if (cfg?.slack_webhook_url && !slackWebhookUrl) setSlackWebhookUrl(cfg.slack_webhook_url)
          if (cfg?.teams_webhook_url && !teamsWebhookUrl) setTeamsWebhookUrl(cfg.teams_webhook_url)
        }

        if (!cancelled && historyRes.status === 'fulfilled') {
          const hist = await historyRes.value.json()
          if (Array.isArray(hist?.history)) {
            setDeliveryHistory(hist.history)
          }
        }
      } catch (err) {
        console.error('Failed to load settings:', err)
      } finally {
        if (!cancelled) {
          setLoaded(true)
        }
      }
    }

    loadSettings()

    return () => {
      cancelled = true
    }
  }, [apiUrl])

  const handleSave = async () => {
    setSaving(true)
    setTestFeedback(null)
    try {
      await Promise.all([
        fetch(apiUrl('/api/settings'), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orgName,
            slackWebhookUrl,
            teamsWebhookUrl,
            slackBotToken,
            slackChannel,
            whatsappTo,
          }),
        }),
        fetch(apiUrl('/api/v2/notifications/config'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            slack_webhook_url: slackWebhookUrl,
            teams_webhook_url: teamsWebhookUrl,
            slack_bot_token: slackBotToken,
            slack_channel: slackChannel,
            whatsapp_to: whatsappTo,
            alert_rules: alertRules,
            enabled_channels: {
              slack: Boolean(slackWebhookUrl || slackBotToken),
              teams: Boolean(teamsWebhookUrl),
              whatsapp: Boolean(whatsappTo),
            },
          }),
        }),
      ])
      setTestFeedback({ type: 'success', message: 'All workspace & multi-channel notification policies saved successfully.' })
      fetchHistory()
    } catch (e: any) {
      setTestFeedback({ type: 'error', message: `Failed to save settings: ${e.message || e}` })
    } finally {
      setSaving(false)
    }
  }

  const testNotification = async (channel: 'slack' | 'teams') => {
    setTestingChannel(channel)
    setTestFeedback(null)
    try {
      const ep = channel === 'slack' ? '/api/v2/notifications/slack' : '/api/v2/notifications/teams'
      const targetUrl = channel === 'slack' ? slackWebhookUrl : teamsWebhookUrl
      const res = await fetch(apiUrl(ep), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resource_id: 'i-0a106c14603cb65a0',
          finding_title: `CloudPulse Live ${channel === 'slack' ? 'Slack' : 'Microsoft Teams'} Test Alert`,
          severity: 'HIGH',
          current_monthly_spend: 68.4,
          potential_monthly_savings: 24.5,
          recommended_action: 'Downsize overprovisioned instance to Graviton t4g.small',
          webhook_url: targetUrl || undefined,
        }),
      })
      const data = await res.json()
      if (data.dispatched) {
        setTestFeedback({
          type: 'success',
          message: `✅ Test card dispatched and posted to ${channel === 'slack' ? 'Slack #' + (slackChannel || 'all-average') : 'Microsoft Teams'}!`,
        })
      } else {
        setTestFeedback({
          type: 'error',
          message: `⚠️ Card generated, but target ${channel === 'slack' ? 'Slack channel/token' : 'Teams webhook'} was not reachable.`,
        })
      }
      fetchHistory()
    } catch (err: any) {
      setTestFeedback({
        type: 'error',
        message: `❌ Failed to dispatch test alert: ${err?.message || err}`,
      })
    } finally {
      setTestingChannel(null)
    }
  }

  const [triggeringIdle, setTriggeringIdle] = useState(false)
  const [idleTestRun, setIdleTestRun] = useState(false)

  const triggerIdleAlert = async (overrideOpts?: { window_minutes?: number; grace_period_minutes?: number; dry_run?: boolean; reset_cooldown?: boolean }) => {
    const winMins = overrideOpts?.window_minutes ?? Number(alertRules.idle_evaluation_window_minutes || 120)
    const cpuThresh = Number(alertRules.idle_cpu_threshold_percent || 5.0)
    const netThresh = Number(alertRules.idle_network_threshold_kbps || 10.0)
    const graceMins = overrideOpts?.grace_period_minutes ?? Number(alertRules.grace_period_minutes || 10)
    const dryRun = overrideOpts?.dry_run ?? idleTestRun

    if (!dryRun && typeof window !== 'undefined') {
      const ok = window.confirm(
        `LIVE AUTO-SHUTDOWN: Any running non-prod EC2 instance below ${cpuThresh}% CPU (${winMins}m window) will enter a ${graceMins}m grace period, send a Slack alert, and automatically STOP via ec2:StopInstances if not kept running. Continue?`
      )
      if (!ok) return
    }

    setTriggeringIdle(true)
    setTestFeedback(null)
    try {
      const res = await fetch(apiUrl('/api/v2/notifications/scan-idle-cpu-and-alert'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          window_minutes: winMins,
          cpu_threshold_percent: cpuThresh,
          network_threshold_kbps: netThresh,
          grace_period_minutes: graceMins,
          dry_run: dryRun,
          reset_cooldown: overrideOpts?.reset_cooldown ?? false,
          webhook_url: slackWebhookUrl || undefined,
          channel: slackChannel || undefined,
        }),
      })
      const data = await res.json()
      const modeBadge = dryRun ? 'TEST RUN (dry-run)' : 'LIVE SHUTDOWN'
      if (data?.dispatched) {
        setTestFeedback({
          type: 'success',
          message: `🚨 Alert dispatched to ${data.destination || 'Slack'} [${modeBadge}]! Detected low CPU (${data.cpu_utilization}%) & Network (${data.network_kbps} KB/s) on ${data.instance_name || data.instance_id} (${winMins}m window, ${graceMins}m grace).`,
        })
      } else if (data?.idle_nodes_detected > 0) {
        setTestFeedback({
          type: 'success',
          message: `⏳ Idle detected on ${data.idle_nodes_detected} instance(s) [${modeBadge}] (${winMins}m window, ${graceMins}m grace). Slack webhook delivery: Not sent — check Slack webhook URL/token.`,
        })
      } else {
        setTestFeedback({
          type: 'success',
          message: `✅ Fleet scan completed [${modeBadge}]: No running instances matched <${cpuThresh}% CPU & <${netThresh} KB/s over ${winMins}m.`,
        })
      }
      fetchHistory()
    } catch (err: any) {
      setTestFeedback({
        type: 'error',
        message: `❌ Failed to trigger idle alert: ${err?.message || err}`,
      })
    } finally {
      setTriggeringIdle(false)
    }
  }

  const verifySlackActions = async () => {
    setVerifyingActions(true)
    setTestFeedback(null)
    try {
      const res = await fetch(apiUrl('/api/v2/notifications/slack/verify-actions'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instance_id: 'i-09f81a2b3c4d5e6f7',
          dispatch_real_alert: Boolean(slackWebhookUrl || slackBotToken),
        }),
      })
      const data = await res.json()
      if (data?.action_pipeline_test?.actions_functional) {
        setTestFeedback({
          type: 'success',
          message: `✅ Slack Interactive Action Pipeline Verified! Interactive button callbacks ('Keep Running +2h' & 'Stop Now') successfully processed by SchedulerEngine without mockups. Target channel: #${data?.connectivity?.target_channel || slackChannel}.`,
        })
      } else {
        setTestFeedback({
          type: 'error',
          message: `⚠️ Action verification received unexpected state. Check scheduler engine logs.`,
        })
      }
      fetchHistory()
    } catch (err: any) {
      setTestFeedback({
        type: 'error',
        message: `❌ Action verification failed: ${err?.message || err}`,
      })
    } finally {
      setVerifyingActions(false)
    }
  }


  return (
    <>
      <SectionTitle
        eyebrow="Workspace settings"
        title="Settings & Multi-Channel Notifications"
        description="Manage organization access, cloud provider profiles, and Slack & Microsoft Teams alerts."
      />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card className="border-border bg-card shadow-sm">
          <CardHeader>
            <CardTitle className="text-base font-semibold">Organization Profile</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <div className="text-xs text-muted-foreground">
              {loaded ? 'Loaded from backend settings.' : 'Loading settings...'}
            </div>
            <label className="text-sm">
              Organization Name
              <Input
                value={orgName}
                onChange={(e) => setOrgName(e.target.value)}
                className="mt-2 border-border bg-background text-sm"
                placeholder="Acme Corp"
              />
            </label>
            <Button
              className="w-fit bg-sky-600 dark:bg-sky-400 text-white dark:text-slate-950 hover:bg-sky-700 dark:hover:bg-sky-300 font-semibold text-xs"
              onClick={handleSave}
              disabled={saving || !loaded}
            >
              {saving ? 'Saving...' : 'Save Organization'}
            </Button>
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-sm">
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Bell className="size-4 text-foreground" />
                Slack & Teams Escalations
              </CardTitle>
              <div className="flex items-center gap-1.5">
                <Badge
                  variant="outline"
                  className={
                    slackWebhookUrl || slackBotToken
                      ? 'border-border bg-foreground text-background'
                      : 'border-border bg-muted text-muted-foreground'
                  }
                >
                  Slack: {slackWebhookUrl || slackBotToken ? 'Connected' : 'Offline'}
                </Badge>
                <Badge
                  variant="outline"
                  className={
                    teamsWebhookUrl
                      ? 'border-border bg-foreground text-background'
                      : 'border-border bg-muted text-muted-foreground'
                  }
                >
                  Teams: {teamsWebhookUrl ? 'Connected' : 'Offline'}
                </Badge>
              </div>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <label className="text-xs text-muted-foreground">
              Slack Incoming Webhook URL
              <Input
                value={slackWebhookUrl}
                onChange={(e) => setSlackWebhookUrl(e.target.value)}
                placeholder="https://hooks.slack.com/services/T.../B.../..."
                className="mt-1 border-border bg-background text-xs font-mono"
              />
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-xs text-muted-foreground">
                Slack Bot Token (Optional)
                <Input
                  value={slackBotToken}
                  onChange={(e) => setSlackBotToken(e.target.value)}
                  placeholder="xoxb-..."
                  className="mt-1 border-border bg-background text-xs font-mono"
                />
              </label>
              <label className="text-xs text-muted-foreground">
                Slack Target Channel
                <Input
                  value={slackChannel}
                  onChange={(e) => setSlackChannel(e.target.value)}
                  placeholder="all-average"
                  className="mt-1 border-border bg-background text-xs font-mono"
                />
              </label>
            </div>

            <label className="text-xs text-muted-foreground">
              Microsoft Teams Webhook URL (Power Automate / Workflows)
              <Input
                value={teamsWebhookUrl}
                onChange={(e) => setTeamsWebhookUrl(e.target.value)}
                placeholder="https://prod-xx.westus.logic.azure.com:443/workflows/.../invoke?..."
                className="mt-1 border-border bg-background text-xs font-mono"
              />
            </label>

            <label className="text-xs text-muted-foreground">
              WhatsApp Escalation Phone (Twilio)
              <Input
                value={whatsappTo}
                onChange={(e) => setWhatsappTo(e.target.value)}
                placeholder="+91XXXXXXXXXX"
                className="mt-1 border-border bg-background text-xs font-mono"
              />
            </label>

            {/* Notification Policy Toggles */}
            <div className="pt-2 border-t border-border">
              <div className="text-xs font-medium text-foreground mb-2">Automated Alert Triggers</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <label className="flex items-center gap-2 cursor-pointer text-muted-foreground hover:text-foreground">
                  <input
                    type="checkbox"
                    checked={alertRules.on_anomaly}
                    onChange={(e) => setAlertRules({ ...alertRules, on_anomaly: e.target.checked })}
                    className="rounded border-border bg-background accent-sky-600 dark:accent-sky-400"
                  />
                  <span>Spend Anomalies & Runaway Spikes</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-muted-foreground hover:text-foreground">
                  <input
                    type="checkbox"
                    checked={alertRules.on_grace_period}
                    onChange={(e) => setAlertRules({ ...alertRules, on_grace_period: e.target.checked })}
                    className="rounded border-border bg-background accent-sky-600 dark:accent-sky-400"
                  />
                  <span>10-Min Pre-Stop Grace Period Warnings</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-muted-foreground hover:text-foreground">
                  <input
                    type="checkbox"
                    checked={alertRules.on_sla_breach}
                    onChange={(e) => setAlertRules({ ...alertRules, on_sla_breach: e.target.checked })}
                    className="rounded border-border bg-background accent-sky-600 dark:accent-sky-400"
                  />
                  <span>Post-Remediation SLA Degradation</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-muted-foreground hover:text-foreground">
                  <input
                    type="checkbox"
                    checked={alertRules.on_gitops_pr}
                    onChange={(e) => setAlertRules({ ...alertRules, on_gitops_pr: e.target.checked })}
                    className="rounded border-border bg-background accent-sky-600 dark:accent-sky-400"
                  />
                  <span>GitOps Remediation PR Delivery</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-muted-foreground hover:text-foreground">
                  <input
                    type="checkbox"
                    checked={alertRules.on_batch_digest}
                    onChange={(e) => setAlertRules({ ...alertRules, on_batch_digest: e.target.checked })}
                    className="rounded border-border bg-background accent-sky-600 dark:accent-sky-400"
                  />
                  <span>Weekly / Scheduled Batch Digests</span>
                </label>
              </div>

              {/* Advanced Workload Idle Time & Threshold Controls */}
              <div className="mt-4 pt-3 border-t border-border space-y-3">
                <div className="text-xs font-semibold text-foreground flex items-center justify-between">
                  <span>⏱️ Workload Inactivity Auto-Stop & Alert Policies</span>
                  <span className="text-[10px] text-muted-foreground font-normal">Dual-gated (CPU & Network I/O)</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
                  <div>
                    <label className="text-[11px] text-muted-foreground block mb-1">Inactivity Window</label>
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="number"
                        min="1"
                        max="720"
                        value={alertRules.idle_evaluation_window_minutes || 120}
                        onChange={(e) => setAlertRules({ ...alertRules, idle_evaluation_window_minutes: Number(e.target.value) })}
                        className="h-8 text-xs font-mono border-border bg-background"
                      />
                      <span className="text-[11px] text-muted-foreground">mins</span>
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] text-muted-foreground block mb-1">Max CPU Limit</label>
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="number"
                        min="1"
                        max="50"
                        step="0.5"
                        value={alertRules.idle_cpu_threshold_percent || 5.0}
                        onChange={(e) => setAlertRules({ ...alertRules, idle_cpu_threshold_percent: Number(e.target.value) })}
                        className="h-8 text-xs font-mono border-border bg-background"
                      />
                      <span className="text-[11px] text-muted-foreground">%</span>
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] text-muted-foreground block mb-1">Max Network I/O</label>
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="number"
                        min="1"
                        max="1000"
                        step="1"
                        value={alertRules.idle_network_threshold_kbps || 10.0}
                        onChange={(e) => setAlertRules({ ...alertRules, idle_network_threshold_kbps: Number(e.target.value) })}
                        className="h-8 text-xs font-mono border-border bg-background"
                      />
                      <span className="text-[11px] text-muted-foreground">KB/s</span>
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] text-muted-foreground block mb-1">Grace Period</label>
                    <div className="flex items-center gap-1.5">
                      <Input
                        type="number"
                        min="1"
                        max="60"
                        value={alertRules.grace_period_minutes || 10}
                        onChange={(e) => setAlertRules({ ...alertRules, grace_period_minutes: Number(e.target.value) })}
                        className="h-8 text-xs font-mono border-border bg-background"
                      />
                      <span className="text-[11px] text-muted-foreground">mins</span>
                    </div>
                  </div>
                </div>

                <div className="flex flex-col gap-1.5 pt-1">
                  <label className="flex items-center gap-2 cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                    <input
                      type="checkbox"
                      checked={alertRules.auto_stop_on_grace_expiry ?? true}
                      onChange={(e) => setAlertRules({ ...alertRules, auto_stop_on_grace_expiry: e.target.checked })}
                      className="rounded border-border bg-background accent-sky-600 dark:accent-sky-400"
                    />
                    <span>Automatically execute safe shutdown if operator does not click 'Keep Running' before grace period expires</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                    <input
                      type="checkbox"
                      checked={idleTestRun}
                      onChange={(e) => setIdleTestRun(e.target.checked)}
                      className="rounded border-border bg-background accent-amber-500"
                    />
                    <span>Test Run Mode (dry-run — simulate shutdown safely when clicking Turn Off in Slack)</span>
                  </label>
                </div>
              </div>
            </div>

            {testFeedback && (
              <div
                className="rounded-lg border border-border bg-card p-3 text-xs text-foreground shadow-xs"
              >
                {testFeedback.message}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2 pt-2">
              <Button
                size="sm"
                className="bg-primary text-primary-foreground hover:bg-primary/90 font-semibold text-xs shadow-xs"
                onClick={handleSave}
                disabled={saving || !loaded}
              >
                {saving ? 'Saving...' : 'Save Channels & Policies'}
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="border-border bg-card text-xs hover:bg-muted text-foreground"
                onClick={() => testNotification('slack')}
                disabled={testingChannel !== null}
              >
                {testingChannel === 'slack' ? <Loader2 className="mr-1 size-3 animate-spin" /> : <Send className="mr-1 size-3" />}
                Test Slack Ping
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="border-border bg-card text-xs hover:bg-muted text-foreground font-semibold"
                onClick={verifySlackActions}
                disabled={verifyingActions}
                title="Verify that Slack interactive buttons ('Keep Running' & 'Stop Now') execute state changes in the platform"
              >
                {verifyingActions ? <Loader2 className="mr-1 size-3 animate-spin" /> : <Zap className="mr-1 size-3 text-sky-500" />}
                Verify Slack Actions
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="border-border bg-card text-xs hover:bg-muted text-foreground font-medium"
                onClick={() => triggerIdleAlert()}
                disabled={triggeringIdle}
                title="Scan connected AWS EC2 instances using the configured idle window and grace period"
              >
                {triggeringIdle ? <Loader2 className="mr-1 size-3 animate-spin" /> : <Zap className="mr-1 size-3 text-amber-500" />}
                Run Inactivity Scan
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="border-red-500/40 bg-card text-xs hover:bg-red-500/10 text-foreground font-semibold"
                onClick={() => triggerIdleAlert({ window_minutes: 1, grace_period_minutes: 1, dry_run: false, reset_cooldown: true })}
                disabled={triggeringIdle}
                title="Run a 1-minute <5% CPU idle scan in LIVE mode — sends Slack alert and auto-stops the EC2 instance"
              >
                {triggeringIdle ? <Loader2 className="mr-1 size-3 animate-spin" /> : <Zap className="mr-1 size-3 text-red-500" />}
                Run 1m Auto-Shutdown (LIVE)
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="border-amber-500/40 bg-card text-xs hover:bg-muted text-foreground font-medium"
                onClick={() => triggerIdleAlert({ window_minutes: 1, grace_period_minutes: 1, dry_run: true, reset_cooldown: true })}
                disabled={triggeringIdle}
                title="Run a 1-minute <5% CPU idle test in safe dry-run mode and send Slack grace-period buttons"
              >
                {triggeringIdle ? <Loader2 className="mr-1 size-3 animate-spin" /> : <Zap className="mr-1 size-3 text-amber-500" />}
                Run 1m Test (Dry-Run)
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="border-border bg-card text-xs hover:bg-muted text-foreground"
                onClick={() => testNotification('teams')}
                disabled={testingChannel !== null}
              >
                {testingChannel === 'teams' ? <Loader2 className="mr-1 size-3 animate-spin" /> : <Send className="mr-1 size-3" />}
                Test Teams
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Notification Delivery Audit Log */}
        <Card className="border-border bg-card shadow-sm lg:col-span-2">
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="text-base font-semibold flex items-center gap-2">
              <History className="size-4 text-foreground" />
              Recent Notification Deliveries & Audit Trail
            </CardTitle>
            <Button
              variant="outline"
              size="sm"
              className="border-border bg-card text-xs hover:bg-muted"
              onClick={fetchHistory}
              disabled={loadingHistory}
            >
              <RefreshCw className={`mr-1 size-3 ${loadingHistory ? 'animate-spin' : ''}`} />
              Refresh
            </Button>
          </CardHeader>
          <CardContent>
            {deliveryHistory.length === 0 ? (
              <div className="py-6 text-center text-xs text-muted-foreground">
                No recent notification deliveries recorded. Test channels or wait for scheduled alerts.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow className="border-b border-border hover:bg-transparent">
                      <TableHead className="text-xs">Time (UTC)</TableHead>
                      <TableHead className="text-xs">Channel</TableHead>
                      <TableHead className="text-xs">Target Destination</TableHead>
                      <TableHead className="text-xs">Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {deliveryHistory.slice(0, 8).map((d: any, idx: number) => (
                      <TableRow key={d.id || idx} className="border-b border-border text-xs">
                        <TableCell className="font-mono text-muted-foreground">
                          {d.iso_time || (d.timestamp ? new Date(d.timestamp * 1000).toISOString().replace('T', ' ').slice(0, 19) : 'Just now')}
                        </TableCell>
                        <TableCell>
                          <Badge variant="outline" className="border-border bg-muted text-foreground">
                            {d.channel?.toUpperCase() || 'WEBHOOK'}
                          </Badge>
                        </TableCell>
                        <TableCell className="font-mono text-[11px] text-muted-foreground">
                          {d.target || 'all-average'}
                        </TableCell>
                        <TableCell>
                          <Badge className="bg-foreground text-background font-mono text-[10px]">
                            {d.status}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card className="border-border bg-card shadow-sm lg:col-span-2">
          <CardHeader>
            <CardTitle className="text-base font-semibold">Connected Cloud Profiles</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            {connectionState?.connected ? (
              <div className="rounded-lg border border-border bg-muted/40 p-4 text-foreground">
                <div className="text-sm font-medium text-foreground">{connectionState.account_name || 'Connected account'}</div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {connectionState.provider || 'AWS'} · {connectionState.region || 'us-east-1'}
                </div>
                {connectionState.role_arn && (
                  <div className="mt-2 font-mono text-[11px] text-muted-foreground">{connectionState.role_arn}</div>
                )}
                <div className="mt-3 text-xs text-muted-foreground">
                  Active profile is restored from backend storage after refresh.
                </div>
              </div>
            ) : (
              <div className="rounded-lg border border-border bg-muted/20 p-4 text-sm text-muted-foreground">
                No AWS account is connected yet.
              </div>
            )}

            <div className="text-xs font-medium uppercase tracking-[0.16em] text-muted-foreground">
              Saved connections
            </div>
            <div className="flex flex-col gap-3">
              {(Array.isArray(connectedAccounts) && connectedAccounts.length > 0) ? (
                connectedAccounts.map((account: any, idx: number) => (
                  <div
                    key={`${account.account_name || account.provider || 'account'}-${idx}`}
                    className={`rounded-lg border p-4 ${account.active ? 'border-sky-500/30 bg-sky-50 dark:bg-sky-400/10' : 'border-border bg-card shadow-xs'}`}
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <div className="text-sm font-medium">{account.account_name || 'Connected account'}</div>
                        <div className="mt-1 text-xs text-muted-foreground">
                          {account.provider || 'AWS'} · {account.region || 'us-east-1'}
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {account.active && <Badge className="bg-sky-600 dark:bg-sky-400 text-white dark:text-slate-950 font-semibold">Active</Badge>}
                        {!account.active && (
                          <Button
                            variant="outline"
                            size="sm"
                            className="border-border bg-card text-xs hover:bg-muted"
                            onClick={() => onSwitchAccount?.(account)}
                            disabled={connectionKey(account) === selectedAccountKey}
                          >
                            Switch
                          </Button>
                        )}
                      </div>
                    </div>
                    <div className="mt-3 text-xs text-muted-foreground">
                      {account.auth_method || 'keys'}{account.session_token_present ? ' · session token saved' : ''}
                    </div>
                    {account.role_arn && (
                      <div className="mt-2 font-mono text-[11px] text-muted-foreground">{account.role_arn}</div>
                    )}
                  </div>
                ))
              ) : (
                <div className="rounded-lg border border-border bg-muted/20 p-4 text-sm text-muted-foreground">
                  Saved connections will appear here after you connect an AWS account.
                </div>
              )}
            </div>
            <div className="rounded-lg border border-border bg-muted/20 p-4">
              <div className="text-xs uppercase tracking-[0.16em] text-muted-foreground">Remembered login profile</div>
              {rememberedProfile ? (
                <div className="mt-3">
                  <div className="text-sm font-medium">{rememberedProfile.account_name || 'Connected account'}</div>
                  <div className="mt-1 text-xs text-muted-foreground">
                    {rememberedProfile.provider || 'AWS'} · {rememberedProfile.region || 'us-east-1'} · {rememberedProfile.auth_method || 'learner_lab'}
                  </div>
                  {rememberedProfile.role_arn && (
                    <div className="mt-2 font-mono text-[11px] text-muted-foreground">{rememberedProfile.role_arn}</div>
                  )}
                  <div className="mt-2 text-xs text-muted-foreground">
                    This profile is saved for prefill only. Secrets stay in the backend connection store.
                  </div>
                </div>
              ) : (
                <div className="mt-3 text-sm text-muted-foreground">No remembered profile yet.</div>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </>
  )
}
export default SettingsView

'use client'

import React, { useState } from 'react'
import { motion } from 'framer-motion'
import { Bot, Clock, Zap, Radio, ShieldCheck, Webhook, Sparkles } from 'lucide-react'
import { useDashboardStore } from '@/stores/useDashboardStore'
import { useOptimisticToast } from '@/components/ui/optimistic-toast'
import { apiUrl } from '@/lib/formatters'
import SchedulerPrewarmView from '@/components/dashboard/views/SchedulerPrewarmView'
import CopilotView from '@/components/dashboard/views/CopilotView'
import SettingsView from '@/components/dashboard/views/SettingsView'

interface AutomationAgentsViewProps {
  onSwitchAccount: (account: any) => Promise<void>
}

const STRATEGIES = [
  {
    id: 'eventbridge_lambda',
    title: 'EventBridge Scheduler + Lambda',
    desc: 'Tag-driven cron wake/stop with zero idle cost, decoupled from the dashboard.',
    badge: 'Recommended',
    accent: 'text-emerald-400 border-emerald-500/30 bg-emerald-500/10',
    icon: Clock,
  },
  {
    id: 'ssm_state_manager',
    title: 'SSM State Manager',
    desc: 'CloudTrail-audited, ordered multi-tier startup (Database → App → Edge).',
    badge: 'Enterprise',
    accent: 'text-indigo-400 border-indigo-500/30 bg-indigo-500/10',
    icon: ShieldCheck,
  },
  {
    id: 'on_demand_wakeup',
    title: 'On-Demand Wake-Up + TTL',
    desc: 'Sleep until triggered via Slack/API, auto-stop cleanly when TTL expires.',
    badge: 'Max Savings',
    accent: 'text-amber-400 border-amber-500/30 bg-amber-500/10',
    icon: Zap,
  },
  {
    id: 'sqs_keda',
    title: 'Queue / Traffic Scale-from-Zero',
    desc: 'Autonomous ASG/KEDA spin-up only when real workload arrives.',
    badge: 'Serverless',
    accent: 'text-rose-400 border-rose-500/30 bg-rose-500/10',
    icon: Radio,
  },
]

export default function AutomationAgentsView({ onSwitchAccount }: AutomationAgentsViewProps) {
  const view = useDashboardStore((s) => s.view)
  const currency = useDashboardStore((s) => s.currency)
  const nodes = useDashboardStore((s) => s.nodes)
  const connectionState = useDashboardStore((s) => s.connectionState)
  const connectedAccounts = useDashboardStore((s) => s.connectedAccounts)
  const rememberedProfile = useDashboardStore((s) => s.rememberedProfile)
  const selectedAccountKey = useDashboardStore((s) => s.selectedAccountKey)
  const realtimeConnected = useDashboardStore((s) => s.realtimeConnected)
  const { toast } = useOptimisticToast()

  const initialTab =
    view === 'copilot' ? 'copilot' : view === 'settings' ? 'channels' : 'hub'
  const [subTab, setSubTab] = useState<'hub' | 'scheduler' | 'copilot' | 'channels'>(initialTab)
  const [copyingWebhook, setCopyingWebhook] = useState(false)

  const copyWebhookUrl = async () => {
    setCopyingWebhook(true)
    const url = 'https://cloud-cost-optimization.onrender.com/api/v2/webhooks/aws-events'
    try {
      await navigator.clipboard.writeText(url)
      toast({
        title: 'Webhook URL Copied',
        description: 'Paste into AWS EventBridge API Destination to push real-time EC2 events.',
        type: 'success',
      })
    } catch {
      toast({ title: 'Webhook URL', description: url, type: 'info' })
    } finally {
      setCopyingWebhook(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
            Automation &amp; Agents
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Auto-shutdown, priority auto turn-on engines, EventBridge webhooks, and AI FinOps Copilot.
          </p>
        </div>

        <div className="inline-flex flex-wrap items-center gap-1 self-start rounded-full border border-border bg-secondary/50 p-1">
          {[
            { id: 'hub' as const, label: 'Overview' },
            { id: 'scheduler' as const, label: 'Schedules' },
            { id: 'copilot' as const, label: 'AI Copilot' },
            { id: 'channels' as const, label: 'Slack & Rules' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`relative px-3 py-1.5 rounded-full text-xs font-medium transition-colors ${
                subTab === tab.id ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {subTab === tab.id && (
                <motion.span
                  layoutId="automation-subtab-pill"
                  transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                  className="absolute inset-0 rounded-full bg-background dark:bg-white/10 border border-border"
                />
              )}
              <span className="relative z-10">{tab.label}</span>
            </button>
          ))}
        </div>
      </div>

      {subTab === 'hub' && (
        <div className="space-y-5">
          {/* Live TCP & EventBridge Status Banner */}
          <div className="bento-card p-5 sm:p-6 relative overflow-hidden">
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 ambient-glow-indigo" />
            <div className="relative z-10 flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-foreground">
                  <Webhook className="size-4 text-indigo-400" />
                  <span>Real-Time EventBridge → TCP WebSocket Sync</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-mono border ${
                      realtimeConnected
                        ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-400'
                        : 'border-white/10 bg-white/5 text-muted-foreground'
                    }`}
                  >
                    {realtimeConnected ? 'Connected · /ws/instances' : 'Standby'}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground font-mono break-all">
                  POST https://cloud-cost-optimization.onrender.com/api/v2/webhooks/aws-events
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={copyWebhookUrl}
                  disabled={copyingWebhook}
                  className="rounded-full border border-indigo-500/35 bg-indigo-500/15 px-3.5 py-2 text-xs font-medium text-indigo-300 hover:bg-indigo-500/25 transition-colors"
                >
                  Copy Webhook URL
                </button>
                <button
                  type="button"
                  onClick={() => setSubTab('channels')}
                  className="rounded-full bg-emerald-500 text-zinc-950 px-3.5 py-2 text-xs font-semibold hover:bg-emerald-400 transition-colors"
                >
                  Configure Slack &amp; 1m Auto-Stop
                </button>
              </div>
            </div>
          </div>

          {/* 4 Priority Auto Turn-On Strategy Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {STRATEGIES.map((st, idx) => {
              const Icon = st.icon
              return (
                <motion.div
                  key={st.id}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.35, delay: idx * 0.05 }}
                  whileHover={{ y: -2 }}
                  className="bento-card bento-card-hover p-5 flex flex-col justify-between gap-4"
                >
                  <div>
                    <div className="flex items-center justify-between gap-2">
                      <span className={`flex size-9 items-center justify-center rounded-2xl border ${st.accent}`}>
                        <Icon className="size-4" />
                      </span>
                      <span className="rounded-full border border-border bg-secondary/60 px-2.5 py-0.5 text-[10px] font-mono text-muted-foreground">
                        {st.badge}
                      </span>
                    </div>
                    <h3 className="mt-4 text-base font-semibold tracking-tight text-foreground">
                      {st.title}
                    </h3>
                    <p className="mt-1 text-xs text-muted-foreground leading-relaxed">
                      {st.desc}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSubTab('scheduler')}
                    className="self-start text-xs font-medium text-emerald-400 hover:text-emerald-300 transition-colors"
                  >
                    Open in Scheduler →
                  </button>
                </motion.div>
              )
            })}
          </div>

          {/* AI Copilot Quick Card */}
          <button
            type="button"
            onClick={() => setSubTab('copilot')}
            className="bento-card bento-card-hover p-5 w-full text-left flex items-center justify-between gap-4"
          >
            <div className="flex items-center gap-3.5">
              <div className="flex size-10 items-center justify-center rounded-2xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-400">
                <Sparkles className="size-5" />
              </div>
              <div>
                <div className="text-sm font-semibold text-foreground flex items-center gap-2">
                  <span>CloudPulse AI FinOps Copilot</span>
                  <Bot className="size-3.5 text-indigo-400" />
                </div>
                <p className="text-xs text-muted-foreground">
                  Ask about idle waste, rightsizing targets, GPU gating, or generate Terraform PRs.
                </p>
              </div>
            </div>
            <span className="rounded-full border border-border bg-secondary px-3 py-1.5 text-xs font-medium text-foreground shrink-0">
              Launch →
            </span>
          </button>
        </div>
      )}

      {subTab === 'scheduler' && (
        <div className="bento-card p-4 sm:p-6">
          <SchedulerPrewarmView currency={currency} apiUrl={apiUrl} nodes={nodes} />
        </div>
      )}

      {subTab === 'copilot' && (
        <div className="bento-card p-4 sm:p-6">
          <CopilotView apiUrl={apiUrl} />
        </div>
      )}

      {subTab === 'channels' && (
        <div className="bento-card p-4 sm:p-6">
          <SettingsView
            connectionState={connectionState}
            connectedAccounts={connectedAccounts}
            rememberedProfile={rememberedProfile}
            onSwitchAccount={onSwitchAccount}
            selectedAccountKey={selectedAccountKey}
            apiUrl={apiUrl}
          />
        </div>
      )}
    </div>
  )
}

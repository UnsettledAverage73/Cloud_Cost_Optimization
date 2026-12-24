'use client'

import React, { memo, useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import {
  Search,
  RefreshCw,
  Moon,
  Sun,
  Terminal,
  Plus,
  Zap,
  PanelLeft,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useDashboardStore } from '@/stores/useDashboardStore'
import { useOptimisticToast } from '@/components/ui/optimistic-toast'
import { apiUrl } from '@/lib/formatters'

interface DashboardHeaderProps {
  onOpenCommandPalette: () => void
  onOpenCliInstall: () => void
  onOpenConnect: () => void
  onSwitchAccount: (account: any) => Promise<void>
}

const TEAM_FILTERS: Array<{ id: 'all' | 'dev' | 'staging' | 'prod'; label: string }> = [
  { id: 'all', label: 'All Teams' },
  { id: 'dev', label: 'Dev' },
  { id: 'staging', label: 'Staging' },
  { id: 'prod', label: 'Prod' },
]

export const DashboardHeader = memo(function DashboardHeader({
  onOpenCommandPalette,
  onOpenCliInstall,
  onOpenConnect,
}: DashboardHeaderProps) {
  const collapsed = useDashboardStore((s) => s.collapsed)
  const setCollapsed = useDashboardStore((s) => s.setCollapsed)
  const teamFilter = useDashboardStore((s) => s.teamFilter)
  const setTeamFilter = useDashboardStore((s) => s.setTeamFilter)
  const currency = useDashboardStore((s) => s.currency)
  const setCurrency = useDashboardStore((s) => s.setCurrency)
  const light = useDashboardStore((s) => s.light)
  const setLight = useDashboardStore((s) => s.setLight)
  const syncing = useDashboardStore((s) => s.syncing)
  const storeFetchData = useDashboardStore((s) => s.fetchData)
  const connectionState = useDashboardStore((s) => s.connectionState)
  const realtimeConnected = useDashboardStore((s) => s.realtimeConnected)
  const { toast } = useOptimisticToast()

  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    setMounted(true)
  }, [])

  const isConnected = mounted && Boolean(connectionState?.connected)
  const effectiveLight = mounted ? light : false
  const wsLive = mounted && realtimeConnected

  return (
    <header className="sticky top-0 z-30 h-16 glass-bar border-b px-3 sm:px-5 md:px-6 lg:px-8 flex items-center justify-between gap-2 sm:gap-4">
      {/* Left: Brand mark (mobile) + collapse (desktop) + Team Quick-Filter Pills */}
      <div className="flex items-center gap-2.5 min-w-0">
        <button
          type="button"
          onClick={() => setCollapsed(!collapsed)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
          className="hidden lg:flex size-8 items-center justify-center rounded-xl border border-border bg-secondary/40 text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
        >
          <PanelLeft className="size-4" />
        </button>

        {/* Brand mark visible on mobile/tablet where sidebar is hidden */}
        <div className="flex lg:hidden items-center gap-2 shrink-0">
          <div className="flex size-8 items-center justify-center rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400">
            <Zap className="size-4" />
          </div>
          <span className="text-sm font-semibold tracking-tight text-foreground">CloudPulse</span>
        </div>

        {/* Global Quick-Filter Pills with Framer Motion spring highlight */}
        <div className="hidden md:flex items-center gap-1 rounded-full border border-border bg-secondary/50 p-1">
          {TEAM_FILTERS.map((item) => {
            const active = teamFilter === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTeamFilter(item.id)}
                className={`relative px-3 py-1 rounded-full text-xs font-medium transition-colors ${
                  active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="team-pill"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 rounded-full bg-background dark:bg-white/10 border border-border dark:border-white/10 shadow-xs"
                  />
                )}
                <span className="relative z-10">{item.label}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Right: Live TCP Badge + Currency + Cmd+K + Theme + Connect */}
      <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
        {/* Live WebSocket TCP Status Pill */}
        <div
          className={`hidden sm:inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-mono font-medium transition-colors ${
            wsLive
              ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-500 dark:text-emerald-400'
              : isConnected
                ? 'border-amber-500/30 bg-amber-500/10 text-amber-600 dark:text-amber-400'
                : 'border-border bg-secondary/50 text-muted-foreground'
          }`}
          title={
            wsLive
              ? 'Persistent TCP WebSocket connected to /ws/instances'
              : isConnected
                ? 'Reconnecting WebSocket — preview & polling fallback active'
                : 'Preview Mode — connect AWS for live TCP events'
          }
        >
          <span className="relative flex size-2">
            {wsLive && (
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
            )}
            <span
              className={`relative inline-flex size-2 rounded-full ${
                wsLive ? 'bg-emerald-500' : isConnected ? 'bg-amber-500' : 'bg-zinc-500'
              }`}
            />
          </span>
          <span>{wsLive ? 'Live · TCP' : isConnected ? 'Syncing' : 'Preview'}</span>
        </div>

        {/* Currency Toggle (₹ / $) */}
        <div className="inline-flex items-center rounded-full border border-border bg-secondary/50 p-0.5 text-xs font-mono">
          {(['INR', 'USD'] as const).map((curr) => (
            <button
              key={curr}
              type="button"
              onClick={() => setCurrency(curr)}
              className={`relative px-2 py-1 rounded-full font-medium transition-colors ${
                currency === curr ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
              }`}
              aria-label={`Switch currency to ${curr}`}
            >
              {currency === curr && (
                <motion.span
                  layoutId="currency-pill"
                  transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                  className="absolute inset-0 rounded-full bg-background dark:bg-white/10 border border-border"
                />
              )}
              <span className="relative z-10">{curr === 'INR' ? '₹' : '$'}</span>
            </button>
          ))}
        </div>

        {/* Cmd+K Quick Action Trigger */}
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="hidden sm:inline-flex items-center gap-2 rounded-full border border-border bg-secondary/40 hover:bg-secondary px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground transition-colors"
          aria-label="Open command palette"
        >
          <Search className="size-3.5" />
          <span className="hidden xl:inline">Quick actions</span>
          <kbd className="rounded-md border border-border bg-background/80 px-1.5 py-0.5 font-mono text-[10px]">
            ⌘K
          </kbd>
        </button>

        {/* Manual Refresh */}
        {isConnected && (
          <Button
            variant="ghost"
            size="icon"
            onClick={() => {
              storeFetchData(apiUrl, true)
              toast({
                title: 'Syncing AWS Fleet',
                description: 'Refreshing live EC2 states and CloudWatch telemetry.',
                type: 'info',
              })
            }}
            aria-label="Refresh AWS telemetry"
            className="size-8 rounded-full text-muted-foreground hover:text-foreground"
          >
            <RefreshCw className={`size-3.5 ${syncing ? 'animate-spin text-emerald-400' : ''}`} />
          </Button>
        )}

        {/* CLI Modal */}
        <Button
          variant="ghost"
          size="icon"
          onClick={onOpenCliInstall}
          className="hidden md:flex size-8 rounded-full text-muted-foreground hover:text-foreground"
          aria-label="Open CLI instructions"
          title="CLI & Agent Installer"
        >
          <Terminal className="size-3.5" />
        </Button>

        {/* Theme Toggle */}
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setLight(!light)}
          aria-label={effectiveLight ? 'Switch to dark mode' : 'Switch to light mode'}
          className="size-8 rounded-full text-muted-foreground hover:text-foreground"
        >
          {effectiveLight ? <Moon className="size-3.5" /> : <Sun className="size-3.5" />}
        </Button>

        {/* Connect Account CTA */}
        <Button
          size="sm"
          onClick={onOpenConnect}
          className="h-8 rounded-full bg-emerald-500 text-zinc-950 hover:bg-emerald-400 font-semibold px-3 text-xs shadow-lg shadow-emerald-500/20 transition-all"
        >
          <Plus className="size-3.5 mr-1" />
          <span className="hidden sm:inline">{isConnected ? 'Accounts' : 'Connect AWS'}</span>
          <span className="sm:hidden">AWS</span>
        </Button>
      </div>
    </header>
  )
})

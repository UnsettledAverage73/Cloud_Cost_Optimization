'use client'

import React, { memo, useEffect, useState } from 'react'
import {
  Menu,
  PanelLeft,
  Search,
  RefreshCw,
  Moon,
  Sun,
  Terminal,
  Plus,
  Zap,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { NAVIGATION_ITEMS, connectionKey } from '@/lib/constants'
import { useDashboardStore } from '@/stores/useDashboardStore'
import { useOptimisticToast } from '@/components/ui/optimistic-toast'
import { apiUrl } from '@/lib/formatters'
import type { Currency, CloudProvider } from '@/types/dashboard'

interface DashboardHeaderProps {
  onOpenCommandPalette: () => void
  onOpenCliInstall: () => void
  onOpenConnect: () => void
  onSwitchAccount: (account: any) => Promise<void>
}

export const DashboardHeader = memo(function DashboardHeader({
  onOpenCommandPalette,
  onOpenCliInstall,
  onOpenConnect,
  onSwitchAccount,
}: DashboardHeaderProps) {
  const view = useDashboardStore((s) => s.view)
  const collapsed = useDashboardStore((s) => s.collapsed)
  const setCollapsed = useDashboardStore((s) => s.setCollapsed)
  const setMobileNavOpen = useDashboardStore((s) => s.setMobileNavOpen)
  const provider = useDashboardStore((s) => s.provider)
  const setProvider = useDashboardStore((s) => s.setProvider)
  const currency = useDashboardStore((s) => s.currency)
  const setCurrency = useDashboardStore((s) => s.setCurrency)
  const light = useDashboardStore((s) => s.light)
  const setLight = useDashboardStore((s) => s.setLight)
  const autoRefresh = useDashboardStore((s) => s.autoRefresh)
  const toggleAutoRefresh = useDashboardStore((s) => s.toggleAutoRefresh)
  const realtimeConnected = useDashboardStore((s) => s.realtimeConnected)
  const syncing = useDashboardStore((s) => s.syncing)
  const storeFetchData = useDashboardStore((s) => s.fetchData)
  const connectionState = useDashboardStore((s) => s.connectionState)
  const connectedAccounts = useDashboardStore((s) => s.connectedAccounts)
  const selectedAccountKey = useDashboardStore((s) => s.selectedAccountKey)
  const disconnectAccount = useDashboardStore((s) => s.disconnectAccount)

  const { toast } = useOptimisticToast()

  const currentNavItem = NAVIGATION_ITEMS.find((i) => i.id === view)
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    setMounted(true)
  }, [])
  const isConnected = mounted && Boolean(connectionState?.connected)
  const effectiveAutoRefresh = mounted && autoRefresh
  const effectiveLight = mounted ? light : true

  return (
    <header className="sticky top-0 z-20 flex h-16 w-full min-w-0 items-center justify-between gap-2 border-b border-border bg-card/95 px-3 sm:px-4 md:px-6 backdrop-blur-md transition-colors">
      {/* Left: Mobile Nav Button + Desktop Collapse + View Title */}
      <div className="flex shrink-0 items-center gap-2">
        <Button
          variant="ghost"
          size="icon"
          className="lg:hidden size-9 shrink-0"
          onClick={() => setMobileNavOpen(true)}
          aria-label="Open mobile navigation"
        >
          <Menu className="size-5" />
        </Button>

        <Button
          variant="ghost"
          size="icon"
          className="hidden lg:flex size-9 shrink-0 text-muted-foreground hover:text-foreground"
          onClick={() => setCollapsed(!collapsed)}
          aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
        >
          <PanelLeft className="size-4" />
        </Button>

        <div className="flex items-center gap-2 min-w-0">
          <span className="whitespace-nowrap text-sm sm:text-base font-bold text-foreground tracking-tight">
            {currentNavItem?.label || 'Dashboard'}
          </span>
        </div>
      </div>

      {/* Middle: Command Palette Quick Search Button */}
      <div className="hidden md:flex min-w-0 flex-1 max-w-[240px] lg:max-w-[260px] mx-1">
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-lg border border-border bg-muted/40 hover:bg-muted/70 px-3 text-xs text-muted-foreground transition hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <div className="flex min-w-0 items-center gap-2">
            <Search className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate">Search instances, actions...</span>
          </div>
          <kbd className="pointer-events-none hidden xl:inline-flex h-5 shrink-0 select-none items-center gap-0.5 rounded border border-border bg-background px-1.5 font-mono text-[10px] font-medium text-muted-foreground">
            <span className="text-xs">⌘</span>K
          </kbd>
        </button>
      </div>

      {/* Right Controls */}
      <div className="flex min-w-0 shrink-0 items-center gap-1.5">
        {/* Compact search button on small/tablet viewports */}
        <Button
          variant="ghost"
          size="icon"
          className="md:hidden size-9 shrink-0"
          onClick={onOpenCommandPalette}
          aria-label="Open search and command palette"
        >
          <Search className="size-4" />
        </Button>

        {/* Connected Account Switcher */}
        {isConnected && (
            <Select
              value={selectedAccountKey || connectionKey(connectionState)}
              onValueChange={(val) => {
                if (val === '__disconnect__') {
                  disconnectAccount()
                  toast({
                    title: 'Account Disconnected',
                    description: 'CloudPulse credentials and active session cleared from this workspace.',
                    type: 'info',
                  })
                  return
                }
                const matched = connectedAccounts.find((a: any) => connectionKey(a) === val)
                if (matched) {
                  onSwitchAccount(matched)
                }
              }}
            >
              <SelectTrigger
                aria-label="Switch connected cloud account"
                className="h-9 max-w-[140px] xl:max-w-[185px] shrink-0 border-border bg-card text-xs font-medium whitespace-nowrap"
              >
                <span className="truncate flex items-center gap-1.5">
                  <span className="size-2 rounded-full bg-emerald-500 shrink-0" aria-hidden="true" />
                  {(() => {
                    const matched = connectedAccounts.find(
                      (a: any) => connectionKey(a) === (selectedAccountKey || connectionKey(connectionState))
                    )
                    if (matched?.account_name) return `${matched.account_name} (${matched.region || 'us-east-1'})`
                    if (connectionState?.account_name)
                      return `${connectionState.account_name} (${connectionState.region || 'us-east-1'})`
                    return 'Connected AWS'
                  })()}
                </span>
              </SelectTrigger>
              <SelectContent>
                {(Array.isArray(connectedAccounts) && connectedAccounts.length > 0
                  ? connectedAccounts
                  : [connectionState]
                ).map((account: any) => (
                  <SelectItem key={connectionKey(account)} value={connectionKey(account)}>
                    {account?.account_name || 'Connected account'} · {account?.region || 'us-east-1'}
                    {account?.active ? ' · Active' : ''}
                  </SelectItem>
                ))}
                <SelectItem value="__disconnect__" className="text-red-700 dark:text-red-400 focus:text-red-800 dark:focus:text-red-300">
                  Disconnect Account
                </SelectItem>
              </SelectContent>
            </Select>
        )}

        {/* Provider Filter */}
          <Select
            value={provider}
            onValueChange={(val) => {
              const next = (val as CloudProvider) || 'all'
              setProvider(next)
              toast({
                title: `Provider: ${next === 'all' ? 'ALL' : next.toUpperCase()}`,
                description:
                  next === 'all'
                    ? 'Displaying resources across all active cloud accounts.'
                    : `Filtered views to ${next.toUpperCase()} infrastructure.`,
                type: 'info',
              })
            }}
          >
            <SelectTrigger
              aria-label="Filter by cloud provider"
              className="hidden h-9 w-[108px] shrink-0 whitespace-nowrap border-border bg-card text-xs font-medium sm:flex"
            >
              <span className="truncate">
                {provider === 'all' ? 'All Clouds' : provider.toUpperCase()}
              </span>
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All Clouds</SelectItem>
              <SelectItem value="aws">AWS</SelectItem>
              <SelectItem value="gcp">GCP</SelectItem>
              <SelectItem value="azure">Azure</SelectItem>
            </SelectContent>
          </Select>

        {/* Currency Switcher */}
          <Select
            value={currency}
            onValueChange={(val) => {
              const next = (val as Currency) || 'USD'
              setCurrency(next)
              toast({
                title: `Currency: ${next}`,
                description:
                  next === 'INR'
                    ? 'Recalculated all fleet costs and savings to INR (₹ Lakhs / Crores).'
                    : 'Recalculated all fleet costs and savings to USD ($).',
                type: 'info',
              })
            }}
          >
            <SelectTrigger
              aria-label="Display currency"
              className="hidden h-9 w-[76px] shrink-0 whitespace-nowrap border-border bg-card text-xs font-medium sm:flex"
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="USD">USD ($)</SelectItem>
              <SelectItem value="INR">INR (₹ Lakhs)</SelectItem>
            </SelectContent>
          </Select>

        {/* Mobile Currency Toggle Button */}
        <Button
          variant="outline"
          size="sm"
          className="h-8 px-2 text-xs font-semibold sm:hidden border-border bg-card"
          onClick={() => {
            const next = currency === 'USD' ? 'INR' : 'USD'
            setCurrency(next)
            toast({
              title: `Currency: ${next}`,
              description: `Active display currency changed to ${next}.`,
              type: 'info',
            })
          }}
          aria-label="Toggle currency between USD and INR"
        >
          {currency === 'USD' ? '$' : '₹'}
        </Button>

        {/* Live TCP WebSocket Status Badge */}
        {isConnected && (
          <div
            role="status"
            aria-live="polite"
            className={`hidden xl:inline-flex h-9 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 text-[11px] font-mono font-medium ${
              realtimeConnected
                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
                : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300'
            }`}
            title={
              realtimeConnected
                ? 'Persistent TCP WebSocket connected — receiving instant EC2 state-change webhooks'
                : 'TCP WebSocket reconnecting — polling fallback active'
            }
          >
            <span
              className={`size-1.5 shrink-0 rounded-full ${realtimeConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`}
              aria-hidden="true"
            />
            <span>{realtimeConnected ? 'TCP Live' : 'Polling'}</span>
          </div>
        )}

        {/* Auto-Refresh Toggle */}
        <Button
          variant={effectiveAutoRefresh ? 'secondary' : 'ghost'}
          size="sm"
          aria-pressed={effectiveAutoRefresh}
          onClick={() => {
            toggleAutoRefresh()
            toast({
              title: !autoRefresh ? 'Autonomous Live Sync Active' : 'Auto-Sync Paused',
              description: !autoRefresh
                ? 'Sub-minute autonomous telemetry streaming engaged.'
                : 'Switched to manual sync mode.',
              type: !autoRefresh ? 'success' : 'info',
            })
          }}
          aria-label={effectiveAutoRefresh ? 'Auto-refresh is active. Click to pause.' : 'Auto-refresh is paused. Click to enable.'}
          className={`h-9 shrink-0 whitespace-nowrap px-2.5 text-xs font-medium border transition-all ${
            effectiveAutoRefresh
              ? 'bg-primary text-primary-foreground border-primary'
              : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground'
          }`}
        >
          <span
            className={`mr-1.5 size-1.5 shrink-0 rounded-full ${effectiveAutoRefresh ? 'bg-background' : 'bg-muted-foreground'}`}
            aria-hidden="true"
          />
          <span className="hidden 2xl:inline">{effectiveAutoRefresh ? 'Auto-sync ON' : 'Auto-sync OFF'}</span>
          <span className="2xl:hidden">{effectiveAutoRefresh ? 'Auto ON' : 'Manual'}</span>
        </Button>

        {/* Manual Refresh */}
        <Button
          variant="ghost"
          size="icon"
          onClick={() => {
            storeFetchData(apiUrl, true)
            toast({
              title: 'Syncing Multi-Cloud Telemetry',
              description: 'Querying AWS CloudWatch, hypervisors, and telemetry ring buffers...',
              type: 'info',
            })
          }}
          aria-label="Refresh telemetry data"
          className="size-9 shrink-0"
        >
          <RefreshCw className={`size-4 ${syncing ? 'animate-spin text-foreground' : ''}`} />
        </Button>

        {/* Theme Toggle */}
        <Button
          variant="ghost"
          size="icon"
          onClick={() => {
            setLight(!light)
            toast({
              title: light ? 'Dark Theme Active' : 'Light Theme Active',
              description: 'Workspace palette updated.',
              type: 'info',
            })
          }}
          aria-label={effectiveLight ? 'Switch to dark theme' : 'Switch to light theme'}
          className="size-9 shrink-0"
        >
          {effectiveLight ? <Moon className="size-4" /> : <Sun className="size-4" />}
        </Button>

        {/* CLI Modal Trigger */}
        <Button
          variant="outline"
          size="sm"
          onClick={onOpenCliInstall}
          className="h-9 shrink-0 whitespace-nowrap border-border bg-card hover:bg-muted text-foreground px-2.5 text-xs font-medium"
          aria-label="Open CLI Installation instructions"
        >
          <Terminal className="size-4 shrink-0 text-foreground" />
          <span className="hidden 2xl:inline ml-1.5">CLI Tool</span>
          <span className="hidden sm:inline 2xl:hidden ml-1.5">CLI</span>
        </Button>

        {/* Connect Account Primary CTA */}
          <Button
            size="sm"
            onClick={onOpenConnect}
            className="h-9 shrink-0 whitespace-nowrap bg-primary text-primary-foreground hover:bg-primary/90 px-3 text-xs font-medium transition-all"
            aria-label="Connect a cloud account"
          >
            <Plus className="size-4 shrink-0" />
            <span className="hidden 2xl:inline ml-1.5">Connect Account</span>
            <span className="hidden sm:inline 2xl:hidden ml-1">Connect</span>
          </Button>
      </div>
    </header>
  )
})

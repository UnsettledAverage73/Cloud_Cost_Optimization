'use client'

import React, { memo } from 'react'
import { motion } from 'framer-motion'
import { LayoutGrid, TrendingDown, Bot, Shield, Settings, Zap } from 'lucide-react'
import { useDashboardStore } from '@/stores/useDashboardStore'
import type { ViewType } from '@/types/dashboard'

const PRIMARY_NAV: Array<{ id: ViewType; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'optimization', label: 'Cost & Analysis', icon: TrendingDown },
  { id: 'scheduler', label: 'Automation & Agents', icon: Bot },
]

const SECONDARY_NAV: Array<{ id: ViewType; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'security', label: 'Security', icon: Shield },
  { id: 'settings', label: 'Settings', icon: Settings },
]

export const DashboardSidebar = memo(function DashboardSidebar() {
  const view = useDashboardStore((s) => s.view)
  const setView = useDashboardStore((s) => s.setView)
  const collapsed = useDashboardStore((s) => s.collapsed)

  const resolveActive = (id: ViewType) => {
    if (id === 'overview') return view === 'overview' || view === 'inventory' || view === 'telemetry'
    if (id === 'optimization') return view === 'optimization'
    if (id === 'scheduler') return view === 'scheduler' || view === 'copilot' || view === 'gitops-sla' || view === 'cicd' || view === 'fleet'
    return view === id
  }

  return (
    <aside
      aria-label="Primary Navigation"
      className={`fixed inset-y-0 left-0 z-40 hidden lg:flex flex-col glass-bar border-r transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
        collapsed ? 'w-[76px]' : 'w-[240px]'
      }`}
    >
      {/* Brand Header */}
      <div className={`flex h-16 items-center border-b border-border ${collapsed ? 'justify-center px-2' : 'px-5 gap-3'}`}>
        <div className="flex size-9 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-400/20 to-indigo-500/20 border border-emerald-500/30 text-emerald-400 shadow-inner">
          <Zap className="size-4" />
        </div>
        {!collapsed && (
          <div className="min-w-0">
            <div className="text-[15px] font-semibold tracking-tight text-foreground leading-none">
              CloudPulse
            </div>
            <div className="mt-1 text-[10px] font-mono text-muted-foreground tracking-wider uppercase">
              AWS FinOps
            </div>
          </div>
        )}
      </div>

      {/* 3 Core Views */}
      <nav className="flex-1 flex flex-col gap-1.5 p-3" aria-label="Core Views">
        {!collapsed && (
          <div className="px-2.5 pb-1 text-[10px] font-medium uppercase tracking-widest text-muted-foreground/70">
            Workspace
          </div>
        )}
        {PRIMARY_NAV.map((item) => {
          const Icon = item.icon
          const active = resolveActive(item.id)
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setView(item.id)}
              title={collapsed ? item.label : undefined}
              className={`relative flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-medium transition-colors ${
                collapsed ? 'justify-center' : ''
              } ${
                active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-white/[0.04]'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="sidebar-pill"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="absolute inset-0 rounded-2xl bg-emerald-500/12 border border-emerald-500/25"
                />
              )}
              <Icon className={`relative z-10 size-4 shrink-0 ${active ? 'text-emerald-400' : ''}`} />
              {!collapsed && <span className="relative z-10 truncate">{item.label}</span>}
            </button>
          )
        })}

        <div className="my-3 h-px bg-border" />

        {!collapsed && (
          <div className="px-2.5 pb-1 text-[10px] font-medium uppercase tracking-widest text-muted-foreground/70">
            System
          </div>
        )}
        {SECONDARY_NAV.map((item) => {
          const Icon = item.icon
          const active = resolveActive(item.id)
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setView(item.id)}
              title={collapsed ? item.label : undefined}
              className={`relative flex items-center gap-3 rounded-2xl px-3 py-2 text-sm font-medium transition-colors ${
                collapsed ? 'justify-center' : ''
              } ${
                active ? 'text-foreground bg-secondary border border-border' : 'text-muted-foreground hover:text-foreground hover:bg-white/[0.04]'
              }`}
            >
              <Icon className="size-4 shrink-0" />
              {!collapsed && <span className="truncate">{item.label}</span>}
            </button>
          )
        })}
      </nav>

      {/* Subtle footer chip */}
      {!collapsed && (
        <div className="p-3">
          <div className="rounded-2xl border border-border bg-secondary/40 px-3 py-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-foreground">Auto-TTL Engine</span>
              <span className="inline-flex items-center gap-1 font-mono text-[10px] text-emerald-400">
                <span className="size-1.5 rounded-full bg-emerald-500 animate-pulse" />
                Ready
              </span>
            </div>
            <p className="mt-1 text-[10px] text-muted-foreground leading-snug">
              Slack grace alerts & EventBridge TCP sync active.
            </p>
          </div>
        </div>
      )}
    </aside>
  )
})

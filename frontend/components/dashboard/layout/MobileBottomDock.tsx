'use client'

import React, { memo } from 'react'
import { motion } from 'framer-motion'
import { LayoutGrid, TrendingDown, Bot, Search } from 'lucide-react'
import { useDashboardStore } from '@/stores/useDashboardStore'
import type { ViewType } from '@/types/dashboard'

interface MobileBottomDockProps {
  onOpenCommandPalette: () => void
}

const DOCK_ITEMS: Array<{ id: ViewType; label: string; icon: React.ComponentType<{ className?: string }> }> = [
  { id: 'overview', label: 'Overview', icon: LayoutGrid },
  { id: 'optimization', label: 'Cost', icon: TrendingDown },
  { id: 'scheduler', label: 'Auto', icon: Bot },
]

export const MobileBottomDock = memo(function MobileBottomDock({ onOpenCommandPalette }: MobileBottomDockProps) {
  const view = useDashboardStore((s) => s.view)
  const setView = useDashboardStore((s) => s.setView)

  const resolveActive = (id: ViewType) => {
    if (id === 'overview') return view === 'overview' || view === 'inventory' || view === 'telemetry'
    if (id === 'optimization') return view === 'optimization'
    return view === 'scheduler' || view === 'copilot' || view === 'gitops-sla' || view === 'cicd' || view === 'fleet'
  }

  return (
    <div className="fixed inset-x-0 bottom-4 z-40 flex justify-center px-4 lg:hidden pointer-events-none">
      <nav
        aria-label="Mobile Navigation Dock"
        className="pointer-events-auto flex items-center gap-1 rounded-full border border-zinc-950/10 dark:border-white/12 bg-white/85 dark:bg-zinc-950/80 px-2 py-1.5 backdrop-blur-2xl shadow-2xl shadow-black/20 dark:shadow-black/50"
      >
        {DOCK_ITEMS.map((item) => {
          const Icon = item.icon
          const active = resolveActive(item.id)
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setView(item.id)}
              className={`relative flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-medium transition-colors ${
                active ? 'text-zinc-950 dark:text-foreground' : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-foreground'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="mobile-dock-pill"
                  transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                  className="absolute inset-0 rounded-full bg-emerald-500/20 border border-emerald-500/35"
                />
              )}
              <Icon className={`relative z-10 size-4 ${active ? 'text-emerald-600 dark:text-emerald-400' : ''}`} />
              <span className="relative z-10">{item.label}</span>
            </button>
          )
        })}

        <div className="mx-0.5 h-5 w-px bg-zinc-950/10 dark:bg-white/10" />

        <button
          type="button"
          onClick={onOpenCommandPalette}
          aria-label="Quick Actions"
          className="flex size-9 items-center justify-center rounded-full text-zinc-600 dark:text-zinc-400 hover:text-zinc-950 dark:hover:text-foreground hover:bg-zinc-950/5 dark:hover:bg-white/5 transition-colors"
        >
          <Search className="size-4" />
        </button>
      </nav>
    </div>
  )
})

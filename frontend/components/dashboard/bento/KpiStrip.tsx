'use client'

import React from 'react'
import { motion } from 'framer-motion'
import { Flame, Sparkles, Server, AlertTriangle } from 'lucide-react'
import type { Currency } from '@/types/dashboard'
import { USD_TO_INR } from '@/lib/previewData'

interface KpiStripProps {
  monthlyBurnUsd: number
  savingsUnlockedUsd: number
  activeCount: number
  stoppedCount: number
  idleAlertCount: number
  currency: Currency
  idleFilterActive: boolean
  onToggleIdleFilter: () => void
  loading?: boolean
}

function formatMoney(usd: number, currency: Currency) {
  if (currency === 'INR') {
    const inr = usd * USD_TO_INR
    return `₹${Math.round(inr).toLocaleString('en-IN')}`
  }
  return `$${usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function KpiStrip({
  monthlyBurnUsd,
  savingsUnlockedUsd,
  activeCount,
  stoppedCount,
  idleAlertCount,
  currency,
  idleFilterActive,
  onToggleIdleFilter,
  loading = false,
}: KpiStripProps) {
  if (loading) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="bento-card p-5 h-[132px] animate-shimmer" />
        ))}
      </div>
    )
  }

  const cards = [
    {
      key: 'burn',
      title: 'Current Monthly Burn',
      value: formatMoney(monthlyBurnUsd, currency),
      sub: `${formatMoney(monthlyBurnUsd / 730, currency)}/hr run-rate`,
      icon: Flame,
      iconColor: 'text-indigo-400',
      glow: 'ambient-glow-indigo',
      accentBorder: 'hover:border-indigo-500/35',
    },
    {
      key: 'savings',
      title: 'Savings Unlocked',
      value: formatMoney(savingsUnlockedUsd, currency),
      sub: monthlyBurnUsd > 0 ? `${Math.min(95, Math.round((savingsUnlockedUsd / Math.max(monthlyBurnUsd, 1)) * 100))}% recoverable waste` : 'Auto-TTL & rightsizing',
      icon: Sparkles,
      iconColor: 'text-emerald-400',
      glow: 'ambient-glow-emerald',
      valueClass: 'text-emerald-400',
      accentBorder: 'border-emerald-500/20 hover:border-emerald-500/45',
    },
    {
      key: 'fleet',
      title: 'Active vs. Stopped',
      value: `${activeCount} / ${stoppedCount}`,
      sub: `${activeCount + stoppedCount} EC2 instances tracked`,
      icon: Server,
      iconColor: 'text-foreground',
      glow: '',
      accentBorder: 'hover:border-white/20',
    },
    {
      key: 'idle',
      title: 'Idle / Stale Alerts',
      value: String(idleAlertCount),
      sub: idleFilterActive ? 'Filtered to idle · Click to clear' : 'Click to filter idle instances',
      icon: AlertTriangle,
      iconColor: idleAlertCount > 0 ? 'text-amber-400' : 'text-emerald-400',
      glow: idleAlertCount > 0 ? 'ambient-glow-amber' : '',
      valueClass: idleAlertCount > 0 ? 'text-amber-400' : 'text-foreground',
      accentBorder: idleFilterActive ? 'border-amber-500/60 ring-1 ring-amber-500/30' : 'hover:border-amber-500/40',
      clickable: true,
    },
  ]

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
      {cards.map((card, idx) => {
        const Icon = card.icon
        return (
          <motion.button
            key={card.key}
            type="button"
            onClick={card.clickable ? onToggleIdleFilter : undefined}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: idx * 0.05, ease: [0.16, 1, 0.3, 1] }}
            whileHover={{ y: -2 }}
            className={`bento-card relative overflow-hidden p-5 text-left transition-all ${card.accentBorder} ${
              card.clickable ? 'cursor-pointer' : 'cursor-default'
            }`}
          >
            {card.glow && <div aria-hidden="true" className={`pointer-events-none absolute inset-0 ${card.glow}`} />}
            <div className="relative z-10 flex items-center justify-between gap-2">
              <span className="text-xs font-medium text-muted-foreground tracking-tight">
                {card.title}
              </span>
              <span className="flex size-8 items-center justify-center rounded-xl bg-white/[0.04] border border-border">
                <Icon className={`size-4 ${card.iconColor}`} />
              </span>
            </div>
            <div
              className={`relative z-10 mt-3 text-3xl font-semibold tracking-tight font-mono tabular-nums ${
                card.valueClass || 'text-foreground'
              }`}
            >
              {card.value}
            </div>
            <div className="relative z-10 mt-1.5 text-xs text-muted-foreground">
              {card.sub}
            </div>
          </motion.button>
        )
      })}
    </div>
  )
}

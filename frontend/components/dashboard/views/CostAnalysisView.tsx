'use client'

import React, { useMemo, useState } from 'react'
import { motion } from 'framer-motion'
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  Cell,
} from 'recharts'
import { TrendingDown, Sparkles, ArrowRight, Layers } from 'lucide-react'
import { useDashboardStore } from '@/stores/useDashboardStore'
import { PREVIEW_SPEND_SERIES, PREVIEW_WASTE_CATEGORIES, USD_TO_INR } from '@/lib/previewData'
import OptimizationView from '@/components/dashboard/views/OptimizationView'
import { apiUrl } from '@/lib/formatters'

function formatMoney(usd: number, currency: 'USD' | 'INR') {
  if (currency === 'INR') return `₹${Math.round(usd * USD_TO_INR).toLocaleString('en-IN')}`
  return `$${usd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export default function CostAnalysisView() {
  const connectionState = useDashboardStore((s) => s.connectionState)
  const spend = useDashboardStore((s) => s.spend)
  const optimizations = useDashboardStore((s) => s.optimizations)
  const applied = useDashboardStore((s) => s.applied)
  const setApplied = useDashboardStore((s) => s.setApplied)
  const currency = useDashboardStore((s) => s.currency)
  const [subTab, setSubTab] = useState<'analytics' | 'actions'>('analytics')

  const isLive = Boolean(connectionState?.connected && (spend.length > 0 || optimizations.length > 0))

  const spendData = useMemo(() => {
    if (connectionState?.connected && spend.length > 0) {
      return spend.map((pt: any) => ({
        day: pt.day || pt.date || '',
        aws: Number(pt.aws ?? pt.amount ?? 0),
        saved: Number(pt.saved ?? 0),
      }))
    }
    return PREVIEW_SPEND_SERIES
  }, [connectionState?.connected, spend])

  const wasteData = useMemo(() => {
    if (connectionState?.connected && optimizations.length > 0) {
      const grouped: Record<string, number> = {}
      optimizations.forEach((o: any) => {
        const key = o.category || o.type || 'Compute'
        grouped[key] = (grouped[key] || 0) + Number(o.monthly_savings || 0)
      })
      const colors = ['#10B981', '#6366F1', '#F59E0B', '#EF4444']
      return Object.entries(grouped).map(([name, value], idx) => ({
        name,
        value: Math.round(value * 100) / 100,
        color: colors[idx % colors.length],
      }))
    }
    return PREVIEW_WASTE_CATEGORIES
  }, [connectionState?.connected, optimizations])

  const totalSavings = wasteData.reduce((sum, item) => sum + item.value, 0)
  const dailyAvg = spendData.length ? spendData.reduce((sum, d) => sum + d.aws, 0) / spendData.length : 0

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl sm:text-3xl font-semibold tracking-tight text-foreground">
            Cost &amp; Analysis
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Daily AWS spend trajectory, waste attribution, and actionable rightsizing savings.
          </p>
        </div>

        <div className="inline-flex items-center gap-1 self-start rounded-full border border-border bg-secondary/50 p-1">
          {[
            { id: 'analytics' as const, label: 'Spend Breakdown' },
            { id: 'actions' as const, label: 'Optimization Queue' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`relative px-3.5 py-1.5 rounded-full text-xs font-medium transition-colors ${
                subTab === tab.id ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
              }`}
            >
              {subTab === tab.id && (
                <motion.span
                  layoutId="cost-subtab-pill"
                  transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                  className="absolute inset-0 rounded-full bg-background dark:bg-white/10 border border-border"
                />
              )}
              <span className="relative z-10">{tab.label}</span>
            </button>
          ))}
        </div>
      </div>

      {subTab === 'actions' ? (
        <div className="bento-card p-4 sm:p-6">
          <OptimizationView
            accessMode={connectionState?.access_mode || 'live'}
            items={optimizations}
            applied={applied}
            setApplied={setApplied}
            currency={currency}
            apiUrl={apiUrl}
            sectionStatus={isLive ? 'ready' : 'idle'}
          />
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bento-card p-5 relative overflow-hidden">
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 ambient-glow-indigo" />
              <div className="relative z-10 flex items-center justify-between text-xs text-muted-foreground">
                <span>Projected Monthly Spend</span>
                <Layers className="size-4 text-indigo-400" />
              </div>
              <div className="relative z-10 mt-3 text-3xl font-semibold font-mono tabular-nums tracking-tight">
                {formatMoney(dailyAvg * 30, currency)}
              </div>
              <div className="relative z-10 mt-1 text-xs text-muted-foreground">
                Avg {formatMoney(dailyAvg, currency)} / day
              </div>
            </div>

            <div className="bento-card p-5 relative overflow-hidden border-emerald-500/20">
              <div aria-hidden="true" className="pointer-events-none absolute inset-0 ambient-glow-emerald" />
              <div className="relative z-10 flex items-center justify-between text-xs text-muted-foreground">
                <span>Identified Monthly Savings</span>
                <Sparkles className="size-4 text-emerald-400" />
              </div>
              <div className="relative z-10 mt-3 text-3xl font-semibold font-mono tabular-nums tracking-tight text-emerald-400">
                {formatMoney(totalSavings, currency)}
              </div>
              <div className="relative z-10 mt-1 text-xs text-muted-foreground">
                {formatMoney(totalSavings * 12, currency)} annualized
              </div>
            </div>

            <button
              type="button"
              onClick={() => setSubTab('actions')}
              className="bento-card bento-card-hover p-5 text-left flex flex-col justify-between"
            >
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>Review Recommendations</span>
                <TrendingDown className="size-4 text-amber-400" />
              </div>
              <div className="mt-3 flex items-center justify-between">
                <span className="text-lg font-semibold text-foreground">
                  {optimizations.length || wasteData.length} Actions Ready
                </span>
                <ArrowRight className="size-4 text-emerald-400" />
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                Open 1-click GitOps &amp; rightsizing queue
              </div>
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Daily Spend Trend */}
            <div className="bento-card p-5 sm:p-6 lg:col-span-2">
              <div className="flex items-center justify-between mb-4">
                <h2 className="text-base font-semibold tracking-tight text-foreground">
                  Daily Burn vs. Savings Trend
                </h2>
                {!isLive && (
                  <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-mono text-indigo-300">
                    Preview
                  </span>
                )}
              </div>
              <div className="h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <AreaChart data={spendData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                    <defs>
                      <linearGradient id="burnGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#6366F1" stopOpacity={0.35} />
                        <stop offset="100%" stopColor="#6366F1" stopOpacity={0} />
                      </linearGradient>
                      <linearGradient id="savedGrad" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="#10B981" stopOpacity={0.35} />
                        <stop offset="100%" stopColor="#10B981" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
                    <XAxis dataKey="day" tick={{ fontSize: 11, fill: '#71717A', fontFamily: 'JetBrains Mono, monospace' }} axisLine={false} tickLine={false} />
                    <YAxis tick={{ fontSize: 11, fill: '#71717A', fontFamily: 'JetBrains Mono, monospace' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: 'rgba(9,9,11,0.92)',
                        border: '1px solid rgba(255,255,255,0.1)',
                        borderRadius: '14px',
                        fontSize: '12px',
                        fontFamily: 'JetBrains Mono, monospace',
                      }}
                    />
                    <Area type="monotone" dataKey="aws" name="Daily Burn ($)" stroke="#6366F1" strokeWidth={2} fill="url(#burnGrad)" />
                    <Area type="monotone" dataKey="saved" name="Saved ($)" stroke="#10B981" strokeWidth={2} fill="url(#savedGrad)" />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </div>

            {/* Waste Categories */}
            <div className="bento-card p-5 sm:p-6">
              <h2 className="text-base font-semibold tracking-tight text-foreground mb-4">
                Waste Attribution
              </h2>
              <div className="h-[260px]">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={wasteData} layout="vertical" margin={{ top: 0, right: 12, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.05)" horizontal={false} />
                    <XAxis type="number" tick={{ fontSize: 10, fill: '#71717A', fontFamily: 'JetBrains Mono, monospace' }} axisLine={false} tickLine={false} />
                    <YAxis dataKey="name" type="category" width={110} tick={{ fontSize: 11, fill: '#A1A1AA' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      formatter={(v: any) => [formatMoney(Number(v), currency), 'Savings/mo']}
                      contentStyle={{
                        backgroundColor: 'rgba(9,9,11,0.92)',
                        border: '1px solid rgba(255,255,255,0.1)',
                        borderRadius: '14px',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="value" radius={[0, 8, 8, 0]}>
                      {wasteData.map((entry) => (
                        <Cell key={entry.name} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  )
}

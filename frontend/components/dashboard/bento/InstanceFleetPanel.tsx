'use client'

import React, { useState } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { ResponsiveContainer, LineChart, Line } from 'recharts'
import { Play, Square, Zap, ArrowDownRight, Search, Clock } from 'lucide-react'
import type { Currency } from '@/types/dashboard'
import { USD_TO_INR } from '@/lib/previewData'

export interface DisplayInstance {
  instance_id: string
  name: string
  instance_type: string
  state: string
  region: string
  environment: 'dev' | 'staging' | 'prod'
  tags: Record<string, string>
  cpu_utilization: number | null
  hourly_cost_usd: number
  monthly_cost_usd: number
  potential_savings_usd?: number
  recommended_type?: string
  sparkline: Array<{ t: string; v: number }>
  raw?: any
}

interface InstanceFleetPanelProps {
  instances: DisplayInstance[]
  currency: Currency
  pendingActions: Record<string, 'starting' | 'stopping' | 'waking' | 'resizing'>
  idleOnlyFilter: boolean
  onClearIdleFilter: () => void
  onSelectInstance: (inst: DisplayInstance) => void
  onStartStop: (inst: DisplayInstance, action: 'start' | 'stop') => Promise<void>
  onWakeUp: (inst: DisplayInstance, ttlHours: 1 | 2 | 4) => Promise<void>
  onRightsize: (inst: DisplayInstance) => Promise<void>
  loading?: boolean
}

function formatHourly(usd: number, currency: Currency) {
  if (currency === 'INR') return `₹${(usd * USD_TO_INR).toFixed(2)}/hr`
  return `$${usd.toFixed(3)}/hr`
}

function StatePill({ state, pending }: { state: string; pending?: string }) {
  if (pending) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-indigo-500/35 bg-indigo-500/15 px-2.5 py-0.5 text-[11px] font-mono font-medium text-indigo-300 animate-pulse">
        <span className="size-1.5 rounded-full bg-indigo-400" />
        {pending === 'starting' ? 'Starting...' : pending === 'stopping' ? 'Stopping...' : pending === 'waking' ? 'Waking...' : 'Rightsizing...'}
      </span>
    )
  }
  const s = state.toLowerCase()
  if (s === 'running') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-[11px] font-mono font-medium text-emerald-400">
        <span className="size-1.5 rounded-full bg-emerald-400" />
        Running
      </span>
    )
  }
  if (s === 'stopped') {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-zinc-500/15 px-2.5 py-0.5 text-[11px] font-mono font-medium text-zinc-400">
        <span className="size-1.5 rounded-full bg-zinc-500" />
        Stopped
      </span>
    )
  }
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/10 px-2.5 py-0.5 text-[11px] font-mono font-medium text-amber-400 capitalize animate-pulse">
      <span className="size-1.5 rounded-full bg-amber-400" />
      {s}
    </span>
  )
}

export function InstanceFleetPanel({
  instances,
  currency,
  pendingActions,
  idleOnlyFilter,
  onClearIdleFilter,
  onSelectInstance,
  onStartStop,
  onWakeUp,
  onRightsize,
  loading = false,
}: InstanceFleetPanelProps) {
  const [query, setQuery] = useState('')
  const [openTtlFor, setOpenTtlFor] = useState<string | null>(null)

  const filtered = instances.filter((inst) => {
    const q = query.trim().toLowerCase()
    if (!q) return true
    return (
      inst.instance_id.toLowerCase().includes(q) ||
      inst.name.toLowerCase().includes(q) ||
      inst.instance_type.toLowerCase().includes(q) ||
      Object.values(inst.tags).some((v) => v.toLowerCase().includes(q))
    )
  })

  if (loading) {
    return (
      <div className="bento-card p-5 space-y-3">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-14 rounded-2xl animate-shimmer" />
        ))}
      </div>
    )
  }

  return (
    <motion.section
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: 0.18, ease: [0.16, 1, 0.3, 1] }}
      className="bento-card overflow-hidden p-4 sm:p-6"
    >
      {/* Header & Search */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4">
        <div className="flex items-center gap-2.5 flex-wrap">
          <h2 className="text-base sm:text-lg font-semibold tracking-tight text-foreground">
            EC2 Fleet Control
          </h2>
          <span className="rounded-full border border-border bg-secondary/60 px-2.5 py-0.5 text-[11px] font-mono text-muted-foreground tabular-nums">
            {filtered.length} instances
          </span>
          {idleOnlyFilter && (
            <button
              type="button"
              onClick={onClearIdleFilter}
              className="inline-flex items-center gap-1 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-medium text-amber-300 hover:bg-amber-500/25 transition-colors"
            >
              Idle alerts only ×
            </button>
          )}
        </div>

        <div className="relative w-full sm:w-64">
          <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter ID, type, tag..."
            className="h-9 w-full rounded-full border border-border bg-secondary/50 pl-9 pr-3 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-1 focus:ring-emerald-500/50"
          />
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border py-12 text-center text-sm text-muted-foreground">
          No EC2 instances match the current filter.
        </div>
      ) : (
        <>
          {/* Mobile / Tablet Card Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 lg:hidden">
            {filtered.map((inst) => {
              const pending = pendingActions[inst.instance_id]
              const isRunning = inst.state === 'running'
              const sparkColor = isRunning
                ? (inst.cpu_utilization ?? 0) > 80
                  ? '#EF4444'
                  : (inst.cpu_utilization ?? 0) < 5
                    ? '#F59E0B'
                    : '#10B981'
                : '#64748B'
              return (
                <div
                  key={inst.instance_id}
                  className="rounded-2xl border border-border bg-secondary/35 p-4 space-y-3 hover:border-white/15 transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => onSelectInstance(inst)}
                      className="text-left min-w-0"
                    >
                      <div className="text-sm font-semibold text-foreground truncate">{inst.name}</div>
                      <div className="font-mono text-[11px] text-muted-foreground tabular-nums">{inst.instance_id}</div>
                    </button>
                    <StatePill state={inst.state} pending={pending} />
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap gap-1">
                      <span className="rounded-md bg-white/[0.06] px-2 py-0.5 font-mono text-[10px] text-foreground">
                        {inst.instance_type}
                      </span>
                      <span className="rounded-md bg-white/[0.04] px-2 py-0.5 text-[10px] text-muted-foreground uppercase">
                        {inst.environment}
                      </span>
                    </div>
                    <span className="font-mono text-xs font-semibold text-foreground tabular-nums">
                      {formatHourly(inst.hourly_cost_usd, currency)}
                    </span>
                  </div>

                  <div className="h-9 w-full">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={inst.sparkline}>
                        <Line type="monotone" dataKey="v" stroke={sparkColor} strokeWidth={1.8} dot={false} isAnimationActive={false} />
                      </LineChart>
                    </ResponsiveContainer>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <button
                      type="button"
                      disabled={Boolean(pending)}
                      onClick={() => onStartStop(inst, isRunning ? 'stop' : 'start')}
                      className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                        isRunning
                          ? 'bg-red-500/12 text-red-400 border border-red-500/25 hover:bg-red-500/20'
                          : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/25'
                      }`}
                    >
                      {isRunning ? <Square className="size-3" /> : <Play className="size-3" />}
                      {isRunning ? 'Stop' : 'Start'}
                    </button>

                    <div className="inline-flex items-center gap-0.5 rounded-full border border-indigo-500/25 bg-indigo-500/10 p-0.5">
                      {([1, 2, 4] as const).map((h) => (
                        <button
                          key={h}
                          type="button"
                          disabled={Boolean(pending)}
                          onClick={() => onWakeUp(inst, h)}
                          className="rounded-full px-2 py-1 text-[10px] font-mono text-indigo-300 hover:bg-indigo-500/25 transition-colors disabled:opacity-50"
                          title={`Wake up with ${h}h auto-stop TTL`}
                        >
                          {h}h
                        </button>
                      ))}
                    </div>

                    <button
                      type="button"
                      disabled={Boolean(pending)}
                      onClick={() => onRightsize(inst)}
                      className="inline-flex items-center gap-1 rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20 transition-colors disabled:opacity-50"
                    >
                      <ArrowDownRight className="size-3" />
                      Rightsize
                    </button>
                  </div>
                </div>
              )
            })}
          </div>

          {/* Desktop Sleek Table */}
          <div className="hidden lg:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-border text-[11px] uppercase tracking-wider text-muted-foreground">
                  <th className="pb-3 font-medium">Instance</th>
                  <th className="pb-3 font-medium">Type &amp; Tags</th>
                  <th className="pb-3 font-medium">CPU Trend</th>
                  <th className="pb-3 font-medium">State</th>
                  <th className="pb-3 font-medium text-right">Hourly Cost</th>
                  <th className="pb-3 font-medium text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/70">
                {filtered.map((inst) => {
                  const pending = pendingActions[inst.instance_id]
                  const isRunning = inst.state === 'running'
                  const sparkColor = isRunning
                    ? (inst.cpu_utilization ?? 0) > 80
                      ? '#EF4444'
                      : (inst.cpu_utilization ?? 0) < 5
                        ? '#F59E0B'
                        : '#10B981'
                    : '#64748B'

                  return (
                    <tr
                      key={inst.instance_id}
                      className="group hover:bg-white/[0.025] transition-colors"
                    >
                      <td className="py-3.5 pr-4">
                        <button
                          type="button"
                          onClick={() => onSelectInstance(inst)}
                          className="text-left group/name"
                        >
                          <div className="text-sm font-medium text-foreground group-hover/name:text-emerald-400 transition-colors">
                            {inst.name}
                          </div>
                          <div className="font-mono text-[11px] text-muted-foreground tabular-nums">
                            {inst.instance_id} · {inst.region}
                          </div>
                        </button>
                      </td>
                      <td className="py-3.5 pr-4">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded-lg border border-border bg-white/[0.04] px-2 py-0.5 font-mono text-[11px] text-foreground">
                            {inst.instance_type}
                          </span>
                          {Object.entries(inst.tags).slice(0, 2).map(([k, v]) => (
                            <span
                              key={k}
                              className="rounded-lg bg-secondary px-2 py-0.5 text-[10px] text-muted-foreground"
                            >
                              {k}:{v}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="py-3.5 pr-4">
                        <div className="flex items-center gap-2.5">
                          <div className="h-8 w-24 shrink-0">
                            <ResponsiveContainer width="100%" height="100%">
                              <LineChart data={inst.sparkline}>
                                <Line type="monotone" dataKey="v" stroke={sparkColor} strokeWidth={1.8} dot={false} isAnimationActive={false} />
                              </LineChart>
                            </ResponsiveContainer>
                          </div>
                          <span className="font-mono text-xs tabular-nums text-foreground w-11">
                            {inst.cpu_utilization !== null ? `${inst.cpu_utilization.toFixed(1)}%` : '—'}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 pr-4">
                        <StatePill state={inst.state} pending={pending} />
                      </td>
                      <td className="py-3.5 pr-4 text-right font-mono text-xs tabular-nums text-foreground">
                        <div>{formatHourly(inst.hourly_cost_usd, currency)}</div>
                        {inst.recommended_type && (
                          <div className="text-[10px] text-emerald-400">
                            → {inst.recommended_type}
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 text-right">
                        <div className="relative inline-flex items-center justify-end gap-1.5">
                          <button
                            type="button"
                            disabled={Boolean(pending)}
                            onClick={() => onStartStop(inst, isRunning ? 'stop' : 'start')}
                            className={`inline-flex items-center gap-1 rounded-full px-3 py-1.5 text-[11px] font-medium transition-colors disabled:opacity-50 ${
                              isRunning
                                ? 'bg-red-500/12 text-red-400 border border-red-500/25 hover:bg-red-500/20'
                                : 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/30 hover:bg-emerald-500/25'
                            }`}
                          >
                            {isRunning ? <Square className="size-3" /> : <Play className="size-3" />}
                            {isRunning ? 'Stop' : 'Start'}
                          </button>

                          <div className="relative">
                            <button
                              type="button"
                              disabled={Boolean(pending)}
                              onClick={() => setOpenTtlFor(openTtlFor === inst.instance_id ? null : inst.instance_id)}
                              className="inline-flex items-center gap-1 rounded-full border border-indigo-500/30 bg-indigo-500/12 px-2.5 py-1.5 text-[11px] font-medium text-indigo-300 hover:bg-indigo-500/22 transition-colors disabled:opacity-50"
                            >
                              <Zap className="size-3" />
                              Wake TTL
                            </button>
                            <AnimatePresence>
                              {openTtlFor === inst.instance_id && (
                                <motion.div
                                  initial={{ opacity: 0, y: 4, scale: 0.96 }}
                                  animate={{ opacity: 1, y: 0, scale: 1 }}
                                  exit={{ opacity: 0, y: 4, scale: 0.96 }}
                                  transition={{ duration: 0.14 }}
                                  className="absolute right-0 mt-1.5 z-30 flex items-center gap-1 rounded-2xl border border-white/12 bg-zinc-950/95 p-1.5 backdrop-blur-xl shadow-2xl"
                                >
                                  <Clock className="size-3 text-indigo-400 ml-1" />
                                  {([1, 2, 4] as const).map((h) => (
                                    <button
                                      key={h}
                                      type="button"
                                      onClick={() => {
                                        setOpenTtlFor(null)
                                        onWakeUp(inst, h)
                                      }}
                                      className="rounded-xl px-2.5 py-1 text-[11px] font-mono text-zinc-200 hover:bg-indigo-500/30 transition-colors"
                                    >
                                      {h}h
                                    </button>
                                  ))}
                                </motion.div>
                              )}
                            </AnimatePresence>
                          </div>

                          <button
                            type="button"
                            disabled={Boolean(pending)}
                            onClick={() => onRightsize(inst)}
                            className="inline-flex items-center gap-1 rounded-full border border-amber-500/25 bg-amber-500/10 px-2.5 py-1.5 text-[11px] font-medium text-amber-300 hover:bg-amber-500/20 transition-colors disabled:opacity-50"
                          >
                            <ArrowDownRight className="size-3" />
                            Rightsize
                          </button>
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </motion.section>
  )
}

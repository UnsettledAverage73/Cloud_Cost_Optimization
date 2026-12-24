'use client'

import React from 'react'
import { motion } from 'framer-motion'
import {
  ResponsiveContainer,
  AreaChart,
  Area,
  XAxis,
  YAxis,
  Tooltip,
  CartesianGrid,
  ReferenceLine,
} from 'recharts'
import { Activity } from 'lucide-react'
import type { Currency } from '@/types/dashboard'
import {
  type HeroTelemetryPoint,
  type TelemetryEventMarker,
  type TelemetryRange,
  USD_TO_INR,
} from '@/lib/previewData'

interface TelemetryHeroChartProps {
  points: HeroTelemetryPoint[]
  markers: TelemetryEventMarker[]
  range: TelemetryRange
  onRangeChange: (r: TelemetryRange) => void
  currency: Currency
  isPreview: boolean
  loading?: boolean
}

const RANGES: TelemetryRange[] = ['15m', '1h', '24h', '7d']

const STATE_LEGEND = [
  { label: 'Active', color: '#10B981' },
  { label: 'Idle', color: '#F59E0B' },
  { label: 'Stopped', color: '#64748B' },
  { label: 'Anomaly', color: '#EF4444' },
]

function CustomTooltip({ active, payload, label, currency }: any) {
  if (!active || !payload || !payload.length) return null
  const pt: HeroTelemetryPoint = payload[0].payload
  const burn = currency === 'INR'
    ? `₹${(pt.hourlyBurnUsd * USD_TO_INR).toFixed(2)}/hr`
    : `$${pt.hourlyBurnUsd.toFixed(3)}/hr`
  const badgeColor =
    pt.state === 'active'
      ? 'bg-emerald-500'
      : pt.state === 'idle'
        ? 'bg-amber-500'
        : pt.state === 'anomaly'
          ? 'bg-red-500'
          : 'bg-slate-500'

  return (
    <div className="rounded-2xl border border-white/10 bg-zinc-950/90 px-3.5 py-2.5 text-xs backdrop-blur-xl shadow-2xl">
      <div className="flex items-center justify-between gap-4 pb-1.5 border-b border-white/10">
        <span className="font-mono text-zinc-400 tabular-nums">{label}</span>
        <span className="inline-flex items-center gap-1.5 capitalize font-medium text-zinc-200">
          <span className={`size-1.5 rounded-full ${badgeColor}`} />
          {pt.state}
        </span>
      </div>
      <div className="mt-1.5 space-y-1 font-mono tabular-nums">
        <div className="flex items-center justify-between gap-4">
          <span className="text-zinc-400">Instance</span>
          <span className="text-zinc-100">{pt.instanceId}</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-zinc-400">CPU Util</span>
          <span className="text-emerald-400 font-semibold">{pt.cpu.toFixed(1)}%</span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="text-zinc-400">Burn Rate</span>
          <span className="text-indigo-400 font-semibold">{burn}</span>
        </div>
      </div>
    </div>
  )
}

export function TelemetryHeroChart({
  points,
  markers,
  range,
  onRangeChange,
  currency,
  isPreview,
  loading = false,
}: TelemetryHeroChartProps) {
  return (
    <motion.section
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: 0.12, ease: [0.16, 1, 0.3, 1] }}
      className="bento-card relative overflow-hidden p-5 sm:p-6"
    >
      <div aria-hidden="true" className="pointer-events-none absolute -top-24 left-1/4 h-56 w-96 rounded-full bg-emerald-500/[0.08] blur-[90px]" />

      {/* Header */}
      <div className="relative z-10 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-5">
        <div>
          <div className="flex items-center gap-2.5 flex-wrap">
            <Activity className="size-4 text-emerald-400" />
            <h2 className="text-base sm:text-lg font-semibold tracking-tight text-foreground">
              Real-Time Virtualization &amp; Telemetry
            </h2>
            {isPreview && (
              <span className="rounded-full border border-indigo-500/30 bg-indigo-500/10 px-2 py-0.5 text-[10px] font-mono text-indigo-300">
                Preview Fallback
              </span>
            )}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
            {STATE_LEGEND.map((item) => (
              <span key={item.label} className="inline-flex items-center gap-1.5">
                <span className="size-2 rounded-full" style={{ backgroundColor: item.color }} />
                {item.label}
              </span>
            ))}
          </div>
        </div>

        {/* Time-range selector pills */}
        <div className="inline-flex items-center gap-1 self-start rounded-full border border-border bg-secondary/60 p-1">
          {RANGES.map((r) => {
            const active = range === r
            return (
              <button
                key={r}
                type="button"
                onClick={() => onRangeChange(r)}
                className={`relative px-3 py-1 rounded-full text-xs font-mono font-medium transition-colors ${
                  active ? 'text-foreground' : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="telemetry-range-pill"
                    transition={{ type: 'spring', stiffness: 450, damping: 32 }}
                    className="absolute inset-0 rounded-full bg-background dark:bg-white/10 border border-border"
                  />
                )}
                <span className="relative z-10">{r}</span>
              </button>
            )
          })}
        </div>
      </div>

      {/* Chart Body */}
      <div className="relative z-10 h-[270px] sm:h-[320px] w-full">
        {loading ? (
          <div className="h-full w-full rounded-2xl animate-shimmer" />
        ) : points.length === 0 ? (
          <div className="h-full w-full rounded-2xl border border-dashed border-border flex flex-col items-center justify-center text-center p-6">
            <Activity className="size-6 text-muted-foreground mb-2" />
            <p className="text-sm font-medium text-foreground">No live telemetry datapoints yet</p>
            <p className="text-xs text-muted-foreground mt-1">
              Connect an active EC2 instance or wait for the next CloudWatch/agent frame.
            </p>
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={points} margin={{ top: 22, right: 12, left: -18, bottom: 0 }}>
              <defs>
                <linearGradient id="cloudpulseHeroGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="#10B981" stopOpacity={0.34} />
                  <stop offset="55%" stopColor="#6366F1" stopOpacity={0.12} />
                  <stop offset="100%" stopColor="#10B981" stopOpacity={0.0} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.06)" vertical={false} />
              <XAxis
                dataKey="time"
                tick={{ fontSize: 11, fill: '#71717A', fontFamily: 'JetBrains Mono, monospace' }}
                axisLine={false}
                tickLine={false}
                minTickGap={24}
              />
              <YAxis
                domain={[0, 100]}
                tick={{ fontSize: 11, fill: '#71717A', fontFamily: 'JetBrains Mono, monospace' }}
                axisLine={false}
                tickLine={false}
                tickFormatter={(v) => `${v}%`}
              />
              <Tooltip content={<CustomTooltip currency={currency} />} />

              {markers.map((marker) => (
                <ReferenceLine
                  key={marker.id}
                  x={marker.timeLabel}
                  stroke={marker.color}
                  strokeDasharray="4 4"
                  strokeOpacity={0.85}
                  label={{
                    value: marker.label,
                    position: 'top',
                    fill: marker.color,
                    fontSize: 10,
                    fontWeight: 600,
                    fontFamily: 'JetBrains Mono, monospace',
                  }}
                />
              ))}

              <Area
                type="monotone"
                dataKey="cpu"
                stroke="#10B981"
                strokeWidth={2.2}
                fill="url(#cloudpulseHeroGrad)"
                activeDot={{ r: 5, fill: '#10B981', stroke: '#09090B', strokeWidth: 2 }}
                isAnimationActive={true}
              />
            </AreaChart>
          </ResponsiveContainer>
        )}
      </div>

      {/* Event Marker Pills */}
      {markers.length > 0 && (
        <div className="relative z-10 mt-4 flex flex-wrap gap-2 pt-3 border-t border-border">
          {markers.slice(0, 5).map((m) => (
            <div
              key={m.id}
              className="inline-flex items-center gap-2 rounded-full border border-border bg-secondary/40 px-2.5 py-1 text-[11px]"
            >
              <span className="size-1.5 rounded-full" style={{ backgroundColor: m.color }} />
              <span className="font-medium text-foreground">{m.label}</span>
              <span className="font-mono text-muted-foreground tabular-nums">{m.timeLabel}</span>
              <span className="hidden sm:inline text-muted-foreground">· {m.detail}</span>
            </div>
          ))}
        </div>
      )}
    </motion.section>
  )
}

'use client'

import { memo } from 'react'
import { Card, CardContent } from '@/components/ui/card'
import { ArrowUpRight } from 'lucide-react'
import type { MetricCardProps } from '@/types/dashboard'

export const MetricCard = memo(function MetricCard({
  icon: Icon,
  label,
  value,
  detail,
  trend,
}: MetricCardProps) {
  return (
    <Card className="group relative overflow-hidden rounded-2xl border border-border/80 bg-card shadow-[0_1px_2px_rgba(0,0,0,0.04)] transition-all duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] hover:border-foreground/30 hover:-translate-y-0.5 hover:shadow-[0_10px_28px_-12px_rgba(0,0,0,0.18)]">
      <CardContent className="p-5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex size-9 items-center justify-center rounded-xl bg-muted/70 text-foreground border border-border/70 shrink-0 transition-transform duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] group-hover:scale-105">
            <Icon className="size-4" aria-hidden="true" />
          </div>
          {trend && (
            <span className="inline-flex items-center gap-1 rounded-full border border-border/80 bg-muted/50 px-2.5 py-0.5 text-[11px] font-medium text-foreground tabular-nums">
              <ArrowUpRight className="size-3 shrink-0" aria-hidden="true" />
              {trend}
            </span>
          )}
        </div>
        <div className="mt-5 text-[11px] font-medium tracking-[0.12em] uppercase text-muted-foreground">
          {label}
        </div>
        <div className="mt-1.5 text-2xl sm:text-[28px] leading-none font-semibold tracking-tight text-foreground truncate tabular-nums">
          {value}
        </div>
        <div className="mt-2 text-xs text-muted-foreground truncate leading-relaxed">
          {detail}
        </div>
      </CardContent>
    </Card>
  )
})

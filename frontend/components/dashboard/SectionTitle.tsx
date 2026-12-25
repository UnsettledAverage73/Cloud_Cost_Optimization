'use client'

import { memo } from 'react'
import type { SectionTitleProps } from '@/types/dashboard'

export const SectionTitle = memo(function SectionTitle({
  eyebrow,
  title,
  description,
  action,
  status,
}: SectionTitleProps) {
  return (
    <div className="mb-6 sm:mb-7 flex flex-col gap-3.5 sm:flex-row sm:items-end sm:justify-between border-b border-border/60 pb-5">
      <div className="min-w-0 flex-1">
        {eyebrow && (
          <div className="mb-2 flex items-center gap-2 text-[11px] font-medium uppercase tracking-[0.16em] text-muted-foreground">
            <span className="size-1.5 rounded-full bg-foreground shrink-0" aria-hidden="true" />
            {eyebrow}
          </div>
        )}
        <h1 className="text-2xl sm:text-[26px] font-semibold leading-tight tracking-[-0.02em] text-balance break-words text-foreground">
          {title}
        </h1>
        {description && (
          <p className="mt-1.5 text-xs sm:text-sm text-muted-foreground leading-relaxed max-w-2xl">
            {description}
          </p>
        )}
      </div>
      {(status || action) && (
        <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 shrink-0">
          {status}
          {action}
        </div>
      )}
    </div>
  )
})

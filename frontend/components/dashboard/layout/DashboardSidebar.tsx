'use client'

import React, { memo } from 'react'
import { CloudCog } from 'lucide-react'
import { NAVIGATION_ITEMS } from '@/lib/constants'
import { useDashboardStore } from '@/stores/useDashboardStore'
import type { ViewType } from '@/types/dashboard'

export const DashboardSidebar = memo(function DashboardSidebar() {
  const view = useDashboardStore((s) => s.view)
  const setView = useDashboardStore((s) => s.setView)
  const collapsed = useDashboardStore((s) => s.collapsed)

  return (
    <aside
      aria-label="Primary Navigation"
      className={`fixed inset-y-0 left-0 z-30 hidden border-r border-border bg-sidebar/95 transition-all lg:flex lg:flex-col ${
        collapsed ? 'w-20' : 'w-64'
      }`}
    >
      {/* Brand Header */}
      <div className="flex h-16 items-center justify-between border-b border-border/80 px-4">
        <a href="/landing" className="flex items-center gap-2.5 hover:opacity-85 transition-opacity" aria-label="CloudPulse Landing Page">
          <div className="flex size-8 items-center justify-center rounded-xl bg-foreground text-background shadow-xs">
            <CloudCog className="size-4" />
          </div>
          {!collapsed && <span className="text-[15px] font-semibold tracking-tight text-foreground">CloudPulse</span>}
        </a>
        {!collapsed && (
          <a
            href="/landing"
            className="rounded-md px-2 py-1 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
            title="View product landing page"
          >
            ← Site
          </a>
        )}
      </div>

      {/* Navigation List */}
      <nav className="flex flex-1 flex-col gap-1 p-3 overflow-y-auto" aria-label="Dashboard Views">
        {NAVIGATION_ITEMS.map((item) => {
          const Icon = item.icon
          const isActive = view === item.id
          return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                aria-current={isActive ? 'page' : undefined}
                aria-label={collapsed ? item.label : undefined}
                title={collapsed ? item.label : undefined}
                className={`w-full group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-left text-[13px] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  isActive
                    ? 'bg-primary text-primary-foreground font-medium shadow-xs'
                    : 'text-muted-foreground hover:bg-muted/70 hover:text-foreground'
                }`}
              >
                <Icon className="size-4 shrink-0 transition-transform duration-150 group-hover:scale-105" aria-hidden="true" />
                {!collapsed && <span className="truncate">{item.label}</span>}
                {item.id === 'security' && !collapsed && (
                  <span className="ml-auto flex size-2 relative" aria-hidden="true">
                    <span
                      className={`relative inline-flex rounded-full size-2 ${
                        isActive ? 'bg-primary-foreground' : 'bg-foreground'
                      }`}
                    />
                  </span>
                )}
              </button>
          )
        })}
      </nav>

      {/* Footer Info Badge */}
      {!collapsed && (
        <div className="border-t border-border p-3">
          <div className="flex items-center justify-between rounded-lg border border-border bg-card px-3 py-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="relative flex size-2" aria-hidden="true">
                <span className="relative inline-flex rounded-full size-2 bg-foreground" />
              </span>
              <span className="text-[11px] text-muted-foreground font-medium">FinOps Core</span>
            </div>
            <span className="rounded bg-secondary px-1.5 py-0.5 text-[10px] font-semibold text-foreground border border-border">
              Active
            </span>
          </div>
        </div>
      )}
    </aside>
  )
})

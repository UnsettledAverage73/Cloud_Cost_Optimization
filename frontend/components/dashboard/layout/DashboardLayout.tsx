'use client'

import React, { memo, useEffect, useState } from 'react'
import { DashboardSidebar } from './DashboardSidebar'
import { MobileNavSheet } from './MobileNavSheet'
import { DashboardHeader } from './DashboardHeader'
import { useDashboardStore } from '@/stores/useDashboardStore'

interface DashboardLayoutProps {
  children: React.ReactNode
  onOpenCommandPalette: () => void
  onOpenCliInstall: () => void
  onOpenConnect: () => void
  onSwitchAccount: (account: any) => Promise<void>
}

export const DashboardLayout = memo(function DashboardLayout({
  children,
  onOpenCommandPalette,
  onOpenCliInstall,
  onOpenConnect,
  onSwitchAccount,
}: DashboardLayoutProps) {
  const collapsed = useDashboardStore((s) => s.collapsed)
  const light = useDashboardStore((s) => s.light)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  const effectiveLight = mounted ? light : true

  return (
    <div className={effectiveLight ? 'light' : 'dark'}>
      <div className="min-h-screen bg-background text-foreground">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-primary focus:px-3 focus:py-2 focus:text-xs focus:font-semibold focus:text-primary-foreground focus:shadow-lg"
        >
          Skip to main content
        </a>
        {/* Desktop Pinned Sidebar */}
        <DashboardSidebar />

        {/* Mobile Navigation Sheet */}
        <MobileNavSheet />

        {/* Main Content Area */}
        <div className={`flex min-w-0 flex-col transition-all duration-200 ${collapsed ? 'lg:pl-20' : 'lg:pl-64'}`}>
          <DashboardHeader
            onOpenCommandPalette={onOpenCommandPalette}
            onOpenCliInstall={onOpenCliInstall}
            onOpenConnect={onOpenConnect}
            onSwitchAccount={onSwitchAccount}
          />
          <main id="main-content" tabIndex={-1} className="min-w-0 flex-1 p-3 sm:p-4 md:p-6 lg:p-8 max-w-full overflow-x-hidden focus:outline-none">
            {children}
          </main>
        </div>
      </div>
    </div>
  )
})

'use client'

import React, { memo, useEffect, useState } from 'react'
import { DashboardSidebar } from './DashboardSidebar'
import { MobileBottomDock } from './MobileBottomDock'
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

  // SSR defaults to dark obsidian to match <html className="dark"> and avoid hydration mismatches
  const effectiveLight = mounted ? light : false

  return (
    <div className={effectiveLight ? 'light' : 'dark'}>
      <div className="relative min-h-screen bg-background text-foreground overflow-x-clip">
        {/* Subtle Apple-style ambient background glows */}
        {!effectiveLight && (
          <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-0 overflow-hidden">
            <div className="absolute -top-40 left-1/4 h-[520px] w-[520px] rounded-full bg-emerald-500/[0.06] blur-[120px]" />
            <div className="absolute top-1/3 -right-32 h-[440px] w-[440px] rounded-full bg-indigo-500/[0.06] blur-[120px]" />
            <div className="absolute -bottom-32 left-1/3 h-[380px] w-[380px] rounded-full bg-amber-500/[0.035] blur-[120px]" />
          </div>
        )}

        {/* Desktop Collapsible Slim Sidebar */}
        <DashboardSidebar />

        {/* Main Content Area */}
        <div className={`relative z-10 flex min-h-screen flex-col transition-all duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${collapsed ? 'lg:pl-[76px]' : 'lg:pl-[240px]'}`}>
          <DashboardHeader
            onOpenCommandPalette={onOpenCommandPalette}
            onOpenCliInstall={onOpenCliInstall}
            onOpenConnect={onOpenConnect}
            onSwitchAccount={onSwitchAccount}
          />
          <main className="flex-1 w-full max-w-[1440px] mx-auto px-3 sm:px-5 md:px-6 lg:px-8 pt-4 sm:pt-6 pb-28 lg:pb-12">
            {children}
          </main>
        </div>

        {/* Mobile / Tablet Floating Frosted Bottom Dock */}
        <MobileBottomDock onOpenCommandPalette={onOpenCommandPalette} />
      </div>
    </div>
  )
})

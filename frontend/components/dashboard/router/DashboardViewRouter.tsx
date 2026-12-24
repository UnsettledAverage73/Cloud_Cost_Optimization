'use client'

import React, { memo, useEffect, useState } from 'react'
import dynamic from 'next/dynamic'
import { SectionErrorBoundary } from '@/components/error-boundary'
import { apiUrl } from '@/lib/formatters'
import { useDashboardStore } from '@/stores/useDashboardStore'

const BentoOverviewView = dynamic(() => import('@/components/dashboard/views/BentoOverviewView'), {
  loading: () => (
    <div className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {[0, 1, 2, 3].map((i) => <div key={i} className="bento-card h-[132px] animate-shimmer" />)}
      </div>
      <div className="bento-card h-[340px] animate-shimmer" />
      <div className="bento-card h-[260px] animate-shimmer" />
    </div>
  ),
  ssr: false,
})

const CostAnalysisView = dynamic(() => import('@/components/dashboard/views/CostAnalysisView'), {
  loading: () => <div className="bento-card h-[420px] animate-shimmer" />,
  ssr: false,
})

const AutomationAgentsView = dynamic(() => import('@/components/dashboard/views/AutomationAgentsView'), {
  loading: () => <div className="bento-card h-[420px] animate-shimmer" />,
  ssr: false,
})

const SecurityView = dynamic(() => import('@/components/dashboard/views/SecurityView'), {
  loading: () => <div className="bento-card h-[360px] animate-shimmer" />,
  ssr: false,
})

const SettingsView = dynamic(() => import('@/components/dashboard/views/SettingsView'), {
  loading: () => <div className="bento-card h-[360px] animate-shimmer" />,
  ssr: false,
})

const TelemetryView = dynamic(() => import('@/components/dashboard/views/TelemetryView'), {
  loading: () => <div className="bento-card h-[360px] animate-shimmer" />,
  ssr: false,
})

const GitOpsSlaView = dynamic(() => import('@/components/dashboard/views/GitOpsSlaView'), {
  loading: () => <div className="bento-card h-[360px] animate-shimmer" />,
  ssr: false,
})

const FleetView = dynamic(() => import('@/components/dashboard/views/FleetView'), {
  loading: () => <div className="bento-card h-[360px] animate-shimmer" />,
  ssr: false,
})

const CiCdGuardrailView = dynamic(() => import('@/components/dashboard/views/CiCdGuardrailView'), {
  loading: () => <div className="bento-card h-[360px] animate-shimmer" />,
  ssr: false,
})

interface DashboardViewRouterProps {
  onOpenConnect: () => void
  onSwitchAccount: (account: any) => Promise<void>
}

export const DashboardViewRouter = memo(function DashboardViewRouter({
  onOpenConnect,
  onSwitchAccount,
}: DashboardViewRouterProps) {
  const view = useDashboardStore((s) => s.view)
  const syncing = useDashboardStore((s) => s.syncing)
  const connectionState = useDashboardStore((s) => s.connectionState)
  const dataSources = useDashboardStore((s) => s.dataSources)
  const currency = useDashboardStore((s) => s.currency)
  const nodes = useDashboardStore((s) => s.nodes)
  const telemetry = useDashboardStore((s) => s.telemetry)
  const timeframe = useDashboardStore((s) => s.timeframe)
  const setTimeframe = useDashboardStore((s) => s.setTimeframe)
  const securityTab = useDashboardStore((s) => s.securityTab)
  const setSecurityTab = useDashboardStore((s) => s.setSecurityTab)
  const summary = useDashboardStore((s) => s.summary)
  const securityAudit = useDashboardStore((s) => s.securityAudit)
  const revokeSecurityGroupLocally = useDashboardStore((s) => s.revokeSecurityGroupLocally)
  const optimizations = useDashboardStore((s) => s.optimizations)
  const applied = useDashboardStore((s) => s.applied)
  const setApplied = useDashboardStore((s) => s.setApplied)
  const connectedAccounts = useDashboardStore((s) => s.connectedAccounts)
  const rememberedProfile = useDashboardStore((s) => s.rememberedProfile)
  const selectedAccountKey = useDashboardStore((s) => s.selectedAccountKey)
  const storeFetchData = useDashboardStore((s) => s.fetchData)

  const connectionAccessMode = connectionState?.access_mode || 'live'
  const [mounted, setMounted] = useState(false)
  useEffect(() => {
    setMounted(true)
  }, [])

  // Identical shimmer skeleton on SSR and first client pass so hydration never mismatches
  if (!mounted) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="bento-card h-[132px] animate-shimmer" />
          ))}
        </div>
        <div className="bento-card h-[340px] animate-shimmer" />
        <div className="bento-card h-[260px] animate-shimmer" />
      </div>
    )
  }

  return (
    <>
      {(view === 'overview' || view === 'inventory') && (
        <SectionErrorBoundary title="Overview">
          <BentoOverviewView onOpenConnect={onOpenConnect} />
        </SectionErrorBoundary>
      )}

      {view === 'optimization' && (
        <SectionErrorBoundary title="Cost & Analysis">
          <CostAnalysisView />
        </SectionErrorBoundary>
      )}

      {(view === 'scheduler' || view === 'copilot') && (
        <SectionErrorBoundary title="Automation & Agents">
          <AutomationAgentsView onSwitchAccount={onSwitchAccount} />
        </SectionErrorBoundary>
      )}

      {view === 'telemetry' && (
        <SectionErrorBoundary title="Telemetry Analytics">
          <TelemetryView
            accessMode={connectionAccessMode}
            telemetry={telemetry}
            timeframe={timeframe}
            setTimeframe={setTimeframe}
            sectionStatus={dataSources.telemetry?.status || (syncing ? 'loading' : 'idle')}
            nodes={nodes}
            apiUrl={apiUrl}
          />
        </SectionErrorBoundary>
      )}

      {view === 'security' && (
        <SectionErrorBoundary title="Security Center">
          <div className="bento-card p-4 sm:p-6">
            <SecurityView
              accessMode={connectionAccessMode}
              tab={securityTab}
              setTab={setSecurityTab}
              summary={summary}
              audit={securityAudit}
              sectionStatus={dataSources.security?.status || (syncing ? 'loading' : 'idle')}
              apiUrl={apiUrl}
              onRefresh={() => storeFetchData(apiUrl, true)}
              revokeSecurityGroupLocally={revokeSecurityGroupLocally}
            />
          </div>
        </SectionErrorBoundary>
      )}

      {view === 'gitops-sla' && (
        <SectionErrorBoundary title="GitOps & SLA Watchdog">
          <div className="bento-card p-4 sm:p-6">
            <GitOpsSlaView
              currency={currency}
              apiUrl={apiUrl}
              items={optimizations}
              applied={applied}
              setApplied={setApplied}
              nodes={nodes}
            />
          </div>
        </SectionErrorBoundary>
      )}

      {view === 'fleet' && (
        <SectionErrorBoundary title="Enterprise Fleet">
          <div className="bento-card p-4 sm:p-6">
            <FleetView currency={currency} apiUrl={apiUrl} />
          </div>
        </SectionErrorBoundary>
      )}

      {view === 'cicd' && (
        <SectionErrorBoundary title="CI/CD Guardrails">
          <div className="bento-card p-4 sm:p-6">
            <CiCdGuardrailView currency={currency} apiUrl={apiUrl} />
          </div>
        </SectionErrorBoundary>
      )}

      {view === 'settings' && (
        <SectionErrorBoundary title="Account Settings">
          <div className="bento-card p-4 sm:p-6">
            <SettingsView
              connectionState={connectionState}
              connectedAccounts={connectedAccounts}
              rememberedProfile={rememberedProfile}
              onSwitchAccount={onSwitchAccount}
              selectedAccountKey={selectedAccountKey}
              apiUrl={apiUrl}
            />
          </div>
        </SectionErrorBoundary>
      )}
    </>
  )
})

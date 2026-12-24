'use client'

import React, { useDeferredValue, useEffect, useMemo, useState } from 'react'
import { Activity, CircleDollarSign, Layers, Network, Server, ShieldCheck, TrendingUp } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card, CardContent } from '@/components/ui/card'
import { SectionTitle } from '@/components/dashboard'
import { formatCurrency, formatInteger } from '@/lib/formatters'
import { enrollAccountSchema, validateForm } from '@/lib/validations/forms'
import { AccountsTab } from './fleet/AccountsTab'
import { CommitmentsTab } from './fleet/CommitmentsTab'
import { FleetModals } from './fleet/FleetModals'
import { GuardrailsTab } from './fleet/GuardrailsTab'
import type { EnrollAccountPayload, FleetTab, FleetViewProps } from './fleet/types'
import { useFleetData } from './fleet/useFleetData'
import { WorkloadsTab } from './fleet/WorkloadsTab'

export function FleetView({ currency = 'USD', apiUrl }: FleetViewProps) {
  const [activeTab, setActiveTab] = useState<FleetTab>('accounts')
  const [search, setSearch] = useState('')
  const [expandedTeams, setExpandedTeams] = useState<Record<string, boolean>>({})
  const [simulateHyperscale, setSimulateHyperscale] = useState(true)
  const [remediateModalOpen, setRemediateModalOpen] = useState(false)
  const [coverageTarget, setCoverageTarget] = useState<number>(0.75)

  const [enrollOpen, setEnrollOpen] = useState(false)
  const [newAccId, setNewAccId] = useState('')
  const [newAccName, setNewAccName] = useState('')
  const [newAccRole, setNewAccRole] = useState('')
  const [newAccRegion, setNewAccRegion] = useState('us-east-1')
  const [isMgmtAcc, setIsMgmtAcc] = useState(false)
  const [enrollErrors, setEnrollErrors] = useState<Record<string, string>>({})

  const {
    loading,
    summary,
    accounts,
    workloadTree,
    policies,
    discovering,
    discoverResult,
    scanning,
    scanFeedback,
    setScanFeedback,
    scanningAccId,
    curSyncing,
    curSyncResult,
    setCurSyncResult,
    policyEval,
    evaluatingPolicies,
    remediatingPolicyId,
    remediationData,
    portfolio,
    loadingPortfolio,
    enrolling,
    fetchPortfolio,
    discoverAccounts,
    scanFleet,
    syncCur,
    evaluatePolicies,
    remediatePolicy,
    togglePolicy,
    enrollAccount,
  } = useFleetData(apiUrl)

  useEffect(() => {
    if (activeTab === 'commitments') {
      void fetchPortfolio(coverageTarget)
    }
  }, [activeTab, coverageTarget, fetchPortfolio])

  const deferredSearch = useDeferredValue(search)
  const filteredAccounts = useMemo(() => {
    if (!deferredSearch) return accounts
    const lower = deferredSearch.toLowerCase()
    return accounts.filter(
      (a) =>
        a.account_id?.toLowerCase().includes(lower) ||
        a.account_name?.toLowerCase().includes(lower) ||
        a.region?.toLowerCase().includes(lower)
    )
  }, [accounts, deferredSearch])

  const handleEnrollSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    setEnrollErrors({})
    const validation = validateForm(enrollAccountSchema, {
      account_id: newAccId,
      account_name: newAccName,
      role_arn: newAccRole,
      region: newAccRegion,
    })
    if (!validation.success) {
      setEnrollErrors(validation.errors)
      return
    }
    const payload: EnrollAccountPayload = {
      account_id: newAccId.trim(),
      account_name: newAccName.trim() || `Account-${newAccId.trim()}`,
      region: newAccRegion.trim(),
      is_management_account: isMgmtAcc,
    }
    if (newAccRole.trim()) {
      payload.role_arn = newAccRole.trim()
      payload.external_id = 'CloudPulseEnterpriseSecurityId'
    }
    const res = await enrollAccount(payload)
    if (res.ok) {
      setEnrollOpen(false)
      setNewAccId('')
      setNewAccName('')
      setNewAccRole('')
    } else if (res.error) {
      setEnrollErrors({ account_id: res.error })
    }
  }

  const handleRemediatePolicy = async (policyId: string) => {
    const ok = await remediatePolicy(policyId)
    if (ok) setRemediateModalOpen(true)
  }

  const totalMonthlySpend = summary?.total_fleet_monthly_spend ?? 0
  const totalNodes = summary?.total_fleet_nodes ?? 0
  const totalVolumes = summary?.total_fleet_volumes ?? 0
  const totalEips = summary?.total_fleet_eips ?? 0

  return (
    <>
      <SectionTitle
        title="Enterprise Fleet & Hyperscale Workload Manager"
        description="Unified management plane for 50,000+ servers, AWS Organizations, Tag Workload Hierarchies, and Automated FinOps Policy Guardrails."
        action={<Badge variant="outline" className="text-xs">{accounts.length} Accounts Enrolled</Badge>}
      />

      <div className="flex border-b border-border mb-6 gap-2 overflow-x-auto" role="tablist" aria-label="Enterprise fleet sections">
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'accounts'}
          onClick={() => setActiveTab('accounts')}
          className={`flex items-center gap-2 pb-2.5 px-3 text-xs font-medium transition-colors border-b-2 -mb-px whitespace-nowrap ${
            activeTab === 'accounts'
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          <Server className="size-3.5" aria-hidden="true" />
          <span>AWS Accounts Directory</span>
          <Badge variant="outline" className="text-[10px] py-0 px-1 border-border">
            {accounts.length}
          </Badge>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'workloads'}
          onClick={() => setActiveTab('workloads')}
          className={`flex items-center gap-2 pb-2.5 px-3 text-xs font-medium transition-colors border-b-2 -mb-px whitespace-nowrap ${
            activeTab === 'workloads'
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          <Layers className="size-3.5" aria-hidden="true" />
          <span>Workload & Team Hierarchy (50k Scale)</span>
          <Badge variant="outline" className="text-[10px] py-0 px-1 border-border">
            CUR 2.0
          </Badge>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'guardrails'}
          onClick={() => setActiveTab('guardrails')}
          className={`flex items-center gap-2 pb-2.5 px-3 text-xs font-medium transition-colors border-b-2 -mb-px whitespace-nowrap ${
            activeTab === 'guardrails'
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          <ShieldCheck className="size-3.5" aria-hidden="true" />
          <span>Automated Policy Guardrails</span>
          <Badge variant="outline" className="text-[10px] py-0 px-1 border-border">
            {policies.length}
          </Badge>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'commitments'}
          onClick={() => setActiveTab('commitments')}
          className={`flex items-center gap-2 pb-2.5 px-3 text-xs font-medium transition-colors border-b-2 -mb-px whitespace-nowrap ${
            activeTab === 'commitments'
              ? 'border-foreground text-foreground'
              : 'border-transparent text-muted-foreground hover:text-foreground'
          }`}
        >
          <TrendingUp className="size-3.5" aria-hidden="true" />
          <span>Commitment Portfolio & Arbitrage</span>
          <Badge variant="outline" className="text-[10px] py-0 px-1 border-border">
            Savings Plans
          </Badge>
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 mb-6">
        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Connected Accounts</span>
              <Network className="size-4 text-foreground" />
            </div>
            <div className="mt-3 text-2xl font-bold text-foreground">
              {formatInteger(accounts.length || 1)}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">AWS Organizations auto-synced</div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Fleet-Wide Run Rate</span>
              <CircleDollarSign className="size-4 text-foreground" />
            </div>
            <div className="mt-3 text-2xl font-bold text-foreground">
              {formatCurrency(totalMonthlySpend || workloadTree?.total_monthly_spend || 0, currency)}
              <span className="text-xs font-normal text-muted-foreground ml-1">/mo</span>
            </div>
            <div className="mt-1 text-xs text-muted-foreground">Across all member accounts</div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Managed Cloud Footprint</span>
              <Server className="size-4 text-foreground" />
            </div>
            <div className="mt-3 text-2xl font-bold text-foreground">
              {formatInteger(totalNodes + totalVolumes + totalEips || workloadTree?.total_nodes_managed || 0)}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {totalNodes || workloadTree?.total_nodes_managed || 0} EC2 · {totalVolumes} EBS · {totalEips} EIPs
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">Recoverable Fleet Waste</span>
              <Activity className="size-4 text-foreground" />
            </div>
            <div className="mt-3 text-2xl font-bold text-foreground">
              {formatCurrency(
                workloadTree?.total_potential_savings || summary?.total_wasted_monthly_spend || 0,
                currency
              )}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">Identified via automated FinOps policies</div>
          </CardContent>
        </Card>
      </div>

      {activeTab === 'accounts' && (
        <AccountsTab
          currency={currency}
          loading={loading}
          filteredAccounts={filteredAccounts}
          search={search}
          onSearchChange={setSearch}
          scanning={scanning}
          scanningAccId={scanningAccId}
          discovering={discovering}
          discoverResult={discoverResult}
          scanFeedback={scanFeedback}
          onDismissScanFeedback={() => setScanFeedback(null)}
          onScanFleet={(ids) => void scanFleet(ids)}
          onDiscover={() => void discoverAccounts()}
          onOpenEnroll={() => setEnrollOpen(true)}
        />
      )}

      {activeTab === 'workloads' && (
        <WorkloadsTab
          currency={currency}
          workloadTree={workloadTree}
          expandedTeams={expandedTeams}
          onToggleTeam={(key) => setExpandedTeams((prev) => ({ ...prev, [key]: !prev[key] }))}
          curSyncing={curSyncing}
          curSyncResult={curSyncResult}
          onDismissCurSyncResult={() => setCurSyncResult(null)}
          onSyncCur={() => void syncCur()}
        />
      )}

      {activeTab === 'guardrails' && (
        <GuardrailsTab
          currency={currency}
          policies={policies}
          policyEval={policyEval}
          evaluatingPolicies={evaluatingPolicies}
          simulateHyperscale={simulateHyperscale}
          onSimulateChange={setSimulateHyperscale}
          onEvaluatePolicies={() => void evaluatePolicies(simulateHyperscale)}
          remediatingPolicyId={remediatingPolicyId}
          onRemediatePolicy={(id) => void handleRemediatePolicy(id)}
          onTogglePolicy={(id, enabled) => void togglePolicy(id, enabled)}
        />
      )}

      {activeTab === 'commitments' && (
        <CommitmentsTab
          currency={currency}
          coverageTarget={coverageTarget}
          onCoverageTargetChange={setCoverageTarget}
          loadingPortfolio={loadingPortfolio}
          portfolio={portfolio}
        />
      )}

      <FleetModals
        currency={currency}
        enrollOpen={enrollOpen}
        onEnrollOpenChange={setEnrollOpen}
        newAccId={newAccId}
        onNewAccIdChange={setNewAccId}
        newAccName={newAccName}
        onNewAccNameChange={setNewAccName}
        newAccRole={newAccRole}
        onNewAccRoleChange={setNewAccRole}
        newAccRegion={newAccRegion}
        onNewAccRegionChange={setNewAccRegion}
        isMgmtAcc={isMgmtAcc}
        onIsMgmtAccChange={setIsMgmtAcc}
        enrolling={enrolling}
        enrollErrors={enrollErrors}
        onSubmitEnroll={(e) => void handleEnrollSubmit(e)}
        remediateModalOpen={remediateModalOpen}
        onRemediateModalOpenChange={setRemediateModalOpen}
        remediationData={remediationData}
      />
    </>
  )
}

export default FleetView

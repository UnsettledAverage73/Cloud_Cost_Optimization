'use client'

import React from 'react'
import { GitPullRequest, Loader2, Play } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { formatCurrency } from '@/lib/formatters'
import type { Currency } from '@/types/dashboard'
import type { FinOpsPolicy, PolicyEvaluationResult } from './types'

interface GuardrailsTabProps {
  currency: Currency
  policies: FinOpsPolicy[]
  policyEval: PolicyEvaluationResult | null
  evaluatingPolicies: boolean
  simulateHyperscale: boolean
  onSimulateChange: (value: boolean) => void
  onEvaluatePolicies: () => void
  remediatingPolicyId: string | null
  onRemediatePolicy: (policyId: string) => void
  onTogglePolicy: (policyId: string, currentEnabled: boolean) => void
}

export function GuardrailsTab({
  currency,
  policies,
  policyEval,
  evaluatingPolicies,
  simulateHyperscale,
  onSimulateChange,
  onEvaluatePolicies,
  remediatingPolicyId,
  onRemediatePolicy,
  onTogglePolicy,
}: GuardrailsTabProps) {
  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4 rounded-lg border border-border bg-card">
        <div>
          <h3 className="text-sm font-semibold text-foreground">Automated FinOps Policy Guardrails</h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Continuously evaluates 50,000+ resources against idle CPU, detached storage, and scheduling rules.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground cursor-pointer select-none">
            <input
              type="checkbox"
              checked={simulateHyperscale}
              onChange={(e) => onSimulateChange(e.target.checked)}
              className="rounded border-border accent-foreground size-3.5"
            />
            <span>Simulate 50k Fleet</span>
          </label>
          <Button
            size="sm"
            className="bg-primary text-primary-foreground hover:opacity-90 text-xs font-medium"
            onClick={onEvaluatePolicies}
            disabled={evaluatingPolicies}
          >
            {evaluatingPolicies ? (
              <Loader2 className="size-3.5 animate-spin mr-1.5" />
            ) : (
              <Play className="size-3.5 mr-1.5" />
            )}
            {evaluatingPolicies ? 'Evaluating Fleet...' : 'Run Guardrails Fleet Sweep'}
          </Button>
        </div>
      </div>

      {policyEval && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
          <div className="p-4 border border-border rounded-lg bg-card">
            <span className="text-xs text-muted-foreground">Violations Detected</span>
            <div className="text-2xl font-bold mt-1 text-foreground">{policyEval.total_violations_detected}</div>
            <span className="text-[11px] text-muted-foreground">
              Across {policyEval.total_active_policies} active policies
            </span>
          </div>
          <div className="p-4 border border-border rounded-lg bg-card">
            <span className="text-xs text-muted-foreground">Total Recoverable Waste</span>
            <div className="text-2xl font-bold mt-1 text-foreground">
              {formatCurrency(policyEval.total_recoverable_monthly_savings, currency)}/mo
            </div>
            <span className="text-[11px] text-muted-foreground">Available for instant 1-click remediation</span>
          </div>
          <div className="p-4 border border-border rounded-lg bg-card">
            <span className="text-xs text-muted-foreground">Evaluation Latency</span>
            <div className="text-2xl font-bold mt-1 text-foreground">{policyEval.execution_time_ms}ms</div>
            <span className="text-[11px] text-muted-foreground">Sub-millisecond policy engine</span>
          </div>
        </div>
      )}

      <div className="space-y-3">
        {policies.map((pol) => {
          const evalItem = policyEval?.policy_evaluations?.find((e) => e.policy?.id === pol.id)
          const violationCount = evalItem?.violation_count || 0
          const potSavings = evalItem?.potential_monthly_savings || 0

          return (
            <Card key={pol.id} className="border-border bg-card">
              <CardContent className="p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-sm text-foreground">{pol.name}</span>
                      <Badge variant="outline" className="text-[10px] py-0 border-border uppercase">
                        {pol.severity}
                      </Badge>
                      <Badge variant="outline" className="text-[10px] py-0 border-border">
                        {pol.category}
                      </Badge>
                      {violationCount > 0 && (
                        <Badge variant="outline" className="text-[10px] py-0 border-border text-foreground font-semibold">
                          {violationCount} Violations
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs text-muted-foreground">{pol.description}</p>
                    <p className="text-[11px] font-mono text-muted-foreground">
                      Condition: {pol.condition} &rarr; Action: {pol.action}
                    </p>
                  </div>
                  <div className="flex items-center gap-2 flex-wrap">
                    {violationCount > 0 && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs border-border flex items-center gap-1.5"
                        onClick={() => onRemediatePolicy(pol.id)}
                        disabled={remediatingPolicyId === pol.id}
                      >
                        {remediatingPolicyId === pol.id ? (
                          <Loader2 className="size-3 animate-spin" />
                        ) : (
                          <GitPullRequest className="size-3" />
                        )}
                        <span>1-Click Remediate PR ({formatCurrency(potSavings, currency)}/mo)</span>
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="outline"
                      className={`h-7 text-xs border-border font-medium ${
                        pol.is_enabled ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
                      }`}
                      onClick={() => onTogglePolicy(pol.id, pol.is_enabled)}
                    >
                      {pol.is_enabled ? 'Enabled' : 'Disabled'}
                    </Button>
                  </div>
                </div>

                {evalItem?.matched_resources && evalItem.matched_resources.length > 0 && (
                  <div className="pt-2 border-t border-border/60">
                    <span className="text-[11px] font-medium text-muted-foreground block mb-1.5">
                      Sample Non-Compliant Resources:
                    </span>
                    <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                      {evalItem.matched_resources.slice(0, 3).map((r, idx) => (
                        <div key={idx} className="p-2 rounded border border-border/60 bg-muted/20 text-xs">
                          <div className="font-mono text-[11px] font-semibold text-foreground truncate">
                            {r.resource_id}
                          </div>
                          <div className="text-[11px] text-muted-foreground truncate">
                            {r.name} &bull; {r.metric}
                          </div>
                          <div className="text-[11px] text-foreground font-medium mt-0.5">
                            Recover +{formatCurrency(r.recoverable_savings, currency)}/mo
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </CardContent>
            </Card>
          )
        })}
      </div>
    </div>
  )
}

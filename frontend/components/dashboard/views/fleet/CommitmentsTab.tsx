'use client'

import React from 'react'
import { Check, Copy, Loader2, Sliders, TrendingUp } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard'
import { formatCurrency } from '@/lib/formatters'
import type { Currency } from '@/types/dashboard'
import type { CommitmentPortfolio } from './types'

interface CommitmentsTabProps {
  currency: Currency
  coverageTarget: number
  onCoverageTargetChange: (target: number) => void
  loadingPortfolio: boolean
  portfolio: CommitmentPortfolio | null
}

export function CommitmentsTab({
  currency,
  coverageTarget,
  onCoverageTargetChange,
  loadingPortfolio,
  portfolio,
}: CommitmentsTabProps) {
  const tfCopy = useCopyToClipboard()
  const cliCopy = useCopyToClipboard()

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 p-4 rounded-lg border border-border bg-card">
        <div>
          <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
            <TrendingUp className="size-4" /> Enterprise Savings Plans & RI Commitment Portfolio
          </h3>
          <p className="text-xs text-muted-foreground mt-0.5">
            Automated rate arbitrage for steady-state compute floor across AWS Organizations with zero downtime risk.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 text-xs">
            <Sliders className="size-3.5 text-muted-foreground" />
            <span className="text-muted-foreground">Target Coverage:</span>
            <span className="font-bold text-foreground">{Math.round(coverageTarget * 100)}%</span>
          </div>
          <input
            type="range"
            aria-label="Target commitment coverage"
            min="0.50"
            max="0.95"
            step="0.05"
            value={coverageTarget}
            onChange={(e) => onCoverageTargetChange(parseFloat(e.target.value))}
            className="w-32 accent-foreground cursor-pointer"
          />
        </div>
      </div>

      {loadingPortfolio ? (
        <div className="p-12 text-center">
          <Loader2 className="size-6 animate-spin mx-auto text-muted-foreground" />
          <p className="text-xs text-muted-foreground mt-2">Modeling commitment scenarios...</p>
        </div>
      ) : portfolio ? (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Card className="border-border bg-card">
              <CardContent className="p-4">
                <span className="text-xs text-muted-foreground">Steady-State Baseline</span>
                <div className="text-2xl font-bold mt-1 text-foreground">
                  {formatCurrency(portfolio.steady_state_monthly_compute, currency)}/mo
                </div>
                <span className="text-[11px] text-muted-foreground">24/7 minimum compute floor</span>
              </CardContent>
            </Card>

            <Card className="border-border bg-card">
              <CardContent className="p-4">
                <span className="text-xs text-muted-foreground">Hourly Commitment Target</span>
                <div className="text-2xl font-bold mt-1 text-foreground">
                  ${portfolio.recommended_hourly_commitment}/hr
                </div>
                <span className="text-[11px] text-muted-foreground">
                  At {Math.round(portfolio.coverage_target_ratio * 100)}% coverage
                </span>
              </CardContent>
            </Card>

            <Card className="border-border bg-card">
              <CardContent className="p-4">
                <span className="text-xs text-muted-foreground">Discounted Spend Share</span>
                <div className="text-2xl font-bold mt-1 text-foreground">
                  {formatCurrency(portfolio.covered_monthly_spend, currency)}/mo
                </div>
                <span className="text-[11px] text-muted-foreground">Protected against on-demand pricing</span>
              </CardContent>
            </Card>

            <Card className="border-border bg-card">
              <CardContent className="p-4">
                <span className="text-xs text-muted-foreground">On-Demand Risk Exposure</span>
                <div className="text-2xl font-bold mt-1 text-foreground">
                  {formatCurrency(portfolio.on_demand_exposed_monthly_spend, currency)}/mo
                </div>
                <span className="text-[11px] text-muted-foreground">Buffer for elasticity & scaling</span>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {portfolio.plans?.map((p) => (
              <Card
                key={p.plan_id}
                className={`border-border bg-card flex flex-col justify-between ${
                  p.recommended ? 'ring-1 ring-foreground' : ''
                }`}
              >
                <CardHeader className="p-4 pb-2">
                  <div className="flex items-center justify-between mb-1">
                    <Badge variant="outline" className="text-[10px] py-0 border-border uppercase">
                      {p.term}
                    </Badge>
                    {p.recommended && (
                      <Badge className="bg-foreground text-background text-[10px] py-0 font-medium">
                        Recommended
                      </Badge>
                    )}
                  </div>
                  <CardTitle className="text-sm font-semibold text-foreground">{p.name}</CardTitle>
                  <p className="text-xs text-muted-foreground mt-1">
                    Locks in a {Math.round(p.discount_rate * 100)}% effective discount rate.
                  </p>
                </CardHeader>
                <CardContent className="p-4 pt-2 space-y-3">
                  <div className="p-3 rounded border border-border bg-muted/20">
                    <div className="text-xs text-muted-foreground">Projected Annual Savings</div>
                    <div className="text-xl font-bold text-foreground mt-0.5">
                      {formatCurrency(p.annual_savings, currency)}/yr
                    </div>
                    <div className="text-xs text-muted-foreground mt-0.5">
                      {formatCurrency(p.monthly_savings, currency)}/mo net savings
                    </div>
                  </div>

                  <div className="space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Upfront Cost:</span>
                      <span className="font-semibold text-foreground">$0.00 (No Upfront)</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Break-Even Period:</span>
                      <span className="font-semibold text-foreground">Day 1 (Immediate ROI)</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Risk Classification:</span>
                      <span className="font-semibold text-foreground">{p.risk_level}</span>
                    </div>
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>

          <Card className="border-border bg-card">
            <CardHeader className="p-4 pb-2">
              <CardTitle className="text-sm font-semibold text-foreground">
                Infrastructure as Code (IaC) Execution Template
              </CardTitle>
              <p className="text-xs text-muted-foreground mt-0.5">
                Deploy via GitOps pipeline or execute via AWS CLI to activate savings.
              </p>
            </CardHeader>
            <CardContent className="p-4 pt-2 space-y-3">
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-mono font-medium text-foreground">terraform/commitments.tf</span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 text-[11px] border-border"
                    onClick={() => void tfCopy.copy(portfolio.iac_templates.terraform)}
                  >
                    {tfCopy.copied ? <Check className="size-3 mr-1" /> : <Copy className="size-3 mr-1" />}
                    {tfCopy.copied ? 'Copied' : 'Copy HCL'}
                  </Button>
                </div>
                <pre className="p-3 rounded bg-muted/40 border border-border text-[11px] font-mono text-foreground overflow-x-auto whitespace-pre">
                  {portfolio.iac_templates.terraform}
                </pre>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-mono font-medium text-foreground">AWS CLI Command</span>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-6 text-[11px] border-border"
                    onClick={() => void cliCopy.copy(portfolio.iac_templates.aws_cli)}
                  >
                    {cliCopy.copied ? <Check className="size-3 mr-1" /> : <Copy className="size-3 mr-1" />}
                    {cliCopy.copied ? 'Copied' : 'Copy CLI'}
                  </Button>
                </div>
                <pre className="p-3 rounded bg-muted/40 border border-border text-[11px] font-mono text-foreground overflow-x-auto whitespace-pre">
                  {portfolio.iac_templates.aws_cli}
                </pre>
              </div>
            </CardContent>
          </Card>
        </>
      ) : null}
    </div>
  )
}

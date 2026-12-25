'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  Copy,
  GitPullRequest,
  Loader2,
  Play,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { SectionTitle } from '@/components/dashboard'
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard'
import { createApiClient, isAbortError } from '@/lib/api-client'
import { formatCurrency } from '@/lib/formatters'
import type { Currency } from '@/types/dashboard'

interface GithubAppStatus {
  status?: string
  app_name?: string
  spike_threshold_usd?: number
  supported_providers?: string[]
}

interface PrAnalysisResult {
  check_run?: {
    conclusion?: string
    output?: {
      summary?: string
      text?: string
    }
  }
  analysis?: {
    monthly_cost_delta_usd?: number
  }
  comment_markdown?: string
}

interface CiCdGuardrailViewProps {
  currency?: Currency
  apiUrl: (path: string) => string
}

const PRESETS = [
  {
    label: 'Fleet Downsizing (Cost Reduction)',
    filePath: 'terraform/compute.tf',
    diff: `--- a/terraform/compute.tf\n+++ b/terraform/compute.tf\n@@ -14,3 +14,3 @@\n resource "aws_instance" "worker_fleet" {\n-  instance_type = "m5.2xlarge"\n+  instance_type = "t4g.small"\n   count         = 3\n }`,
  },
  {
    label: 'High-Spec GPU Spikes (> $500/mo Policy Breach)',
    filePath: 'terraform/ml_nodes.tf',
    diff: `--- a/terraform/ml_nodes.tf\n+++ b/terraform/ml_nodes.tf\n@@ -1,4 +1,8 @@\n+resource "aws_instance" "ai_cluster" {\n+  instance_type = "p4d.24xlarge"\n+  count         = 2\n+  ebs_block_device {\n+    volume_type = "io2"\n+    volume_size = 1000\n+    iops        = 50000\n+  }\n+}`,
  },
  {
    label: 'EBS gp2 to gp3 Storage Upgrade',
    filePath: 'terraform/storage.tf',
    diff: `--- a/terraform/storage.tf\n+++ b/terraform/storage.tf\n@@ -5,3 +5,3 @@\n resource "aws_ebs_volume" "primary_disk" {\n-  type = "gp2"\n+  type = "gp3"\n   size = 500\n }`,
  },
] as const

export function CiCdGuardrailView({ currency = 'USD', apiUrl }: CiCdGuardrailViewProps) {
  const client = useMemo(() => createApiClient(apiUrl), [apiUrl])
  const analyzeAbortRef = useRef<AbortController | null>(null)
  const webhookCopy = useCopyToClipboard()

  const [appStatus, setAppStatus] = useState<GithubAppStatus | null>(null)
  const [analyzing, setAnalyzing] = useState(false)
  const [filePath, setFilePath] = useState<string>(PRESETS[0].filePath)
  const [diffText, setDiffText] = useState<string>(PRESETS[0].diff)
  const [analysisResult, setAnalysisResult] = useState<PrAnalysisResult | null>(null)
  const [activePreset, setActivePreset] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    const fetchStatus = async () => {
      try {
        const data = await client.get<GithubAppStatus>('/api/v2/github/status', {
          signal: controller.signal,
        })
        if (!controller.signal.aborted) setAppStatus(data)
      } catch (err) {
        if (!isAbortError(err)) {
          console.error('Failed to fetch github app status:', err)
        }
      }
    }
    void fetchStatus()
    return () => {
      controller.abort()
      analyzeAbortRef.current?.abort()
    }
  }, [client])

  const handleAnalyze = async () => {
    analyzeAbortRef.current?.abort()
    const controller = new AbortController()
    analyzeAbortRef.current = controller

    setAnalyzing(true)
    setAnalysisResult(null)
    try {
      const data = await client.post<PrAnalysisResult>(
        '/api/v2/github/analyze-pr',
        {
          diff: diffText,
          file_path: filePath,
          currency,
          rate: 84.0,
          pull_number: 142,
        },
        { signal: controller.signal }
      )
      if (!controller.signal.aborted) setAnalysisResult(data)
    } catch (err) {
      if (!isAbortError(err)) {
        console.error('Diff analysis failed:', err)
      }
    } finally {
      if (!controller.signal.aborted) setAnalyzing(false)
    }
  }

  const selectPreset = (idx: number) => {
    setActivePreset(idx)
    const p = PRESETS[idx]
    setFilePath(p.filePath)
    setDiffText(p.diff)
    setAnalysisResult(null)
  }

  const webhookEndpoint = apiUrl('/api/v2/github/webhook')
  const checkStatus = analysisResult?.check_run?.conclusion || 'neutral'
  const monthlyDelta = analysisResult?.analysis?.monthly_cost_delta_usd ?? 0

  return (
    <>
      <SectionTitle
        eyebrow="FinOps Shift-Left CI/CD"
        title="Native GitHub App & PR Cost Guardrails"
        description="Automated cost impact diff analysis on Pull Requests before merging to prevent cloud bill shock."
        status={
          <Badge variant="outline" className="border-border bg-muted text-foreground">
            PR Policy Enforcement
          </Badge>
        }
      />

      <div className="mb-6 grid gap-6 lg:grid-cols-3">
        <Card className="border-border bg-card lg:col-span-1">
          <CardHeader>
            <div className="flex items-center justify-between">
              <CardTitle className="text-base flex items-center gap-2">
                <GitPullRequest className="size-4 text-foreground" aria-hidden="true" />
                GitHub App Status
              </CardTitle>
              <Badge variant="outline" className="border-border bg-muted text-foreground text-[11px]">
                {appStatus?.status === 'active' ? 'Active & Ready' : 'Configured'}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-xs">
            <div>
              <span className="text-muted-foreground block">Application Name</span>
              <span className="font-semibold text-foreground text-sm">
                {appStatus?.app_name || 'CloudPulse FinOps Guardrail'}
              </span>
            </div>
            <div>
              <span className="text-muted-foreground block">Cost Spike Guardrail Policy</span>
              <span className="font-semibold text-foreground">
                Block merge if PR spend delta &gt; ${appStatus?.spike_threshold_usd || 500}.00/mo
              </span>
            </div>
            <div>
              <span className="text-muted-foreground block">Supported CI/CD Engines</span>
              <div className="flex flex-wrap gap-1 mt-1">
                {(appStatus?.supported_providers || ['GitHub Actions', 'GitLab CI', 'Bitbucket']).map((p) => (
                  <Badge key={p} variant="outline" className="border-border text-[10px]">
                    {p}
                  </Badge>
                ))}
              </div>
            </div>
            <div className="pt-2 border-t border-border">
              <label htmlFor="cicd-webhook-url" className="text-muted-foreground block mb-1">
                GitHub Webhook URL
              </label>
              <div className="flex items-center gap-1.5">
                <Input
                  id="cicd-webhook-url"
                  readOnly
                  value={webhookEndpoint}
                  className="font-mono text-[11px] h-8 border-border bg-background text-foreground"
                />
                <Button
                  variant="outline"
                  size="sm"
                  aria-label="Copy GitHub webhook URL"
                  className="h-8 border-border px-2.5 shrink-0 hover:bg-muted"
                  onClick={() => void webhookCopy.copy(webhookEndpoint)}
                >
                  {webhookCopy.copied ? (
                    <Check className="size-3 text-foreground" aria-hidden="true" />
                  ) : (
                    <Copy className="size-3" aria-hidden="true" />
                  )}
                </Button>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card lg:col-span-2">
          <CardHeader>
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <CardTitle className="text-base font-semibold">Interactive PR Diff Simulator</CardTitle>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Test Terraform HCL or cloud diffs against FinOps budget policies in real time.
                </p>
              </div>
              <Button
                size="sm"
                className="bg-primary text-primary-foreground hover:opacity-90 font-medium text-xs"
                onClick={() => void handleAnalyze()}
                disabled={analyzing}
              >
                {analyzing ? (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="mr-1.5 size-3.5" aria-hidden="true" />
                )}
                Run Guardrail Analysis
              </Button>
            </div>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <span className="text-xs text-muted-foreground block mb-1.5">Select Test Scenarios:</span>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Diff test scenarios">
                {PRESETS.map((p, idx) => (
                  <Button
                    key={p.label}
                    type="button"
                    aria-pressed={activePreset === idx}
                    variant={activePreset === idx ? 'default' : 'outline'}
                    size="sm"
                    className={`text-xs h-7 ${
                      activePreset === idx
                        ? 'bg-primary text-primary-foreground font-semibold'
                        : 'border-border bg-background text-foreground hover:bg-muted'
                    }`}
                    onClick={() => selectPreset(idx)}
                  >
                    {p.label}
                  </Button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <div className="sm:col-span-2">
                <label htmlFor="cicd-file-path" className="text-xs text-muted-foreground block mb-1">
                  Target Infrastructure File Path
                </label>
                <Input
                  id="cicd-file-path"
                  value={filePath}
                  onChange={(e) => setFilePath(e.target.value)}
                  className="font-mono text-xs h-8 border-border bg-background text-foreground"
                />
              </div>
            </div>

            <div>
              <label htmlFor="cicd-diff-content" className="text-xs text-muted-foreground block mb-1">
                Git Diff / Terraform Plan Content
              </label>
              <textarea
                id="cicd-diff-content"
                value={diffText}
                onChange={(e) => setDiffText(e.target.value)}
                rows={7}
                className="w-full rounded-lg border border-border bg-background p-3 font-mono text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-foreground"
                placeholder="Paste git diff or Terraform HCL change here..."
              />
            </div>
          </CardContent>
        </Card>
      </div>

      {analysisResult && (
        <Card className="border-border bg-card mb-6">
          <CardHeader>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
              <CardTitle className="text-base flex items-center gap-2">
                <GitPullRequest className="size-4 text-foreground" aria-hidden="true" />
                Guardrail Evaluation &amp; GitHub PR Comment Preview
              </CardTitle>
              <Badge
                variant="outline"
                className="text-xs font-bold px-3 py-1 border-border bg-muted text-foreground"
              >
                CHECK-RUN: {checkStatus.toUpperCase()}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div
              role="status"
              aria-live="polite"
              className="p-4 rounded-lg border border-border bg-muted text-foreground text-xs flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3"
            >
              <div className="flex items-center gap-2">
                {checkStatus === 'failure' ? (
                  <ShieldAlert className="size-5 text-foreground shrink-0" aria-hidden="true" />
                ) : checkStatus === 'action_required' ? (
                  <AlertTriangle className="size-5 text-foreground shrink-0" aria-hidden="true" />
                ) : (
                  <ShieldCheck className="size-5 text-foreground shrink-0" aria-hidden="true" />
                )}
                <div>
                  <div className="font-semibold text-sm">
                    {checkStatus === 'failure'
                      ? 'Merge Blocked: Cost Increase Breaches $500/mo FinOps Policy'
                      : checkStatus === 'action_required'
                      ? 'Warning: PR introduces moderate cost increase'
                      : 'FinOps Guardrail Passed: PR reduces infrastructure spend or maintains budget'}
                  </div>
                  <div className="text-[11px] text-muted-foreground mt-0.5">
                    {analysisResult.check_run?.output?.summary || 'Evaluated against organization FinOps baseline'}
                  </div>
                </div>
              </div>
              <div className="text-left sm:text-right shrink-0 font-mono pt-1 sm:pt-0 border-t sm:border-t-0 border-border">
                <div className="text-xs text-muted-foreground">Monthly Net Delta</div>
                <div className="text-base font-bold text-foreground">
                  {monthlyDelta > 0
                    ? `+${formatCurrency(monthlyDelta, currency)}`
                    : formatCurrency(monthlyDelta, currency)}
                  /mo
                </div>
              </div>
            </div>

            <div>
              <span className="text-xs text-muted-foreground block mb-2 font-medium">
                Rendered GitHub PR Bot Comment:
              </span>
              <pre className="max-h-80 overflow-auto rounded-lg border border-border bg-background p-4 font-mono text-xs text-foreground whitespace-pre-wrap">
                {analysisResult.comment_markdown || analysisResult.check_run?.output?.text}
              </pre>
            </div>
          </CardContent>
        </Card>
      )}
    </>
  )
}

export default CiCdGuardrailView

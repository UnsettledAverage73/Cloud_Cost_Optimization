'use client';

import React, { useState } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  AlertTriangle,
  Play,
  RotateCcw,
  CheckCircle2,
  XCircle,
  Clock,
  DollarSign,
  Layers,
  Terminal,
  Loader2,
  Sparkles,
  ExternalLink,
  ChevronRight,
  RefreshCw,
  PowerOff
} from 'lucide-react';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useOptimisticToast } from '@/components/ui/optimistic-toast';

export interface SandboxSimulateModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  resourceId: string;
  resourceName?: string;
  instanceType?: string;
  apiUrl: (path: string) => string;
  onSuccess?: () => void;
}

export function SandboxSimulateModal({
  open,
  onOpenChange,
  resourceId,
  resourceName,
  instanceType,
  apiUrl,
  onSuccess,
}: SandboxSimulateModalProps) {
  const { toast } = useOptimisticToast();
  const [loading, setLoading] = useState(false);
  const [executing, setExecuting] = useState(false);
  const [rollingBack, setRollingBack] = useState(false);
  const [forceOverride, setForceOverride] = useState(false);
  const [receipt, setReceipt] = useState<any | null>(null);
  const [executionResult, setExecutionResult] = useState<any | null>(null);
  const [activeTab, setActiveTab] = useState<'verifications' | 'recipe' | 'execution'>('verifications');

  // Trigger simulation whenever modal opens or forceOverride changes
  const runSimulation = async (allowForce: boolean = forceOverride) => {
    if (!resourceId) return;
    setLoading(true);
    setReceipt(null);
    setExecutionResult(null);

    try {
      const res = await fetch(apiUrl('/api/v2/remediation/sandbox-simulate'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resource_id: resourceId,
          action: 'stop_instance',
          allow_force: allowForce,
        }),
      });

      if (!res.ok) {
        throw new Error(`Simulation request failed with HTTP ${res.status}`);
      }

      const data = await res.json();
      setReceipt(data);
      if (data.can_execute) {
        setActiveTab('verifications');
      }
    } catch (err: any) {
      toast({
        title: 'Simulation Failed',
        description: err.message || 'Unable to connect to pre-execution sandbox.',
        type: 'error',
      });
    } finally {
      setLoading(false);
    }
  };

  // Run on first open
  React.useEffect(() => {
    if (open && resourceId) {
      runSimulation(false);
    } else {
      setReceipt(null);
      setExecutionResult(null);
      setForceOverride(false);
    }
  }, [open, resourceId]);

  const handleExecute = async () => {
    if (!receipt || !receipt.simulation_id) return;
    setExecuting(true);

    try {
      const res = await fetch(apiUrl('/api/v2/remediation/execute-action'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          simulation_id: receipt.simulation_id,
          resource_id: resourceId,
          action: 'stop_instance',
          allow_force: forceOverride,
          canary_timeout_minutes: 60,
        }),
      });

      const data = await res.json();
      if (!res.ok || data.status === 'blocked_guardrails' || data.status === 'failed') {
        throw new Error(data.error || 'Execution blocked by guardrails or API failure.');
      }

      setExecutionResult(data);
      setActiveTab('execution');
      toast({
        title: 'Shutdown Executed in Canary Sandbox',
        description: `Instance ${resourceId} stopped safely. 60-min watchdog active.`,
        type: 'success',
      });
      if (onSuccess) onSuccess();
    } catch (err: any) {
      toast({
        title: 'Execution Error',
        description: err.message || 'Failed to dispatch cloud action.',
        type: 'error',
      });
    } finally {
      setExecuting(false);
    }
  };

  const handleRollback = async () => {
    setRollingBack(true);
    try {
      const res = await fetch(apiUrl('/api/v2/remediation/rollback'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          resource_id: resourceId,
          reason: 'Manual operator rollback from CloudPulse Sandbox modal',
        }),
      });

      const data = await res.json();
      if (!res.ok || data.status === 'error') {
        throw new Error(data.message || 'Rollback failed');
      }

      toast({
        title: 'Instant Rollback Triggered',
        description: `Instance ${resourceId} recovered to previous running state.`,
        type: 'success',
      });
      setExecutionResult(null);
      runSimulation(forceOverride);
    } catch (err: any) {
      toast({
        title: 'Rollback Failed',
        description: err.message || 'Failed to rollback instance state.',
        type: 'error',
      });
    } finally {
      setRollingBack(false);
    }
  };

  const riskAssessment = receipt?.risk_assessment || {};
  const verifications = receipt?.safety_verifications || {};
  const financial = receipt?.financial_impact || {};
  const recipe = receipt?.atomic_recipe || [];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl lg:max-w-4xl w-[95vw] max-h-[88vh] flex flex-col p-0 gap-0 border border-border bg-card text-foreground shadow-2xl overflow-hidden">
        {/* HEADER */}
        <DialogHeader className="p-6 pr-12 pb-4 border-b border-border shrink-0 bg-muted/20">
          <div className="flex items-center justify-between gap-4">
            <div className="flex items-center gap-3">
              <div className="flex size-10 items-center justify-center rounded-xl bg-rose-500/10 text-rose-600 dark:text-rose-400 ring-1 ring-rose-500/20">
                <PowerOff className="size-5" />
              </div>
              <div>
                <DialogTitle className="text-lg font-bold flex items-center gap-2">
                  <span>Pre-Execution Sandbox: Direct Server Stop</span>
                  {receipt && (
                    <Badge
                      variant="outline"
                      className={`text-[10px] font-mono uppercase tracking-wider ${
                        receipt.can_execute
                          ? 'border-emerald-500/30 text-emerald-700 dark:text-emerald-300 bg-emerald-500/10'
                          : 'border-rose-500/30 text-rose-700 dark:text-rose-300 bg-rose-500/10'
                      }`}
                    >
                      {receipt.pre_execution_status}
                    </Badge>
                  )}
                </DialogTitle>
                <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                  5-Layer safety verification, financial impact modeling, and automated canary SLA protection.
                </DialogDescription>
              </div>
            </div>

            <Button
              variant="outline"
              size="sm"
              disabled={loading}
              onClick={() => runSimulation(forceOverride)}
              className="h-8 text-xs border-border bg-card hover:bg-muted"
            >
              <RefreshCw className={`size-3.5 mr-1.5 ${loading ? 'animate-spin' : ''}`} />
              Re-simulate
            </Button>
          </div>
        </DialogHeader>

        {/* BODY */}
        {loading ? (
          <div className="flex flex-col items-center justify-center py-20 gap-3 flex-1">
            <Loader2 className="size-8 animate-spin text-sky-600 dark:text-sky-400" />
            <span className="text-xs text-muted-foreground font-medium">
              Running 5-layer non-destructive sandbox simulation against {resourceId}...
            </span>
          </div>
        ) : receipt ? (
          <div className="overflow-y-auto px-6 py-4 space-y-4 flex-1">
            {/* TARGET & FINANCIAL BANNER */}
            <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
              <div className="rounded-xl border border-border bg-muted/40 p-3 shadow-xs">
                <span className="text-[11px] font-medium text-muted-foreground">Target Instance</span>
                <div className="mt-1 font-mono text-xs font-semibold text-foreground truncate">
                  {resourceId}
                </div>
                <div className="text-[10px] text-muted-foreground truncate">
                  {resourceName || receipt.target?.name || 'EC2 Instance'} ({instanceType || receipt.target?.instance_type || 't3.medium'})
                </div>
              </div>

              <div className="rounded-xl border border-border bg-muted/40 p-3 shadow-xs">
                <span className="text-[11px] font-medium text-muted-foreground">Projected Net Savings</span>
                <div className="mt-1 font-mono text-sm font-bold text-emerald-700 dark:text-emerald-300">
                  +${financial.net_monthly_savings_usd ?? 0}/mo
                </div>
                <div className="text-[10px] text-muted-foreground">
                  ${financial.projected_annual_savings_usd ?? 0} annual reduction
                </div>
              </div>

              <div className="rounded-xl border border-border bg-muted/40 p-3 shadow-xs">
                <span className="text-[11px] font-medium text-muted-foreground">Risk Score</span>
                <div className="mt-1 flex items-center gap-2">
                  <span className={`text-sm font-bold font-mono ${
                    riskAssessment.risk_level === 'LOW'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : riskAssessment.risk_level === 'MEDIUM'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-rose-600 dark:text-rose-400'
                  }`}>
                    {riskAssessment.risk_score}/100 ({riskAssessment.risk_level})
                  </span>
                </div>
                <div className="text-[10px] text-muted-foreground">
                  Canary SLA: {receipt.canary_window_minutes} mins
                </div>
              </div>

              <div className="rounded-xl border border-border bg-muted/40 p-3 shadow-xs">
                <span className="text-[11px] font-medium text-muted-foreground">Sim ID</span>
                <div className="mt-1 font-mono text-xs text-sky-600 dark:text-sky-400 truncate">
                  {receipt.simulation_id}
                </div>
                <div className="text-[10px] text-muted-foreground">
                  DryRun Mode: {receipt.dry_run ? 'Active' : 'Live'}
                </div>
              </div>
            </div>

            {/* BLOCK / GUARDRAIL WARNING IF ANY */}
            {!receipt.can_execute && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-500/10 p-3.5 space-y-2">
                <div className="flex items-center gap-2 font-semibold text-rose-700 dark:text-rose-300 text-xs">
                  <ShieldAlert className="size-4 shrink-0 text-rose-600 dark:text-rose-400" />
                  <span>Execution Guardrail Triggered</span>
                </div>
                <p className="text-xs text-rose-800 dark:text-rose-200 leading-relaxed">
                  {riskAssessment.guardrail_note || 'This server failed one or more strict pre-flight safety policies.'}
                </p>
                <div className="pt-1 flex items-center gap-2">
                  <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer font-medium">
                    <input
                      type="checkbox"
                      checked={forceOverride}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setForceOverride(checked);
                        runSimulation(checked);
                      }}
                      className="rounded accent-rose-600 size-3.5"
                    />
                    <span>Acknowledge risks and enable `--force` override</span>
                  </label>
                </div>
              </div>
            )}

            {/* TAB NAV */}
            <div className="flex border-b border-border gap-4 text-xs font-medium">
              <button
                onClick={() => setActiveTab('verifications')}
                className={`pb-2 border-b-2 transition-colors ${
                  activeTab === 'verifications'
                    ? 'border-sky-600 text-sky-600 dark:text-sky-400 font-semibold'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                5-Layer Pre-Flight Checks ({Object.keys(verifications).length})
              </button>
              <button
                onClick={() => setActiveTab('recipe')}
                className={`pb-2 border-b-2 transition-colors ${
                  activeTab === 'recipe'
                    ? 'border-sky-600 text-sky-600 dark:text-sky-400 font-semibold'
                    : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                Atomic Execution Recipe ({recipe.length} Steps)
              </button>
              {executionResult && (
                <button
                  onClick={() => setActiveTab('execution')}
                  className={`pb-2 border-b-2 transition-colors ${
                    activeTab === 'execution'
                      ? 'border-emerald-600 text-emerald-600 dark:text-emerald-400 font-semibold'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  }`}
                >
                  Live Canary Watchdog
                </button>
              )}
            </div>

            {/* TAB 1: 5-LAYER VERIFICATIONS */}
            {activeTab === 'verifications' && (
              <div className="space-y-2">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {Object.entries(verifications).map(([key, check]: [string, any]) => {
                    const passed = check.passed;
                    return (
                      <div
                        key={key}
                        className={`rounded-lg border p-3 flex items-start gap-2.5 text-xs transition-colors ${
                          passed
                            ? 'border-emerald-500/20 bg-emerald-500/5'
                            : 'border-rose-500/30 bg-rose-500/5'
                        }`}
                      >
                        {passed ? (
                          <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400 mt-0.5" />
                        ) : (
                          <XCircle className="size-4 shrink-0 text-rose-600 dark:text-rose-400 mt-0.5" />
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-foreground capitalize">
                              {key.replace(/_/g, ' ')}
                            </span>
                            <Badge
                              variant="outline"
                              className={`text-[9px] px-1.5 py-0 ${
                                passed
                                  ? 'border-emerald-500/30 text-emerald-700 dark:text-emerald-400'
                                  : 'border-rose-500/30 text-rose-700 dark:text-rose-400'
                              }`}
                            >
                              {passed ? 'PASSED' : 'BLOCKED'}
                            </Badge>
                          </div>
                          <p className="text-[11px] text-muted-foreground mt-0.5">
                            {check.details || check.status}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* TAB 2: ATOMIC RECIPE */}
            {activeTab === 'recipe' && (
              <div className="space-y-2.5">
                <div className="rounded-xl border border-border bg-muted/20 p-3 space-y-2">
                  <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                    <Layers className="size-3.5 text-sky-600 dark:text-sky-400" />
                    <span>Point-in-Time Atomic Safety Plan</span>
                  </div>
                  <div className="space-y-2">
                    {recipe.map((step: any, idx: number) => (
                      <div key={idx} className="flex items-start gap-2.5 text-xs">
                        <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-sky-500/10 text-sky-600 dark:text-sky-400 text-[10px] font-bold font-mono">
                          {idx + 1}
                        </span>
                        <div className="flex-1">
                          <span className="font-medium text-foreground">{step.action}: </span>
                          <span className="text-muted-foreground">{step.description}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 3: EXECUTION / CANARY RESULT */}
            {activeTab === 'execution' && executionResult && (
              <div className="space-y-3">
                <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4 space-y-2">
                  <div className="flex items-center gap-2 font-bold text-emerald-800 dark:text-emerald-300 text-sm">
                    <CheckCircle2 className="size-5 text-emerald-600 dark:text-emerald-400" />
                    <span>Server Successfully Stopped (Simulated & Dispatched)</span>
                  </div>
                  <p className="text-xs text-emerald-800/90 dark:text-emerald-200">
                    Audit ledger entry #{executionResult.execution_id} created. The 60-minute canary SLA watchdog is currently polling post-action metrics.
                  </p>
                  <div className="pt-2 flex flex-wrap gap-2 text-xs font-mono">
                    <Badge variant="outline" className="border-emerald-500/30 bg-card text-foreground">
                      Execution ID: {executionResult.execution_id}
                    </Badge>
                    <Badge variant="outline" className="border-emerald-500/30 bg-card text-foreground">
                      Canary Watchdog: Active (60m)
                    </Badge>
                  </div>
                </div>

                <div className="flex justify-between items-center p-3 rounded-lg border border-border bg-muted/30">
                  <div>
                    <span className="text-xs font-semibold text-foreground">Need to revert immediately?</span>
                    <p className="text-[11px] text-muted-foreground">Trigger 1-click zero-downtime recovery back to original running state.</p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={rollingBack}
                    onClick={handleRollback}
                    className="border-amber-500/40 text-amber-700 dark:text-amber-400 bg-amber-500/10 hover:bg-amber-500/20"
                  >
                    {rollingBack ? <Loader2 className="size-3.5 mr-1.5 animate-spin" /> : <RotateCcw className="size-3.5 mr-1.5" />}
                    Instant Rollback
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : null}

        {/* FOOTER */}
        <div className="px-6 py-3.5 border-t border-border bg-muted/20 shrink-0 flex items-center justify-between">
          <div className="text-[11px] text-muted-foreground flex items-center gap-1.5">
            <Sparkles className="size-3 text-sky-600 dark:text-sky-400" />
            <span>DryRun sandbox verifies AWS permissions & dependencies without downtime.</span>
          </div>

          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => onOpenChange(false)}>
              Close
            </Button>
            {receipt?.can_execute && !executionResult && (
              <Button
                size="sm"
                disabled={executing || loading}
                onClick={handleExecute}
                className="bg-rose-600 text-white hover:bg-rose-500 font-semibold shadow-xs"
              >
                {executing ? (
                  <>
                    <Loader2 className="size-3.5 mr-1.5 animate-spin" />
                    Executing...
                  </>
                ) : (
                  <>
                    <PowerOff className="size-3.5 mr-1.5" />
                    Confirm & Stop Server
                  </>
                )}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
export default SandboxSimulateModal;

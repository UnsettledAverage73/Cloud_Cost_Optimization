'use client'

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Loader2,
  RefreshCw,
  Server,
  ShieldCheck,
  Terminal,
  Trash2,
  Wrench,
  Zap,
} from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard'
import { createApiClient, isAbortError } from '@/lib/api-client'
import { getApiBase } from '@/lib/formatters'

interface AgentDeploymentModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  apiUrl?: (path: string) => string
  activeInstanceId?: string
}

interface FleetAgentHost {
  instance_id?: string
  cpu_percent?: number
  mem_percent?: number
  disk_percent?: number
  status?: string
  last_heartbeat?: string
}

interface FleetStatusResponse {
  active_hosts?: FleetAgentHost[]
  agents?: FleetAgentHost[]
  total_active?: number
}

interface SsmDeployResult {
  status?: string
  message?: string
  ssh_fallback?: string
}

interface AttachRoleResult {
  success: boolean
  message: string
}

export function AgentDeploymentModal({
  open,
  onOpenChange,
  apiUrl,
  activeInstanceId = '',
}: AgentDeploymentModalProps) {
  const client = useMemo(() => createApiClient(apiUrl), [apiUrl])
  const statusAbortRef = useRef<AbortController | null>(null)
  const copyHelper = useCopyToClipboard(2500)

  const [copiedKey, setCopiedKey] = useState<string | null>(null)
  const [userConsent, setUserConsent] = useState(true)
  const [ssmDeploying, setSsmDeploying] = useState(false)
  const [ssmResult, setSsmResult] = useState<SsmDeployResult | null>(null)
  const [attachingRole, setAttachingRole] = useState(false)
  const [attachResult, setAttachResult] = useState<AttachRoleResult | null>(null)
  const [fleetStatus, setFleetStatus] = useState<FleetStatusResponse | null>(null)
  const [loadingStatus, setLoadingStatus] = useState(false)

  const resolvedApiBase = (apiUrl ? apiUrl('') : getApiBase()).replace(/\/+$/, '')
  const backendBase =
    resolvedApiBase || (typeof window !== 'undefined' ? window.location.origin : '')

  const linuxInstallCmd = `curl -fsSL "${backendBase}/api/v2/agent/install-script?os=linux" | sudo bash`
  const windowsInstallCmd = `irm "${backendBase}/api/v2/agent/install-script?os=windows" | iex`
  const uninstallCmd =
    'sudo systemctl stop cloudpulse-agent && sudo rm -rf /opt/cloudpulse-agent /etc/systemd/system/cloudpulse-agent.service && sudo systemctl daemon-reload'
  const userDataSnippet = `#!/bin/bash\n${linuxInstallCmd}`

  const copyCommand = async (text: string, keyName: string) => {
    setCopiedKey(keyName)
    await copyHelper.copy(text)
  }

  const fetchStatus = useCallback(async () => {
    statusAbortRef.current?.abort()
    const controller = new AbortController()
    statusAbortRef.current = controller

    setLoadingStatus(true)
    try {
      const data = await client.get<FleetStatusResponse>('/api/v2/agent/fleet-status', {
        signal: controller.signal,
      })
      if (!controller.signal.aborted) setFleetStatus(data)
    } catch (err) {
      if (!isAbortError(err)) {
        setFleetStatus(null)
      }
    } finally {
      if (!controller.signal.aborted) setLoadingStatus(false)
    }
  }, [client])

  useEffect(() => {
    if (open) {
      void fetchStatus()
    }
    return () => {
      statusAbortRef.current?.abort()
    }
  }, [open, fetchStatus])

  const activeHost = useMemo(() => {
    const list = fleetStatus?.active_hosts || fleetStatus?.agents || []
    if (!Array.isArray(list) || list.length === 0) return null
    if (!activeInstanceId) return null
    return list.find((h) => h.instance_id === activeInstanceId) || null
  }, [fleetStatus, activeInstanceId])

  const handleAttachSsmRole = async () => {
    setAttachingRole(true)
    setAttachResult(null)
    try {
      const data = await client.post<{ success?: boolean; status?: string; message?: string }>(
        '/api/v2/agent/attach-ssm-role',
        { instance_id: activeInstanceId }
      )
      setAttachResult({
        success: data.success ?? data.status !== 'error',
        message: data.message || 'IAM role operation completed.',
      })
    } catch (err) {
      setAttachResult({
        success: false,
        message:
          err instanceof Error ? err.message : 'Could not connect to backend to attach IAM role.',
      })
    } finally {
      setAttachingRole(false)
    }
  }

  const handleSsmDeploy = async () => {
    setSsmDeploying(true)
    setSsmResult(null)
    try {
      const data = await client.post<SsmDeployResult>('/api/v2/agent/deploy-ssm', {
        instance_ids: [activeInstanceId],
        interval: 2,
        backend_url: backendBase,
      })
      setSsmResult(data)
      void fetchStatus()
    } catch (err) {
      setSsmResult({
        status: 'error',
        message:
          err instanceof Error ? err.message : 'Could not connect to backend for SSM dispatch.',
      })
    } finally {
      setSsmDeploying(false)
    }
  }

  const showSsmFallback =
    ssmResult &&
    (ssmResult.status === 'ssm_fallback' ||
      ssmResult.status === 'error' ||
      Boolean(ssmResult.message?.includes('InvalidInstanceId')))

  const sshFallbackCmd =
    ssmResult?.ssh_fallback ||
    `ssh -i <your-key>.pem ubuntu@<instance-ip> "${linuxInstallCmd}"`

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl lg:max-w-4xl w-[95vw] border-border bg-background text-foreground shadow-2xl p-0 overflow-hidden max-h-[90vh] flex flex-col">
        <DialogHeader className="border-b border-border bg-card p-5 text-left">
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-foreground">
              <Zap className="size-5" aria-hidden="true" />
            </div>
            <div>
              <DialogTitle className="text-base font-bold text-foreground flex flex-wrap items-center gap-2">
                Real-Time Telemetry &amp; Agent Hub
                <Badge variant="outline" className="border-border bg-muted text-foreground text-[10px] font-mono">
                  In-Guest Collector
                </Badge>
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                Deploy the lightweight in-guest collector for real CPU, memory, and root disk metrics.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="overflow-y-auto p-5 space-y-5 flex-1">
          {/* Consent & Privacy Guarantee */}
          <div className="rounded-lg border border-border bg-muted/30 p-3.5 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="size-4 text-foreground mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <div className="text-xs font-semibold text-foreground flex flex-wrap items-center gap-1.5">
                    User Consent &amp; Privacy Guarantee
                    <span className="text-[10px] font-mono font-normal text-foreground bg-muted px-1.5 py-0.5 rounded border border-border">
                      Hardware-Only
                    </span>
                  </div>
                  <p className="text-[11px] text-muted-foreground mt-0.5 leading-relaxed">
                    CloudPulse collects only low-level kernel counters (
                    <code className="font-mono text-foreground">/proc/stat</code>,{' '}
                    <code className="font-mono text-foreground">/proc/meminfo</code>
                    ). Zero customer code, files, or environment variables are ever read or transmitted.
                  </p>
                </div>
              </div>

              <button
                type="button"
                role="switch"
                aria-checked={userConsent}
                aria-label="Allow hardware-only telemetry collection"
                onClick={() => setUserConsent(!userConsent)}
                className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${
                  userConsent ? 'bg-primary' : 'bg-muted-foreground/40'
                }`}
              >
                <span
                  aria-hidden="true"
                  className={`pointer-events-none inline-block size-4 transform rounded-full bg-background shadow transition duration-200 ${
                    userConsent ? 'translate-x-4' : 'translate-x-0'
                  }`}
                />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-2 border-t border-border text-[10px] text-muted-foreground">
              <div className="flex items-center gap-1">
                <Check className="size-3 text-foreground shrink-0" aria-hidden="true" />
                <span>Memory: &lt; 15 MB RAM</span>
              </div>
              <div className="flex items-center gap-1">
                <Check className="size-3 text-foreground shrink-0" aria-hidden="true" />
                <span>CPU: &lt; 0.05% vCPU</span>
              </div>
              <div className="flex items-center gap-1">
                <Check className="size-3 text-foreground shrink-0" aria-hidden="true" />
                <span>Revocable anytime</span>
              </div>
            </div>
          </div>

          {/* Target Instance Live Heartbeat Status */}
          <div className="rounded-lg border border-border bg-card p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <Server className="size-4 text-foreground" aria-hidden="true" />
                <span className="text-xs font-semibold text-foreground">Target EC2 Instance</span>
                <span className="font-mono text-xs text-muted-foreground">
                  {activeInstanceId || 'Not selected'}
                </span>
              </div>
              <Badge
                variant="outline"
                className={
                  activeHost
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[10px] font-mono'
                    : 'border-border bg-muted text-muted-foreground text-[10px] font-mono'
                }
              >
                {activeHost ? 'AGENT HEARTBEAT ACTIVE' : 'NO IN-GUEST HEARTBEAT'}
              </Badge>
            </div>

            <div className="grid grid-cols-3 gap-2 rounded-lg bg-muted/40 p-2.5 border border-border text-center text-xs">
              <div>
                <div className="text-[10px] text-muted-foreground uppercase tracking-wider">In-Guest CPU</div>
                <div className="font-mono font-bold text-foreground text-sm mt-0.5">
                  {typeof activeHost?.cpu_percent === 'number'
                    ? `${activeHost.cpu_percent.toFixed(1)}%`
                    : '—'}
                </div>
                <div className="text-[10px] text-muted-foreground">
                  {activeHost ? 'Reported by agent' : 'Awaiting agent'}
                </div>
              </div>
              <div className="border-x border-border">
                <div className="text-[10px] text-muted-foreground uppercase tracking-wider">RAM Used</div>
                <div className="font-mono font-bold text-foreground text-sm mt-0.5">
                  {typeof activeHost?.mem_percent === 'number'
                    ? `${activeHost.mem_percent.toFixed(1)}%`
                    : '—'}
                </div>
                <div className="text-[10px] text-muted-foreground">
                  {activeHost ? 'Kernel /proc/meminfo' : 'Awaiting agent'}
                </div>
              </div>
              <div>
                <div className="text-[10px] text-muted-foreground uppercase tracking-wider">Root Disk</div>
                <div className="font-mono font-bold text-foreground text-sm mt-0.5">
                  {typeof activeHost?.disk_percent === 'number'
                    ? `${activeHost.disk_percent.toFixed(1)}%`
                    : '—'}
                </div>
                <div className="text-[10px] text-muted-foreground">
                  {activeHost ? 'Root volume /' : 'Awaiting agent'}
                </div>
              </div>
            </div>
          </div>

          {/* Installation Methods */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold text-foreground">Installation Methods</h2>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => void fetchStatus()}
                disabled={loadingStatus}
                className="h-6 px-2 text-[10px] text-muted-foreground hover:text-foreground"
              >
                <RefreshCw
                  className={`size-3 mr-1 ${loadingStatus ? 'animate-spin' : ''}`}
                  aria-hidden="true"
                />
                Refresh Status
              </Button>
            </div>

            <Tabs defaultValue="automated" className="w-full">
              <TabsList className="grid w-full grid-cols-2 sm:grid-cols-4 bg-muted border border-border p-0.5 h-auto">
                <TabsTrigger value="automated" className="text-[11px] font-medium">
                  1-Click SSM
                </TabsTrigger>
                <TabsTrigger value="linux" className="text-[11px] font-medium">
                  Linux / Mac
                </TabsTrigger>
                <TabsTrigger value="windows" className="text-[11px] font-medium">
                  Windows
                </TabsTrigger>
                <TabsTrigger value="userdata" className="text-[11px] font-medium">
                  UserData
                </TabsTrigger>
              </TabsList>

              <TabsContent value="automated" className="mt-3 space-y-3">
                <div className="rounded-lg border border-border bg-card p-3.5 space-y-3">
                  <div>
                    <h3 className="text-xs font-semibold text-foreground">
                      AWS Systems Manager Fleet Auto-Deploy
                    </h3>
                    <p className="text-[11px] text-muted-foreground mt-0.5">
                      Installs and enables the agent across your EC2 instances via SSM without requiring SSH keys.
                    </p>
                  </div>

                  <Button
                    onClick={() => void handleSsmDeploy()}
                    disabled={ssmDeploying || !userConsent || !activeInstanceId}
                    className="w-full h-9 bg-primary text-primary-foreground hover:opacity-90 font-semibold text-xs"
                  >
                    {ssmDeploying ? (
                      <>
                        <Loader2 className="size-3.5 mr-2 animate-spin" aria-hidden="true" />
                        Dispatching AWS-RunShellScript via SSM...
                      </>
                    ) : (
                      <>
                        <Zap className="size-3.5 mr-2" aria-hidden="true" />
                        Auto-Deploy Agent to {activeInstanceId || 'instance'} via SSM
                      </>
                    )}
                  </Button>

                  {ssmResult && ssmResult.status === 'dispatched' && (
                    <div
                      role="status"
                      className="p-3 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 text-xs flex items-center gap-2"
                    >
                      <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                      <span>{ssmResult.message}</span>
                    </div>
                  )}

                  {showSsmFallback && (
                    <div
                      role="alert"
                      className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 space-y-3"
                    >
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle
                          className="size-4 text-amber-800 dark:text-amber-300 shrink-0 mt-0.5"
                          aria-hidden="true"
                        />
                        <div>
                          <div className="text-xs font-semibold text-amber-900 dark:text-amber-200 flex flex-wrap items-center gap-2">
                            SSM Prerequisite Required
                            <Badge
                              variant="outline"
                              className="border-amber-500/40 text-amber-900 dark:text-amber-200 text-[10px]"
                            >
                              {ssmResult?.status || 'error'}
                            </Badge>
                          </div>
                          <p className="text-[11px] text-amber-900 dark:text-amber-200 mt-1 leading-relaxed">
                            {ssmResult?.message ||
                              'AWS Systems Manager requires AmazonSSMManagedInstanceCore attached to the EC2 instance profile.'}
                          </p>
                        </div>
                      </div>

                      <div className="rounded-lg border border-border bg-card p-3 space-y-2">
                        <div className="flex items-center justify-between">
                          <span className="text-xs font-medium text-foreground flex items-center gap-1.5">
                            <Wrench className="size-3.5 text-foreground" aria-hidden="true" />
                            Option 1: Attach IAM Role
                          </span>
                        </div>
                        <Button
                          size="sm"
                          disabled={attachingRole}
                          onClick={() => void handleAttachSsmRole()}
                          className="w-full h-8 text-xs bg-primary text-primary-foreground hover:opacity-90 font-semibold"
                        >
                          {attachingRole ? (
                            <>
                              <Loader2 className="size-3.5 mr-2 animate-spin" aria-hidden="true" />
                              Attaching IAM Role...
                            </>
                          ) : (
                            <>
                              <Zap className="size-3.5 mr-2" aria-hidden="true" />
                              Auto-Attach IAM Role to {activeInstanceId}
                            </>
                          )}
                        </Button>
                        {attachResult && (
                          <div
                            role="status"
                            className={`p-2 rounded text-[11px] border ${
                              attachResult.success
                                ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                                : 'border-red-500/30 bg-red-500/10 text-red-800 dark:text-red-300'
                            }`}
                          >
                            {attachResult.message}
                          </div>
                        )}
                      </div>

                      <div className="rounded-lg border border-border bg-card p-3 space-y-2">
                        <span className="text-xs font-medium text-foreground flex items-center gap-1.5">
                          <Terminal className="size-3.5 text-foreground" aria-hidden="true" />
                          Option 2: Direct SSH Command
                        </span>
                        <div className="rounded bg-muted p-2 font-mono text-[10px] text-foreground border border-border break-all select-all">
                          {sshFallbackCmd}
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-[10px] text-muted-foreground">
                            Run <code className="font-mono text-foreground">chmod 400 key.pem</code> before connecting.
                          </span>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs border-border"
                            onClick={() => void copyCommand(sshFallbackCmd, 'ssh_fallback')}
                          >
                            {copyHelper.copied && copiedKey === 'ssh_fallback' ? (
                              <>
                                <Check className="size-3 mr-1" aria-hidden="true" />
                                Copied
                              </>
                            ) : (
                              <>
                                <Copy className="size-3 mr-1" aria-hidden="true" />
                                Copy SSH Command
                              </>
                            )}
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </TabsContent>

              <TabsContent value="linux" className="mt-3 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>Run this single command on your Linux EC2 instance:</span>
                  <span className="text-[10px]">Ubuntu / RHEL / Amazon Linux</span>
                </div>
                <div className="rounded-lg border border-border bg-zinc-950 p-3 font-mono text-[11px] text-zinc-100 break-all select-all">
                  {linuxInstallCmd}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void copyCommand(linuxInstallCmd, 'linux')}
                  className="w-full h-8 border-border text-xs"
                >
                  {copyHelper.copied && copiedKey === 'linux' ? (
                    <>
                      <Check className="size-3.5 mr-1.5" aria-hidden="true" />
                      Copied Command
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5 mr-1.5" aria-hidden="true" />
                      Copy 1-Line Command
                    </>
                  )}
                </Button>
              </TabsContent>

              <TabsContent value="windows" className="mt-3 space-y-2">
                <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                  <span>Run in Windows PowerShell (Administrator):</span>
                  <span className="text-[10px]">Windows Server / Windows 10/11</span>
                </div>
                <div className="rounded-lg border border-border bg-zinc-950 p-3 font-mono text-[11px] text-zinc-100 break-all select-all">
                  {windowsInstallCmd}
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void copyCommand(windowsInstallCmd, 'windows')}
                  className="w-full h-8 border-border text-xs"
                >
                  {copyHelper.copied && copiedKey === 'windows' ? (
                    <>
                      <Check className="size-3.5 mr-1.5" aria-hidden="true" />
                      Copied PowerShell Command
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5 mr-1.5" aria-hidden="true" />
                      Copy PowerShell Command
                    </>
                  )}
                </Button>
              </TabsContent>

              <TabsContent value="userdata" className="mt-3 space-y-2">
                <p className="text-[11px] text-muted-foreground">
                  Paste into <strong>EC2 Launch Template User Data</strong> or Auto Scaling Groups so new instances stream telemetry automatically:
                </p>
                <pre className="rounded-lg border border-border bg-zinc-950 p-3 font-mono text-[11px] text-zinc-100 overflow-x-auto">
                  {userDataSnippet}
                </pre>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void copyCommand(userDataSnippet, 'userdata')}
                  className="w-full h-8 border-border text-xs"
                >
                  {copyHelper.copied && copiedKey === 'userdata' ? (
                    <>
                      <Check className="size-3.5 mr-1.5" aria-hidden="true" />
                      Copied User Data Script
                    </>
                  ) : (
                    <>
                      <Copy className="size-3.5 mr-1.5" aria-hidden="true" />
                      Copy User Data Snippet
                    </>
                  )}
                </Button>
              </TabsContent>
            </Tabs>
          </div>

          {/* Uninstall accordion */}
          <div className="border-t border-border pt-3">
            <details className="text-[11px] text-muted-foreground group">
              <summary className="cursor-pointer hover:text-foreground flex items-center justify-between">
                <span className="flex items-center gap-1.5 text-xs text-foreground font-medium">
                  <Trash2 className="size-3" aria-hidden="true" />
                  Need to uninstall or remove the agent?
                </span>
                <span className="text-[10px] text-muted-foreground group-open:rotate-180 transition-transform" aria-hidden="true">
                  ▼
                </span>
              </summary>
              <div className="mt-2 p-2.5 rounded-lg bg-muted/40 border border-border space-y-2">
                <p className="text-[10px]">Run this on the host to stop and remove the systemd service completely:</p>
                <div className="font-mono text-[10px] text-foreground break-all select-all bg-background p-2 rounded border border-border">
                  {uninstallCmd}
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => void copyCommand(uninstallCmd, 'uninstall')}
                  className="h-6 text-[10px] text-muted-foreground hover:text-foreground"
                >
                  {copyHelper.copied && copiedKey === 'uninstall' ? 'Copied!' : 'Copy Uninstall Command'}
                </Button>
              </div>
            </details>
          </div>
        </div>

        <div className="border-t border-border bg-muted/20 p-3.5 flex items-center justify-between">
          <div className="text-[11px] text-muted-foreground flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-foreground" aria-hidden="true" />
            <span>Agent v2.1.0 • Systemd Managed</span>
          </div>
          <Button
            size="sm"
            onClick={() => onOpenChange(false)}
            className="bg-primary text-primary-foreground hover:opacity-90 font-semibold text-xs h-8 px-4"
          >
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

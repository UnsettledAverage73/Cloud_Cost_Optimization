'use client'

import { useState, useEffect, useCallback, useMemo, useRef } from 'react'
import {
  Activity,
  AlertCircle,
  AlertTriangle,
  Check,
  CheckCircle2,
  Cloud,
  ExternalLink,
  HardDrive,
  Loader2,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { Card } from '@/components/ui/card'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { TableSkeleton } from '@/components/empty-state'
import { MetricCard, SectionTitle, SectionStatusBadge } from '@/components/dashboard'
import { useOptimisticToast } from '@/components/ui/optimistic-toast'
import { createApiClient, isAbortError } from '@/lib/api-client'
import { formatInteger } from '@/lib/formatters'
import type { SecurityAudit } from '@/types/dashboard'

interface SecurityViewProps {
  accessMode?: string
  tab: string
  setTab: (tab: string) => void
  summary?: any
  audit?: SecurityAudit | null
  sectionStatus?: 'idle' | 'loading' | 'ready' | 'partial' | 'error'
  apiUrl: (path: string) => string
  onRefresh?: (silent?: boolean) => void
  revokeSecurityGroupLocally?: (groupId: string) => void
}

export function SecurityView({
  tab,
  setTab,
  summary,
  audit,
  sectionStatus = 'idle',
  apiUrl,
  onRefresh,
  revokeSecurityGroupLocally,
}: SecurityViewProps) {
  const { toast } = useOptimisticToast()
  const client = useMemo(() => createApiClient(apiUrl), [apiUrl])
  const gpuAbortRef = useRef<AbortController | null>(null)
  const exposedSecurityGroups = (audit as any)?.exposed_security_groups || []
  const allSecurityGroups = ((audit as any)?.all_security_groups && (audit as any).all_security_groups.length > 0)
    ? (audit as any).all_security_groups
    : exposedSecurityGroups
  const unattachedElasticIPs = (audit as any)?.unattached_elastic_ips || []
  const orphanedEbsVolumes = (audit as any)?.orphaned_ebs_volumes || []

  const [sgFilter, setSgFilter] = useState<'all' | 'exposed' | 'secured'>('all')
  const [revokeModalOpen, setRevokeModalOpen] = useState(false)
  const [selectedGroupToRevoke, setSelectedGroupToRevoke] = useState<any | null>(null)
  const [revoking, setRevoking] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null)
  const [gpuAudit, setGpuAudit] = useState<any>(null)
  const [gpuExceptions, setGpuExceptions] = useState<any[]>([])
  const [gpuSubmitting, setGpuSubmitting] = useState(false)

  const fetchGpuGovernance = useCallback(async () => {
    gpuAbortRef.current?.abort()
    const controller = new AbortController()
    gpuAbortRef.current = controller
    try {
      const [aRes, eRes] = await Promise.allSettled([
        client.get('/api/v2/gpu/audit', { signal: controller.signal }),
        client.get<{ exceptions?: any[] }>('/api/v2/gpu/exceptions', { signal: controller.signal }),
      ])
      if (controller.signal.aborted) return
      if (aRes.status === 'fulfilled') setGpuAudit(aRes.value)
      if (eRes.status === 'fulfilled') {
        setGpuExceptions(Array.isArray(eRes.value?.exceptions) ? eRes.value.exceptions : [])
      }
    } catch (err) {
      if (!isAbortError(err)) {
        // Governance panel degrades quietly when offline
      }
    }
  }, [client])

  useEffect(() => {
    void fetchGpuGovernance()
    return () => {
      gpuAbortRef.current?.abort()
    }
  }, [fetchGpuGovernance])

  const handleGpuExceptionAction = async (exceptionId: string, action: 'approve' | 'reject' | 'revoke') => {
    setGpuSubmitting(true)
    try {
      await client.post(`/api/v2/gpu/exceptions/${exceptionId}/${action}`)
      toast({
        title: `GPU Exception ${action}d`,
        description: `Updated exception ${exceptionId.slice(0, 8)} status.`,
        type: 'success',
      })
      void fetchGpuGovernance()
    } catch (err) {
      toast({
        title: 'GPU Exception Update Failed',
        description: err instanceof Error ? err.message : 'Request failed',
        type: 'error',
      })
    } finally {
      setGpuSubmitting(false)
    }
  }

  const filteredSecurityGroups = allSecurityGroups.filter((group: any) => {
    const isExposed = Boolean(group.is_publicly_exposed ?? exposedSecurityGroups.some((e: any) => e.group_id === group.group_id))
    if (sgFilter === 'exposed') return isExposed
    if (sgFilter === 'secured') return !isExposed
    return true
  })

  const handleRevokeClick = (group: any) => {
    setSelectedGroupToRevoke(group)
    setRevokeModalOpen(true)
  }

  const confirmRevoke = async () => {
    if (!selectedGroupToRevoke) return
    const targetId = selectedGroupToRevoke.group_id
    const targetName = selectedGroupToRevoke.group_name || targetId
    setRevoking(true)
    setFeedback(null)

    // Instant optimistic update
    revokeSecurityGroupLocally?.(targetId)
    setRevokeModalOpen(false)
    toast({
      title: 'Security Ingress Revoked',
      description: `Revoked 0.0.0.0/0 exposure for ${targetName}. Dispatched rule deletion to provider...`,
      type: 'security',
    })

    try {
      await client.post('/api/security/revoke', { groupId: targetId, groupName: targetName })
      setFeedback({
        type: 'success',
        message: `Public ingress (0.0.0.0/0) successfully revoked for ${targetName}.`,
      })
      onRefresh?.(true)
    } catch (e) {
      const message = e instanceof Error ? e.message : 'Failed to revoke security group ingress.'
      setFeedback({
        type: 'error',
        message,
      })
      toast({
        title: 'Revocation Sync Failed',
        description: message,
        type: 'error',
      })
    } finally {
      setRevoking(false)
    }
  }

  return (
    <>
      <SectionTitle
        eyebrow="Security center"
        title="Exposure audit"
        description="Resolve public attack surface, exposed ports, and unmanaged cloud resources."
        status={<SectionStatusBadge status={sectionStatus} />}
      />

      {feedback && (
        <div
          role="status"
          aria-live="polite"
          className="mb-4 flex items-center justify-between rounded-lg border border-border bg-card p-3 text-xs text-foreground shadow-xs"
        >
          <div className="flex items-center gap-2">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="size-4 shrink-0 text-foreground" aria-hidden="true" />
            ) : (
              <AlertCircle className="size-4 shrink-0 text-foreground" aria-hidden="true" />
            )}
            <span>{feedback.message}</span>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label="Dismiss feedback"
            className="size-5 hover:bg-muted text-muted-foreground hover:text-foreground"
            onClick={() => setFeedback(null)}
          >
            <X className="size-3" aria-hidden="true" />
          </Button>
        </div>
      )}

      <div className="mb-4 grid gap-4 sm:grid-cols-3">
        <MetricCard
          icon={ShieldAlert}
          label="Critical risks"
          value={formatInteger(summary?.critical_security_risks)}
          detail="From the live summary endpoint"
          tone="rose"
        />
        <MetricCard
          icon={Cloud}
          label="Public security groups"
          value={`${exposedSecurityGroups.length} exposed`}
          detail={`${allSecurityGroups.length} total detected on AWS`}
          tone={exposedSecurityGroups.length > 0 ? 'amber' : 'emerald'}
        />
        <MetricCard
          icon={HardDrive}
          label="Orphaned resources"
          value={formatInteger(unattachedElasticIPs.length + orphanedEbsVolumes.length)}
          detail="Unattached EIPs and volumes"
          tone="sky"
        />
      </div>

      <Tabs value={tab} onValueChange={(val) => setTab(val ?? 'groups')}>
        <TabsList className="mb-4 bg-muted w-full sm:w-auto overflow-x-auto justify-start max-w-full">
          <TabsTrigger value="groups">Security groups ({allSecurityGroups.length})</TabsTrigger>
          <TabsTrigger value="ips">Elastic IPs & NAT</TabsTrigger>
          <TabsTrigger value="logs">CloudWatch logs</TabsTrigger>
        </TabsList>

        <TabsContent value="groups">
          <Card className="border-border bg-card overflow-hidden shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border p-3 bg-muted/20">
              <div className="flex items-center gap-1.5">
                <Button
                  variant={sgFilter === 'all' ? 'secondary' : 'ghost'}
                  size="sm"
                  className="h-7 text-xs px-2.5"
                  onClick={() => setSgFilter('all')}
                >
                  All ({allSecurityGroups.length})
                </Button>
                <Button
                  variant={sgFilter === 'exposed' ? 'secondary' : 'ghost'}
                  size="sm"
                  className="h-7 text-xs px-2.5 font-medium"
                  onClick={() => setSgFilter('exposed')}
                >
                  Exposed risks ({exposedSecurityGroups.length})
                </Button>
                <Button
                  variant={sgFilter === 'secured' ? 'secondary' : 'ghost'}
                  size="sm"
                  className="h-7 text-xs px-2.5 font-medium"
                  onClick={() => setSgFilter('secured')}
                >
                  Secured ({Math.max(0, allSecurityGroups.length - exposedSecurityGroups.length)})
                </Button>
              </div>
              <div className="text-[11px] text-muted-foreground pr-2">
                Live sync with AWS VPC security groups
              </div>
            </div>

            {sectionStatus === 'loading' ? (
              <TableSkeleton rows={4} cols={5} />
            ) : (
              <Table>
                <TableHeader>
                  <TableRow className="border-b border-border">
                    <TableHead>Group Name & ID</TableHead>
                    <TableHead>VPC</TableHead>
                    <TableHead>Protection Status</TableHead>
                    <TableHead>Inbound Rules / Open Ports</TableHead>
                    <TableHead className="text-right">Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredSecurityGroups.length ? (
                    filteredSecurityGroups.map((group: any) => {
                      const isExposed = Boolean(
                        group.is_publicly_exposed ?? exposedSecurityGroups.some((e: any) => e.group_id === group.group_id)
                      )
                      return (
                        <TableRow key={group.group_id} className="border-b border-border">
                          <TableCell>
                            <div className="font-medium text-foreground">{group.group_name || '—'}</div>
                            <div className="font-mono text-xs text-muted-foreground">{group.group_id}</div>
                            {group.description && (
                              <div className="text-[11px] text-muted-foreground truncate max-w-xs">
                                {group.description}
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="font-mono text-xs text-muted-foreground">
                            {group.vpc_id || '—'}
                          </TableCell>
                          <TableCell>
                            {isExposed ? (
                              <Badge className="border-border bg-foreground text-background">Publicly exposed</Badge>
                            ) : (
                              <Badge variant="outline" className="border-border bg-muted text-foreground flex items-center gap-1 w-fit">
                                <ShieldCheck className="size-3" /> Secured
                              </Badge>
                            )}
                          </TableCell>
                          <TableCell>
                            {isExposed && (group.exposed_ports || []).length > 0 ? (
                              <div className="flex flex-wrap gap-1">
                                {(group.exposed_ports || []).map((port: number) => (
                                  <Badge
                                    key={port}
                                    variant="outline"
                                    className="border-border text-foreground font-mono text-[11px]"
                                  >
                                    {port}
                                    {port === 22 ? ' SSH' : port === 3389 ? ' RDP' : port === 5901 ? ' VNC' : port === 6080 ? ' Web' : ''}
                                  </Badge>
                                ))}
                              </div>
                            ) : (
                              <div className="text-xs text-muted-foreground">
                                {group.inbound_rules_count ?? 0} inbound rules &middot; 0 open to 0.0.0.0/0
                              </div>
                            )}
                          </TableCell>
                          <TableCell className="text-right">
                            {isExposed ? (
                              <Button
                                size="sm"
                                className="h-8 text-xs font-semibold bg-foreground text-background hover:bg-foreground/90"
                                onClick={() => handleRevokeClick(group)}
                              >
                                Revoke Ingress
                              </Button>
                            ) : (
                              <span className="text-xs text-muted-foreground inline-flex items-center gap-1 font-medium">
                                <Check className="size-3 text-foreground" /> Protected
                              </span>
                            )}
                          </TableCell>
                        </TableRow>
                      )
                    })
                  ) : (
                    <TableRow className="border-b border-border">
                      <TableCell colSpan={5} className="py-10 text-center text-sm text-muted-foreground">
                        {sgFilter === 'exposed'
                          ? 'No publicly exposed security groups detected. All workloads are protected from direct internet ingress.'
                          : sgFilter === 'secured'
                          ? 'No secured security groups found.'
                          : 'No security groups found for this account/region.'}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="ips">
          <Card className="border-border bg-card overflow-hidden shadow-sm">
            {sectionStatus === 'loading' ? (
              <TableSkeleton rows={4} cols={3} />
            ) : unattachedElasticIPs.length > 0 ? (
              <Table>
                <TableHeader>
                  <TableRow className="border-b border-border">
                    <TableHead>Elastic IP</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Monthly cost</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {unattachedElasticIPs.map((eip: any) => (
                    <TableRow key={eip.public_ip} className="border-b border-border">
                      <TableCell className="font-mono text-xs">{eip.public_ip}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className="border-border bg-muted text-foreground">
                          Unattached
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs">${Number(eip.estimated_monthly_cost ?? 0).toFixed(2)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            ) : (
              <div className="p-6">
                <div className="rounded-xl border border-border bg-card p-6 text-center sm:text-left flex flex-col sm:flex-row items-center gap-4">
                  <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-muted text-foreground border border-border">
                    <CheckCircle2 className="size-6 text-foreground" />
                  </div>
                  <div className="flex-1 space-y-1">
                    <div className="text-sm font-semibold text-foreground flex items-center gap-2 justify-center sm:justify-start">
                      Optimal FinOps Hygiene: Zero Unattached Elastic IPs
                      <Badge variant="outline" className="border-border bg-muted text-foreground text-[10px]">
                        $0.00 / mo Waste
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                      All allocated public IPv4 addresses and NAT Gateways in this AWS region are actively attached to running EC2 instances and network interfaces. You are incurring zero idle IPv4 surcharges.
                    </p>
                  </div>
                </div>
              </div>
            )}
          </Card>
        </TabsContent>

        <TabsContent value="logs">
          <Card className="border-border bg-card p-6 space-y-4 shadow-sm">
            <div className="flex items-start justify-between gap-4">
              <div className="flex items-center gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground border border-border">
                  <Activity className="size-5 text-foreground" />
                </div>
                <div>
                  <h4 className="text-sm font-semibold text-foreground">VPC Flow Logs & Security Telemetry</h4>
                  <p className="text-xs text-muted-foreground">Real-time packet inspection and port brute-force detection</p>
                </div>
              </div>
              <Badge variant="outline" className="border-border bg-muted text-foreground text-xs">
                CloudWatch Insights
              </Badge>
            </div>

            <div className="grid gap-3 sm:grid-cols-3 pt-2">
              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <div className="text-[11px] text-muted-foreground">Inbound Scanning Shield</div>
                <div className="mt-1 text-xs font-semibold text-foreground">Ports 22, 3389, 5901 Monitored</div>
              </div>
              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <div className="text-[11px] text-muted-foreground">VPC Packet Rejection</div>
                <div className="mt-1 text-xs font-semibold text-foreground">Flow Logs Active</div>
              </div>
              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <div className="text-[11px] text-muted-foreground">Target AWS Region</div>
                <div className="mt-1 text-xs font-semibold text-foreground">us-east-1 (N. Virginia)</div>
              </div>
            </div>

            <div className="rounded-lg border border-border bg-muted/40 p-3.5 text-xs text-muted-foreground leading-relaxed">
              CloudWatch Log Groups capture rejected packets attempting to probe open ports on your public security groups.
              To inspect raw access logs or query suspicious source IPs, use CloudWatch Logs Insights.
            </div>

            <div className="pt-2 flex flex-wrap gap-2">
              <Button
                variant="outline"
                className="border-border bg-card text-xs h-9 hover:bg-muted"
                onClick={() =>
                  window.open(
                    'https://console.aws.amazon.com/cloudwatch/home?region=us-east-1#logsV2:log-groups',
                    '_blank',
                    'noopener,noreferrer'
                  )
                }
              >
                <ExternalLink className="mr-1.5 size-3.5" />
                Open CloudWatch Logs in AWS Console
              </Button>
            </div>
          </Card>
        </TabsContent>
      </Tabs>

      {/* GPU Governance & Exception Approval Queue */}
      <Card className="mt-6 border-border bg-card p-5 shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border">
          <div>
            <h3 className="text-sm font-semibold text-foreground flex items-center gap-2">
              <ShieldCheck className="size-4 text-foreground" />
              GPU Exception Governance & Approval Queue
            </h3>
            <p className="text-xs text-muted-foreground mt-0.5">
              Restricted accelerator families (p5, p4d, g6, g5, inf2, trn1) require explicit time-bounded exceptions.
            </p>
          </div>
          <div className="flex items-center gap-2 text-xs">
            <Badge variant="outline" className="font-mono">
              Mode: {gpuAudit?.enforcement_mode || 'audit_only'}
            </Badge>
            <Badge variant="outline" className="font-mono">
              Ungated: {gpuAudit?.ungated_gpu_count ?? 0}
            </Badge>
            <Badge variant="outline" className="font-mono">
              Idle GPUs: {gpuAudit?.idle_gpu_count ?? 0}
            </Badge>
          </div>
        </div>
        {gpuExceptions.length === 0 ? (
          <p className="py-4 text-xs text-muted-foreground">
            No pending or active GPU exception requests. Fleet GPU families are tracked automatically.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {gpuExceptions.map((exc: any) => (
              <div key={exc.id} className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 p-3 text-xs">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-semibold text-foreground">{exc.resource_id_or_family}</span>
                    <Badge variant="outline" className="text-[10px] uppercase">{exc.status}</Badge>
                    <span className="text-muted-foreground">Owner: {exc.owner}</span>
                  </div>
                  <p className="text-muted-foreground">{exc.justification}</p>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {exc.status === 'pending' && (
                    <>
                      <Button size="sm" variant="outline" disabled={gpuSubmitting} onClick={() => handleGpuExceptionAction(exc.id, 'approve')}>
                        Approve
                      </Button>
                      <Button size="sm" variant="ghost" disabled={gpuSubmitting} onClick={() => handleGpuExceptionAction(exc.id, 'reject')}>
                        Reject
                      </Button>
                    </>
                  )}
                  {exc.status === 'approved' && (
                    <Button size="sm" variant="outline" disabled={gpuSubmitting} onClick={() => handleGpuExceptionAction(exc.id, 'revoke')}>
                      Revoke
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Revocation Safety Confirmation Dialog */}
      <Dialog open={revokeModalOpen} onOpenChange={setRevokeModalOpen}>
        <DialogContent className="border-border bg-card sm:max-w-lg w-[95vw] max-h-[90vh] overflow-y-auto p-6 shadow-2xl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-base font-semibold text-foreground">
              <AlertTriangle className="size-5 text-foreground shrink-0" />
              Confirm Ingress Revocation
            </DialogTitle>
            <DialogDescription className="text-xs text-muted-foreground">
              {selectedGroupToRevoke?.group_name} ({selectedGroupToRevoke?.group_id})
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3 py-2 text-xs">
            <div className="rounded-lg border border-border bg-muted p-3 text-foreground leading-relaxed">
              <span className="font-semibold">Warning:</span> Revoking <code>0.0.0.0/0</code> ingress will close public access on:
              <div className="mt-1.5 flex flex-wrap gap-1 font-mono">
                {(selectedGroupToRevoke?.exposed_ports || []).map((port: number) => (
                  <Badge key={port} variant="outline" className="border-border bg-card text-foreground text-[10px]">
                    Port {port}
                  </Badge>
                ))}
              </div>
            </div>
            <p className="text-muted-foreground leading-relaxed">
              If you or your team are actively connected to workloads using this security group (e.g. via SSH, VNC, or Windows Remote Desktop XRDP), revoking these rules will immediately drop active remote sessions.
            </p>
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-border">
            <Button variant="outline" size="sm" onClick={() => setRevokeModalOpen(false)}>
              Cancel
            </Button>
            <Button size="sm" className="bg-foreground text-background hover:bg-foreground/90 font-semibold" disabled={revoking} onClick={confirmRevoke}>
              {revoking ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <ShieldAlert className="mr-1.5 size-3.5" />}
              {revoking ? 'Revoking Ingress...' : 'Confirm & Revoke Ingress'}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
export default SecurityView

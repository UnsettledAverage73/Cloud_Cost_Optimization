'use client';

import React, { useState } from 'react';
import {
  AreaChart, Area, LineChart, Line, BarChart, Bar,
  XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid
} from 'recharts';
import {
  Cpu, HardDrive, Network, Activity, Zap,
  Radio, AlertTriangle, Layers, RefreshCw, PowerOff
} from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { useRealtimeTelemetry } from '@/hooks/useRealtimeTelemetry';
import { AgentDeploymentModal } from './AgentDeploymentModal';

interface Ec2MonitoringGridProps {
  instanceId: string;
  instanceName?: string;
  instanceType?: string;
  instanceState?: string;
  apiUrl?: (path: string) => string;
  inDrawer?: boolean;
  onStateChange?: (state: string) => void;
}

function formatBytes(bytes: number | null | undefined) {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return 'N/A';
  if (bytes <= 0) return '0 B';
  const k = 1024;
  const sizes = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)));
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`;
}

export function Ec2MonitoringGrid({
  instanceId,
  instanceName = 'EC2 Instance',
  instanceType = 'unknown',
  instanceState: propState,
  apiUrl,
  inDrawer = false,
  onStateChange,
}: Ec2MonitoringGridProps) {
  const {
    points,
    isLive,
    dataSource,
    instanceState: liveState,
    hasGuestAgent,
    timeframe,
    setTimeframe,
    latestPoint,
    refresh,
  } = useRealtimeTelemetry(instanceId, 60, apiUrl, onStateChange);

  const [agentModalOpen, setAgentModalOpen] = useState(false);
  const timeframes: Array<'1h' | '3h' | '12h' | '1d' | '3d' | '1w'> = ['1h', '3h', '12h', '1d', '3d', '1w'];

  const effectiveState = (liveState || propState || 'unknown').toLowerCase();
  const isStopped = effectiveState === 'stopped' || effectiveState === 'terminated' || effectiveState === 'shutting-down' || dataSource === 'stopped';

  const curCpu = latestPoint?.cpu ?? null;
  const curMem = hasGuestAgent ? (latestPoint?.mem ?? null) : null;
  const curDisk = hasGuestAgent ? (latestPoint?.disk ?? null) : null;
  const curNetIn = latestPoint?.net_in_bytes ?? null;
  const curNetOut = latestPoint?.net_out_bytes ?? null;
  const curPktsIn = latestPoint?.packets_in ?? null;
  const curPktsOut = latestPoint?.packets_out ?? null;
  const curCredits = latestPoint?.cpu_credits ?? null;

  const badgeLabel = isStopped
    ? 'INSTANCE STOPPED'
    : dataSource === 'guest_agent'
      ? 'AGENT STREAM (LIVE)'
      : dataSource === 'cloudwatch'
        ? 'CLOUDWATCH (REAL)'
        : 'NO TELEMETRY';

  const badgeClass = isStopped
    ? 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300'
    : dataSource === 'guest_agent' || dataSource === 'cloudwatch'
      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300'
      : 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300';

  const tooltipStyle = {
    backgroundColor: 'var(--card)',
    borderColor: 'var(--border)',
    color: 'var(--card-foreground)',
    fontSize: '11px',
    borderRadius: '8px',
    boxShadow: '0 4px 12px rgba(0, 0, 0, 0.1)',
  };

  const emptyChartNotice = (label: string) => (
    <div className="h-full flex flex-col items-center justify-center p-2 text-center text-[11px] text-muted-foreground">
      {isStopped ? (
        <>
          <PowerOff className="size-3.5 text-rose-500 mb-1" />
          <span className="font-semibold text-foreground">Instance Stopped</span>
          <span className="text-[10px] mt-0.5">No live metrics emitted</span>
        </>
      ) : (
        <>
          <span className="font-semibold text-foreground">{label}</span>
          <span className="text-[10px] mt-0.5">No real datapoints received</span>
        </>
      )}
    </div>
  );

  return (
    <div className="space-y-4">
      {/* Real-Time Monitoring Header & Controls */}
      <div className={`flex flex-col gap-2.5 rounded-xl border border-border bg-card p-3 sm:flex-row sm:items-center sm:justify-between shadow-xs ${inDrawer ? 'text-xs' : ''}`}>
        <div className="flex items-center gap-2.5">
          <div className="relative flex size-2.5 shrink-0">
            {isLive && !isStopped ? (
              <>
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
                <span className="relative inline-flex size-2.5 rounded-full bg-emerald-500" />
              </>
            ) : (
              <span className={`relative inline-flex size-2.5 rounded-full ${isStopped ? 'bg-rose-500' : 'bg-amber-500'}`} />
            )}
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="text-xs font-semibold text-foreground">
                AWS Telemetry
              </span>
              <Badge variant="outline" className={`text-[9px] px-1.5 py-0 font-mono font-medium ${badgeClass}`}>
                {badgeLabel}
              </Badge>
            </div>
            {!inDrawer && (
              <p className="text-[11px] text-muted-foreground truncate">
                Instance: <span className="font-mono text-sky-700 dark:text-cyan-300 font-semibold">{instanceId}</span> ({instanceName} • {instanceType})
              </p>
            )}
          </div>
        </div>

        {/* Timeframe selector & Real Agent status */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setAgentModalOpen(true)}
            className="flex items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/10 hover:bg-sky-500/20 px-2.5 py-1 text-[10px] font-semibold text-sky-700 dark:text-cyan-200 transition-all shadow-xs"
          >
            <Zap className="size-3 text-sky-600 dark:text-cyan-400" />
            <span>Install Agent</span>
          </button>

          <Badge
            variant="outline"
            className={`flex items-center gap-1.5 px-2 py-1 text-[10px] font-medium ${
              hasGuestAgent
                ? 'border-purple-500/40 bg-purple-500/15 text-purple-700 dark:text-purple-300'
                : 'border-border bg-muted/40 text-muted-foreground'
            }`}
          >
            <Layers className="size-3" />
            <span>{hasGuestAgent ? 'In-Guest Agent: Active' : 'In-Guest Agent: Not Installed'}</span>
          </Badge>

          <button
            onClick={refresh}
            className="flex items-center gap-1 rounded-lg border border-border bg-muted/40 hover:bg-muted px-2 py-1 text-[10px] font-medium text-foreground transition-colors"
            title="Refresh live CloudWatch & EC2 state"
          >
            <RefreshCw className="size-3" />
            <span>Sync</span>
          </button>

          <div className="flex items-center rounded-lg border border-border bg-muted/50 p-0.5 shadow-xs">
            {timeframes.map((tf) => (
              <button
                key={tf}
                onClick={() => setTimeframe(tf)}
                className={`rounded px-1.5 py-0.5 text-[10px] font-medium transition-colors ${
                  timeframe === tf
                    ? 'bg-sky-600 text-white font-semibold shadow-xs'
                    : 'text-muted-foreground hover:text-foreground'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>
        </div>
      </div>

      {isStopped && (
        <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
          <PowerOff className="size-3.5 shrink-0" />
          <span>
            Live AWS state reports <strong>{effectiveState}</strong>. CloudWatch hypervisor metrics are suspended while an instance is stopped — no simulated data is shown.
          </span>
        </div>
      )}

      {/* 8-Card Live Metric Grid (Strictly Real CloudWatch / In-Guest Agent Data) */}
      <div className={inDrawer ? 'grid grid-cols-1 sm:grid-cols-2 gap-2.5' : 'grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4'}>

        {/* CARD 1: CPU Utilization (%) */}
        <Card className="border border-border bg-card shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-1 pt-3 px-3">
            <CardTitle className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Cpu className="size-3.5 text-sky-600 dark:text-cyan-400" />
              1. CPU Utilization
            </CardTitle>
            <div className="flex items-center gap-1 font-mono text-xs font-bold text-sky-700 dark:text-cyan-300">
              {curCpu !== null ? `${curCpu.toFixed(1)}%` : 'N/A'}
            </div>
          </CardHeader>
          <div className="px-3 pb-1 flex items-center justify-between text-[10px] text-muted-foreground">
            <span>Path A: CloudWatch Hypervisor</span>
            {curCpu === null ? (
              <span className="text-muted-foreground font-medium">No Data</span>
            ) : curCpu < 5.0 ? (
              <span className="font-semibold text-amber-600 dark:text-amber-400 flex items-center gap-1">
                <AlertTriangle className="size-2.5" /> Idle (&lt;5%)
              </span>
            ) : curCpu > 80.0 ? (
              <span className="font-semibold text-red-600 dark:text-red-400 flex items-center gap-1">
                <AlertTriangle className="size-2.5" /> High Load (&gt;80%)
              </span>
            ) : (
              <span className="text-emerald-700 dark:text-emerald-400 font-medium">Optimal</span>
            )}
          </div>
          <CardContent className="h-28 p-1 pt-0">
            {points.length > 0 && !isStopped ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={points} margin={{ top: 5, right: 5, left: -25, bottom: 0 }}>
                  <defs>
                    <linearGradient id="cpuGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#0284c7" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#0284c7" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.2)" vertical={false} />
                  <XAxis dataKey="timestamp" hide />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 9 }} stroke="#64748b" />
                  <Tooltip contentStyle={tooltipStyle} formatter={(val: any) => [`${val}%`, 'CPU Utilization']} />
                  <Area type="monotone" dataKey="cpu" stroke="#0284c7" strokeWidth={2} fill="url(#cpuGrad)" isAnimationActive={false} connectNulls />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              emptyChartNotice('CloudWatch CPU')
            )}
          </CardContent>
        </Card>

        {/* CARD 2: Memory Utilization (%) */}
        <Card className="border border-border bg-card shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-1 pt-3 px-3">
            <CardTitle className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Activity className="size-3.5 text-purple-600 dark:text-purple-400" />
              2. Memory Utilization
            </CardTitle>
            <div className="flex items-center gap-1 font-mono text-xs font-bold text-purple-700 dark:text-purple-300">
              {curMem !== null ? `${curMem.toFixed(1)}%` : 'N/A'}
            </div>
          </CardHeader>
          <div className="px-3 pb-1 flex items-center justify-between text-[10px] text-muted-foreground">
            <span>Path B: In-Guest Agent</span>
            <span className={hasGuestAgent ? 'text-purple-700 dark:text-purple-400 font-medium' : 'text-amber-600 dark:text-amber-400'}>
              {hasGuestAgent ? 'Agent Active' : 'Agent Required'}
            </span>
          </div>
          <CardContent className="h-28 p-1 pt-0">
            {hasGuestAgent && curMem !== null && !isStopped ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={points} margin={{ top: 5, right: 5, left: -25, bottom: 0 }}>
                  <defs>
                    <linearGradient id="memGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#8b5cf6" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#8b5cf6" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.2)" vertical={false} />
                  <XAxis dataKey="timestamp" hide />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 9 }} stroke="#64748b" />
                  <Tooltip contentStyle={tooltipStyle} formatter={(val: any) => [`${val}%`, 'RAM Used']} />
                  <Area type="monotone" dataKey="mem" stroke="#8b5cf6" strokeWidth={2} fill="url(#memGrad)" isAnimationActive={false} connectNulls />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex flex-col items-center justify-center p-2 text-center text-[11px] text-muted-foreground">
                <span className="font-semibold text-foreground">{isStopped ? 'Instance Stopped' : 'Hypervisor Isolation'}</span>
                <span className="text-[10px] text-muted-foreground mt-0.5">
                  {isStopped ? 'No live RAM metrics' : 'Install CloudPulse Agent for real RAM'}
                </span>
              </div>
            )}
          </CardContent>
        </Card>

        {/* CARD 3: Disk Space Used (%) */}
        <Card className="border border-border bg-card shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-1 pt-3 px-3">
            <CardTitle className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <HardDrive className="size-3.5 text-amber-600 dark:text-amber-400" />
              3. Disk Space Used
            </CardTitle>
            <div className="flex items-center gap-1 font-mono text-xs font-bold text-amber-700 dark:text-amber-300">
              {curDisk !== null ? `${curDisk.toFixed(1)}%` : 'N/A'}
            </div>
          </CardHeader>
          <div className="px-3 pb-1 flex items-center justify-between text-[10px] text-muted-foreground">
            <span>Path B: Root Volume /</span>
            {curDisk === null ? (
              <span className="text-amber-600 dark:text-amber-400 font-medium">Agent Required</span>
            ) : curDisk > 85.0 ? (
              <span className="font-semibold text-red-600 dark:text-red-400">Expand Warning (&gt;85%)</span>
            ) : (
              <span className="text-emerald-700 dark:text-emerald-400 font-medium">Healthy</span>
            )}
          </div>
          <CardContent className="h-28 p-1 pt-0">
            {hasGuestAgent && curDisk !== null && !isStopped ? (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={points} margin={{ top: 5, right: 5, left: -25, bottom: 0 }}>
                  <defs>
                    <linearGradient id="diskGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.35} />
                      <stop offset="95%" stopColor="#f59e0b" stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.2)" vertical={false} />
                  <XAxis dataKey="timestamp" hide />
                  <YAxis domain={[0, 100]} tick={{ fontSize: 9 }} stroke="#64748b" />
                  <Tooltip contentStyle={tooltipStyle} formatter={(val: any) => [`${val}%`, 'Disk Space']} />
                  <Area type="monotone" dataKey="disk" stroke="#f59e0b" strokeWidth={2} fill="url(#diskGrad)" isAnimationActive={false} connectNulls />
                </AreaChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full flex flex-col items-center justify-center p-2 text-center text-[11px] text-muted-foreground">
                <span className="font-semibold text-foreground">{isStopped ? 'Instance Stopped' : 'Agent Required'}</span>
                <span className="text-[10px] text-muted-foreground mt-0.5">
                  {isStopped ? 'No live disk metrics' : 'Install CloudPulse Agent for root mount'}
                </span>
              </div>
            )}
          </CardContent>
        </Card>

        {/* CARD 4: Network In (Bytes/s) */}
        <Card className="border border-border bg-card shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-1 pt-3 px-3">
            <CardTitle className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Network className="size-3.5 text-blue-600 dark:text-blue-400" />
              4. Network In
            </CardTitle>
            <div className="flex items-center gap-1 font-mono text-xs font-bold text-blue-700 dark:text-blue-300">
              {curNetIn !== null ? `${formatBytes(curNetIn)}/s` : 'N/A'}
            </div>
          </CardHeader>
          <div className="px-3 pb-1 flex items-center justify-between text-[10px] text-muted-foreground">
            <span>Path A: EC2 Hypervisor</span>
            <span className="text-sky-700 dark:text-cyan-400 font-medium">Ingress B/s</span>
          </div>
          <CardContent className="h-28 p-1 pt-0">
            {points.length > 0 && !isStopped ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={points} margin={{ top: 5, right: 5, left: -25, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.2)" vertical={false} />
                  <XAxis dataKey="timestamp" hide />
                  <YAxis tick={{ fontSize: 9 }} stroke="#64748b" tickFormatter={(v) => formatBytes(v)} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(val: any) => [`${formatBytes(val)}/s`, 'Network In']} />
                  <Line type="monotone" dataKey="net_in_bytes" stroke="#0284c7" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              emptyChartNotice('Network Ingress')
            )}
          </CardContent>
        </Card>

        {/* CARD 5: Network Out (Bytes/s) */}
        <Card className="border border-border bg-card shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-1 pt-3 px-3">
            <CardTitle className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Network className="size-3.5 text-indigo-600 dark:text-indigo-400" />
              5. Network Out
            </CardTitle>
            <div className="flex items-center gap-1 font-mono text-xs font-bold text-indigo-700 dark:text-indigo-300">
              {curNetOut !== null ? `${formatBytes(curNetOut)}/s` : 'N/A'}
            </div>
          </CardHeader>
          <div className="px-3 pb-1 flex items-center justify-between text-[10px] text-muted-foreground">
            <span>Path A: EC2 Hypervisor</span>
            <span className="text-indigo-700 dark:text-indigo-400 font-medium">Egress B/s</span>
          </div>
          <CardContent className="h-28 p-1 pt-0">
            {points.length > 0 && !isStopped ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={points} margin={{ top: 5, right: 5, left: -25, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.2)" vertical={false} />
                  <XAxis dataKey="timestamp" hide />
                  <YAxis tick={{ fontSize: 9 }} stroke="#64748b" tickFormatter={(v) => formatBytes(v)} />
                  <Tooltip contentStyle={tooltipStyle} formatter={(val: any) => [`${formatBytes(val)}/s`, 'Network Out']} />
                  <Line type="monotone" dataKey="net_out_bytes" stroke="#6366f1" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              emptyChartNotice('Network Egress')
            )}
          </CardContent>
        </Card>

        {/* CARD 6: Network Packets In */}
        <Card className="border border-border bg-card shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-1 pt-3 px-3">
            <CardTitle className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Radio className="size-3.5 text-emerald-600 dark:text-emerald-400" />
              6. Network Packets In
            </CardTitle>
            <div className="flex items-center gap-1 font-mono text-xs font-bold text-emerald-700 dark:text-emerald-300">
              {curPktsIn !== null ? `${curPktsIn.toLocaleString()} p/s` : 'N/A'}
            </div>
          </CardHeader>
          <div className="px-3 pb-1 flex items-center justify-between text-[10px] text-muted-foreground">
            <span>Inbound Packet Rate</span>
            <span className="text-muted-foreground font-medium">{curPktsIn !== null ? 'CloudWatch' : 'No Data'}</span>
          </div>
          <CardContent className="h-28 p-1 pt-0">
            {points.length > 0 && !isStopped ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={points} margin={{ top: 5, right: 5, left: -25, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.2)" vertical={false} />
                  <XAxis dataKey="timestamp" hide />
                  <YAxis tick={{ fontSize: 9 }} stroke="#64748b" />
                  <Tooltip contentStyle={tooltipStyle} formatter={(val: any) => [`${val} p/s`, 'Packets In']} />
                  <Bar dataKey="packets_in" fill="#10b981" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              emptyChartNotice('Packets In')
            )}
          </CardContent>
        </Card>

        {/* CARD 7: Network Packets Out */}
        <Card className="border border-border bg-card shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-1 pt-3 px-3">
            <CardTitle className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Radio className="size-3.5 text-teal-600 dark:text-teal-400" />
              7. Network Packets Out
            </CardTitle>
            <div className="flex items-center gap-1 font-mono text-xs font-bold text-teal-700 dark:text-teal-300">
              {curPktsOut !== null ? `${curPktsOut.toLocaleString()} p/s` : 'N/A'}
            </div>
          </CardHeader>
          <div className="px-3 pb-1 flex items-center justify-between text-[10px] text-muted-foreground">
            <span>Outbound Packet Rate</span>
            <span className="text-muted-foreground font-medium">{curPktsOut !== null ? 'CloudWatch' : 'No Data'}</span>
          </div>
          <CardContent className="h-28 p-1 pt-0">
            {points.length > 0 && !isStopped ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={points} margin={{ top: 5, right: 5, left: -25, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.2)" vertical={false} />
                  <XAxis dataKey="timestamp" hide />
                  <YAxis tick={{ fontSize: 9 }} stroke="#64748b" />
                  <Tooltip contentStyle={tooltipStyle} formatter={(val: any) => [`${val} p/s`, 'Packets Out']} />
                  <Bar dataKey="packets_out" fill="#14b8a6" radius={[2, 2, 0, 0]} isAnimationActive={false} />
                </BarChart>
              </ResponsiveContainer>
            ) : (
              emptyChartNotice('Packets Out')
            )}
          </CardContent>
        </Card>

        {/* CARD 8: CPU Credit Balance */}
        <Card className="border border-border bg-card shadow-xs">
          <CardHeader className="flex flex-row items-center justify-between pb-1 pt-3 px-3">
            <CardTitle className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Zap className="size-3.5 text-pink-600 dark:text-pink-400" />
              8. CPU Credit Balance
            </CardTitle>
            <div className="flex items-center gap-1 font-mono text-xs font-bold text-pink-700 dark:text-pink-300">
              {curCredits !== null ? curCredits.toFixed(1) : 'N/A'}
            </div>
          </CardHeader>
          <div className="px-3 pb-1 flex items-center justify-between text-[10px] text-muted-foreground">
            <span>Burstable (t2/t3/t4g)</span>
            <span className={curCredits === null ? 'text-muted-foreground' : curCredits < 30 ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-emerald-700 dark:text-emerald-400 font-medium'}>
              {curCredits === null ? 'No Data' : curCredits < 30 ? 'Low Credits' : 'Healthy Balance'}
            </span>
          </div>
          <CardContent className="h-28 p-1 pt-0">
            {points.length > 0 && curCredits !== null && !isStopped ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={points} margin={{ top: 5, right: 5, left: -25, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(148, 163, 184, 0.2)" vertical={false} />
                  <XAxis dataKey="timestamp" hide />
                  <YAxis domain={[0, 'auto']} tick={{ fontSize: 9 }} stroke="#64748b" />
                  <Tooltip contentStyle={tooltipStyle} formatter={(val: any) => [`${val} credits`, 'Balance']} />
                  <Line type="monotone" dataKey="cpu_credits" stroke="#ec4899" strokeWidth={2} dot={false} isAnimationActive={false} connectNulls />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              emptyChartNotice('CPU Credit Balance')
            )}
          </CardContent>
        </Card>

      </div>

      {/* Zero-Config Real-Time Agent Deployment & Consent Hub Modal */}
      <AgentDeploymentModal
        open={agentModalOpen}
        onOpenChange={setAgentModalOpen}
        apiUrl={apiUrl}
        activeInstanceId={instanceId}
      />
    </div>
  );
}

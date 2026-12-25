'use client'

import React from 'react'
import { Globe, Radio, ShieldCheck } from 'lucide-react'

export interface CloudRegionNode {
  code: string
  name: string
  role: string
  status: string
  latency: string
  /** Percentage coordinates over the dotted world map SVG */
  xPct: number
  yPct: number
  dotClass: string
  ringClass: string
}

export const CLOUD_REGION_NODES: CloudRegionNode[] = [
  {
    code: 'us-east-1',
    name: 'N. Virginia',
    role: 'Primary Control & EC2',
    status: 'Live',
    latency: '14ms',
    xPct: 26,
    yPct: 37,
    dotClass: 'bg-sky-400',
    ringClass: 'bg-sky-400/40',
  },
  {
    code: 'us-west-2',
    name: 'Oregon',
    role: 'Compute & ML Workloads',
    status: 'Live',
    latency: '22ms',
    xPct: 14,
    yPct: 33,
    dotClass: 'bg-amber-300',
    ringClass: 'bg-amber-300/40',
  },
  {
    code: 'sa-east-1',
    name: 'São Paulo',
    role: 'LATAM Cost Analytics',
    status: 'Live',
    latency: '34ms',
    xPct: 32,
    yPct: 72,
    dotClass: 'bg-emerald-400',
    ringClass: 'bg-emerald-400/40',
  },
  {
    code: 'eu-west-1',
    name: 'Ireland',
    role: 'EMEA Multi-Region Scan',
    status: 'Live',
    latency: '18ms',
    xPct: 45,
    yPct: 27,
    dotClass: 'bg-emerald-400',
    ringClass: 'bg-emerald-400/40',
  },
  {
    code: 'eu-central-1',
    name: 'Frankfurt',
    role: 'Compliance & FinOps',
    status: 'Live',
    latency: '19ms',
    xPct: 50,
    yPct: 30,
    dotClass: 'bg-sky-400',
    ringClass: 'bg-sky-400/40',
  },
  {
    code: 'ap-south-1',
    name: 'Mumbai',
    role: 'APAC Core Fleet',
    status: 'Live',
    latency: '16ms',
    xPct: 68,
    yPct: 50,
    dotClass: 'bg-emerald-400',
    ringClass: 'bg-emerald-400/40',
  },
  {
    code: 'ap-southeast-1',
    name: 'Singapore',
    role: 'Edge & Staging',
    status: 'Live',
    latency: '24ms',
    xPct: 75,
    yPct: 59,
    dotClass: 'bg-amber-300',
    ringClass: 'bg-amber-300/40',
  },
  {
    code: 'ap-northeast-1',
    name: 'Tokyo',
    role: 'Low-Latency Scheduling',
    status: 'Live',
    latency: '21ms',
    xPct: 83,
    yPct: 36,
    dotClass: 'bg-sky-400',
    ringClass: 'bg-sky-400/40',
  },
]

interface CloudRegionMapProps {
  selectedCode: string
  onSelectRegion: (code: string) => void
}

export function CloudRegionMap({ selectedCode, onSelectRegion }: CloudRegionMapProps) {
  const active =
    CLOUD_REGION_NODES.find((r) => r.code === selectedCode) || CLOUD_REGION_NODES[0]

  return (
    <div className="relative rounded-2xl border border-white/10 bg-[#0B0C0F] overflow-hidden shadow-2xl">
      {/* Subtle Top Status Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 border-b border-white/10 bg-white/[0.02] text-[11px] font-mono">
        <div className="flex items-center gap-2 text-zinc-300">
          <Radio className="size-3.5 text-emerald-400 animate-pulse" aria-hidden="true" />
          <span>Multi-Region AWS Telemetry Mesh</span>
        </div>
        <div className="flex items-center gap-4 text-zinc-400">
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-emerald-400" aria-hidden="true" /> Active Scan
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-sky-400" aria-hidden="true" /> Control Plane
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="size-2 rounded-full bg-amber-300" aria-hidden="true" /> Auto Turn-On
          </span>
        </div>
      </div>

      {/* Dotted World Map Canvas */}
      <div className="relative w-full aspect-[16/9] min-h-[260px] bg-[#0B0C0F] select-none overflow-hidden">
        <img
          src="/map.svg"
          alt="Global AWS regions dotted world map"
          loading="lazy"
          decoding="async"
          className="w-full h-full object-cover opacity-90 pointer-events-none"
        />

        {/* Edge Vignette Blend */}
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse at center, transparent 58%, #0B0C0F 100%)',
          }}
        />

        {/* Interactive Region Pins */}
        {CLOUD_REGION_NODES.map((region) => {
          const isSelected = region.code === active.code
          return (
            <button
              key={region.code}
              type="button"
              onClick={() => onSelectRegion(region.code)}
              onMouseEnter={() => onSelectRegion(region.code)}
              aria-label={`Select AWS region ${region.code} (${region.name})`}
              aria-pressed={isSelected}
              className="group absolute -translate-x-1/2 -translate-y-1/2 p-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-white rounded-full"
              style={{ left: `${region.xPct}%`, top: `${region.yPct}%` }}
            >
              <span
                className={`absolute inset-1 rounded-full ${region.ringClass} ${
                  isSelected ? 'animate-ping opacity-80' : 'opacity-40 group-hover:opacity-70'
                }`}
                aria-hidden="true"
              />
              <span
                className={`relative block rounded-full border border-black/60 shadow-lg transition-transform duration-200 ${
                  region.dotClass
                } ${isSelected ? 'size-3.5 scale-110 ring-2 ring-white/80' : 'size-2.5 group-hover:scale-125'}`}
              />
              <span
                className={`pointer-events-none absolute left-1/2 -translate-x-1/2 -top-6 whitespace-nowrap rounded border border-white/15 bg-[#0B0C0F]/95 px-2 py-0.5 font-mono text-[10px] text-white transition-opacity duration-200 ${
                  isSelected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                }`}
              >
                {region.code}
              </span>
            </button>
          )
        })}

        {/* Floating Active Region Detail Card */}
        <div className="hidden sm:flex items-center justify-between gap-4 absolute bottom-4 left-4 right-4 md:right-auto md:min-w-[340px] rounded-xl border border-white/15 bg-[#0B0C0F]/90 backdrop-blur-md px-4 py-3 text-xs">
          <div className="flex items-center gap-3">
            <span className={`size-2.5 rounded-full ${active.dotClass} shrink-0`} aria-hidden="true" />
            <div>
              <div className="font-mono font-semibold text-white flex items-center gap-2">
                <Globe className="size-3.5 text-zinc-400" aria-hidden="true" />
                {active.code} · {active.name}
              </div>
              <div className="text-[#A7ABB3] text-[11px] mt-0.5">{active.role}</div>
            </div>
          </div>
          <div className="text-right font-mono shrink-0">
            <div className="text-emerald-400 font-semibold flex items-center justify-end gap-1">
              <ShieldCheck className="size-3" aria-hidden="true" />
              {active.status}
            </div>
            <div className="text-[10px] text-zinc-400">{active.latency} sync</div>
          </div>
        </div>
      </div>
    </div>
  )
}

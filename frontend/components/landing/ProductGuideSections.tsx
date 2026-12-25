'use client'

import React from 'react'
import {
  Activity,
  Bot,
  CalendarClock,
  Check,
  Cpu,
  Database,
  Lock,
  Radio,
  ShieldCheck,
  Terminal,
  Zap,
} from 'lucide-react'

const HOW_IT_WORKS_STEPS = [
  {
    step: '01',
    title: 'Connect your AWS account',
    desc: 'Link a least-privilege IAM Role (or keys) inside your isolated browser session. Encrypted at rest with Fernet — never shared across devices.',
    icon: Lock,
    detail: 'X-CloudPulse-Session · <60s setup',
  },
  {
    step: '02',
    title: 'Stream real-time telemetry',
    desc: 'CloudPulse collects live EC2, EBS, RDS, S3, Security Group, and CloudWatch P95/P99 metrics over WebSocket + PING/PONG keepalive.',
    icon: Radio,
    detail: 'Zero mock data · TCP Live',
  },
  {
    step: '03',
    title: 'Automate Turn-On & rightsizing',
    desc: 'Arm weekday Auto Turn-On schedules, on-demand Wake (+TTL), or ask the AI Copilot to audit idle nodes and generate Terraform PR diffs.',
    icon: CalendarClock,
    detail: 'DB → App waves · 1-Click Turn On',
  },
  {
    step: '04',
    title: 'Protect with SLA Watchdog',
    desc: 'Every optimization passes a pre-execution sandbox and 60-minute canary rollback window so performance never regresses.',
    icon: ShieldCheck,
    detail: 'Automatic rollback · Audited',
  },
]

const CAPABILITY_GROUPS = [
  {
    title: 'Compute & Auto Turn-On',
    subtitle: 'Eliminate idle 24/7 spend without manual team friction.',
    icon: CalendarClock,
    items: [
      'Direct 1-click Turn On for stopped EC2 instances',
      'On-Demand Wake-Up via API or Slack Webhook with auto-TTL',
      'EventBridge Scheduler + Lambda tag-driven cron blueprints',
      'AWS SSM State Manager ordered DB-before-app startup waves',
      'Queue / traffic-driven scale-from-zero (ASG / SQS / KEDA)',
      '10-minute Slack grace notifications before shutdown',
    ],
  },
  {
    title: 'Real-Time Telemetry & Sessions',
    subtitle: 'Live hypervisor and in-guest visibility with zero tab-switch flashes.',
    icon: Activity,
    items: [
      'CloudWatch CPU Avg, P95, P99, Network, and Credit Balance',
      'In-guest CloudPulse agent for real RAM and root-disk usage',
      'Session-isolated WebSocket streams with PING/PONG heartbeats',
      'Exponential reconnect backoff + visibility-aware pause/resume',
      'Instant tab-switch hydration from session snapshot cache',
      '7-day × 24-hour thermal utilization heatmaps per instance',
    ],
  },
  {
    title: 'AI FinOps Copilot & Evals',
    subtitle: 'An eval-verified multi-tool agent grounded in your live fleet.',
    icon: Bot,
    items: [
      'Live fleet & instance inspector (CPU, state, cost, Graviton)',
      'CloudTrail spike forensics attributing principal actors & events',
      'AWS catalog pricing rate cards (On-Demand, Spot, Savings Plans)',
      'Compacted multi-turn conversation memory across follow-ups',
      'Workload-aware model tier routing (Tier 0–3 cost control)',
      'Structured production traces & 100% tool/grounding eval suite',
    ],
  },
  {
    title: 'Rightsizing, Security & GitOps',
    subtitle: 'From detection to safe, reversible infrastructure-as-code PRs.',
    icon: Terminal,
    items: [
      'Percentile-based (P95/P99) EC2 & Kubernetes OpenCost sizing',
      'Orphaned EBS volume, unattached EIP & gp2 → gp3 upgrades',
      'Exposed Security Group (0.0.0.0/0 on 22/3389) alerts & revoke',
      'Automated Terraform / OpenTofu pull request diff generation',
      '5-layer pre-execution safety sandbox before stopping servers',
      '60-minute SLA canary watchdog with automatic rollback',
    ],
  },
]

const TRUST_PILLARS = [
  {
    icon: Lock,
    title: 'Isolated per-browser sessions',
    desc: 'Every browser gets a dedicated X-CloudPulse-Session persisted in the DB with Fernet encryption. Connecting an account on one device never leaks to another.',
  },
  {
    icon: Database,
    title: 'Strictly real-time AWS data',
    desc: 'No invented CPU percentages or fake placeholder spikes. If CloudWatch or the in-guest agent has no data yet, CloudPulse tells you honestly.',
  },
  {
    icon: Zap,
    title: 'Built for startups to enterprises',
    desc: 'Dual USD / INR (Lakhs & Crores) reporting, multi-region scanning, cross-tab sync, and production CI/CD guardrails out of the box.',
  },
]

export function ProductGuideSections() {
  return (
    <>
      {/* How It Works — 4-Step Flow (Luma Ring clarity) */}
      <section id="how-it-works" className="relative py-24 md:py-28 px-4 landing-animate-on-scroll border-t border-white/5">
        <div className="max-w-[1120px] mx-auto">
          <div className="text-center mb-14">
            <div className="text-[11px] uppercase tracking-[0.18em] text-[#A7ABB3] mb-4 flex items-center justify-center gap-2">
              <span className="size-1.5 rounded-full bg-white animate-pulse" />
              HOW IT WORKS
            </div>
            <h2 className="font-serif text-4xl md:text-5xl font-light mb-4 text-balance">
              From idle spend to <span className="text-zinc-400 italic">automated savings</span> in four steps
            </h2>
            <p className="text-[#A7ABB3] text-sm md:text-base max-w-[600px] mx-auto leading-relaxed">
              No juggling five dashboards, manual cron scripts, or spreadsheet guesses. Everything runs in one unified
              FinOps control plane.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
            {HOW_IT_WORKS_STEPS.map((item) => {
              const Icon = item.icon
              return (
                <div
                  key={item.step}
                  className="rounded-2xl border border-white/10 bg-white/[0.02] p-6 flex flex-col justify-between hover:border-white/25 transition-colors"
                >
                  <div>
                    <div className="flex items-center justify-between mb-5">
                      <span className="font-mono text-xs text-zinc-500">{item.step}</span>
                      <div className="size-9 rounded-lg border border-white/10 bg-white/[0.04] flex items-center justify-center">
                        <Icon className="size-4 text-white" aria-hidden="true" />
                      </div>
                    </div>
                    <h3 className="text-base font-medium text-white mb-2">{item.title}</h3>
                    <p className="text-xs md:text-sm text-[#A7ABB3] leading-relaxed">{item.desc}</p>
                  </div>
                  <div className="mt-6 pt-3 border-t border-white/10 font-mono text-[10px] uppercase tracking-wider text-zinc-400">
                    {item.detail}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* Everything CloudPulse Does — Categorized Capability Catalog */}
      <section id="capabilities" className="relative py-24 md:py-28 px-4 landing-animate-on-scroll border-t border-white/5">
        <div className="max-w-[1120px] mx-auto">
          <div className="text-center mb-14">
            <div className="text-[11px] uppercase tracking-[0.18em] text-[#A7ABB3] mb-4 flex items-center justify-center gap-2">
              <span className="size-1.5 rounded-full bg-white animate-pulse" />
              EVERYTHING INCLUDED
            </div>
            <h2 className="font-serif text-4xl md:text-5xl font-light mb-4 text-balance">
              Every cloud cost tool your team needs, <span className="text-zinc-400 italic">in one workspace</span>
            </h2>
            <p className="text-[#A7ABB3] text-sm md:text-base max-w-[620px] mx-auto leading-relaxed">
              Organized around real cloud engineering workflows — from turning off idle staging servers to shipping
              reviewed Graviton Terraform PRs.
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {CAPABILITY_GROUPS.map((group) => {
              const Icon = group.icon
              return (
                <div
                  key={group.title}
                  className="rounded-2xl border border-white/10 bg-[#101217] p-6 md:p-7 hover:border-white/25 transition-colors"
                >
                  <div className="flex items-start gap-3.5 mb-5">
                    <div className="size-10 shrink-0 rounded-xl border border-white/15 bg-white/[0.04] flex items-center justify-center">
                      <Icon className="size-5 text-white" aria-hidden="true" />
                    </div>
                    <div>
                      <h3 className="text-lg font-medium text-white">{group.title}</h3>
                      <p className="text-xs md:text-sm text-[#A7ABB3] mt-0.5">{group.subtitle}</p>
                    </div>
                  </div>
                  <ul className="space-y-2.5">
                    {group.items.map((item) => (
                      <li key={item} className="flex items-start gap-2.5 text-xs md:text-sm text-zinc-300">
                        <Check className="size-4 shrink-0 text-emerald-400 mt-0.5" aria-hidden="true" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* Privacy, Isolation & Real Data Guarantee */}
      <section className="relative py-20 md:py-24 px-4 landing-animate-on-scroll border-t border-white/5">
        <div className="max-w-[1120px] mx-auto grid grid-cols-1 md:grid-cols-3 gap-5">
          {TRUST_PILLARS.map((pillar) => {
            const Icon = pillar.icon
            return (
              <div
                key={pillar.title}
                className="rounded-2xl border border-white/10 bg-white/[0.02] p-6"
              >
                <div className="size-9 rounded-lg border border-white/15 bg-white/[0.04] flex items-center justify-center mb-4">
                  <Icon className="size-4 text-white" aria-hidden="true" />
                </div>
                <h3 className="text-base font-medium text-white mb-2">{pillar.title}</h3>
                <p className="text-xs md:text-sm text-[#A7ABB3] leading-relaxed">{pillar.desc}</p>
              </div>
            )
          })}
        </div>
      </section>
    </>
  )
}

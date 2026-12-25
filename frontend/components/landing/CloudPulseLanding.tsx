'use client'

import React, { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import {
  Activity,
  ArrowRight,
  Bot,
  CalendarClock,
  ChevronDown,
  Cpu,
  Globe,
  Menu,
  Power,
  ShieldCheck,
  Sparkles,
  Terminal,
  X,
  Zap,
} from 'lucide-react'
import { LandingAnimatedText } from './LandingAnimatedText'
import { CLOUD_REGION_NODES, CloudRegionMap } from './CloudRegionMap'
import { ProductGuideSections } from './ProductGuideSections'

function AnimatedMetric({ value }: { value: string }) {
  const [display, setDisplay] = useState(value)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const node = ref.current
    if (!node) return
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (!entry.isIntersecting) return
        const numericStr = value.replace(/[^0-9.]/g, '')
        const target = Number.parseFloat(numericStr)
        if (!Number.isFinite(target)) {
          setDisplay(value)
          observer.disconnect()
          return
        }
        const prefix = value.match(/^[^0-9]*/)?.[0] || ''
        const suffix = value.replace(/^[^0-9]*[0-9.]+/, '')
        let current = 0
        const steps = 40
        const inc = target / steps
        const timer = window.setInterval(() => {
          current += inc
          if (current >= target) {
            setDisplay(value)
            window.clearInterval(timer)
          } else {
            const formatted = target % 1 === 0 ? Math.round(current).toString() : current.toFixed(1)
            setDisplay(`${prefix}${formatted}${suffix}`)
          }
        }, 18)
        observer.disconnect()
      },
      { threshold: 0.4 }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [value])

  return <div ref={ref}>{display}</div>
}

const DYNAMIC_WORDS = ['compute', 'clusters', 'databases', 'GPU spend', 'EC2 fleets', 'workloads']

const STACK_LOGOS = [
  'AWS EC2',
  'CloudWatch',
  'EventBridge',
  'SSM State Manager',
  'Kubernetes',
  'OpenCost',
  'Terraform',
  'OpenTofu',
  'FOCUS 1.0',
  'DuckDB',
  'TimescaleDB',
  'Slack Ops',
]

const IMPACT_METRICS = [
  { label: 'OFF-HOURS SAVINGS', value: '71%', desc: 'via Auto Turn-On & Shutdown', accent: 'bg-white/70' },
  { label: 'GRAVITON ROI', value: '40%', desc: 'better price-performance', accent: 'bg-zinc-400/70' },
  { label: 'AGENT EVAL ACCURACY', value: '100%', desc: 'tool & grounding score', accent: 'bg-white/70' },
  { label: 'ROLLBACK WINDOW', value: '60m', desc: 'automated SLA watchdog', accent: 'bg-zinc-400/70' },
]

const GLOBAL_REGIONS = [
  { code: 'us-east-1', name: 'N. Virginia', role: 'Primary Control & EC2', nodes: 'Live' },
  { code: 'us-west-2', name: 'Oregon', role: 'Compute & ML Workloads', nodes: 'Live' },
  { code: 'eu-west-1', name: 'Ireland', role: 'EMEA Multi-Region Scan', nodes: 'Live' },
  { code: 'eu-central-1', name: 'Frankfurt', role: 'Compliance & FinOps', nodes: 'Live' },
  { code: 'ap-south-1', name: 'Mumbai', role: 'APAC Core Fleet', nodes: 'Live' },
  { code: 'ap-southeast-1', name: 'Singapore', role: 'Edge & Staging', nodes: 'Live' },
]

const FEATURES = [
  {
    title: 'Auto Turn-On & Schedules',
    desc: 'Stop non-prod VMs, databases, and clusters after hours and automatically wake them before teams start—zero manual friction.',
    icon: CalendarClock,
    badge: 'Wave Orchestration',
    lines: [
      '08:00 IST  →  Wave 1: RDS & Aurora pre-warm',
      '08:05 IST  →  Wave 2: ASG & EC2 Turn-On',
      '20:00 IST  →  Grace notification via Slack',
      '20:10 IST  →  Safe shutdown (0 idle hours)',
    ],
  },
  {
    title: 'Real-Time AI FinOps Copilot',
    desc: 'Multi-tool agent grounded in live AWS telemetry, CloudWatch P95/P99, CloudTrail forensics, and pricing rate cards.',
    icon: Bot,
    badge: 'Eval-Verified Agent',
    lines: [
      'tool: live_inventory_instances (realtime)',
      'prod1 (m5.2xlarge)  →  P95 CPU: 4.2%',
      'rec: migrate to m6g.2xlarge (-$112/mo)',
      'trace: logged · tier2_standard · 0 errors',
    ],
  },
  {
    title: 'Percentile-Based Rightsizing',
    desc: 'Size EC2 and Kubernetes workloads from true P95/P99 utilization and AWS Compute Optimizer rather than static guesses.',
    icon: Cpu,
    badge: 'P95 / P99 Telemetry',
    lines: [
      'x86 Baseline: m5.2xlarge ($280.32/mo)',
      'ARM64 Target: m6g.2xlarge ($168.19/mo)',
      'Est. Annual Recovery: $1,345.56/yr',
      'Safety Gate: 60m SLA Canary Watchdog',
    ],
  },
  {
    title: 'GitOps Terraform PRs',
    desc: 'Generate ready-to-merge OpenTofu and Terraform diffs with automated pre-execution sandbox checks and instant rollback.',
    icon: Terminal,
    badge: 'Zero-Downtime IaC',
    lines: [
      '- instance_type = "m5.2xlarge"',
      '+ instance_type = "t4g.medium"',
      'branch: finops/rightsize-i-03a953bd',
      'status: CI/CD plan verified · PR ready',
    ],
  },
]

const FAQS = [
  {
    q: 'How does CloudPulse protect my AWS credentials across devices?',
    a: 'Every browser uses an isolated X-CloudPulse-Session encrypted with Fernet at rest in PostgreSQL/SQLite. One visitor or device can never view or mutate another account’s session.',
  },
  {
    q: 'Does Auto Turn-On require the dashboard to stay open?',
    a: 'No. You can combine direct 1-click Turn On / Wake (+TTL) controls with generated EventBridge Scheduler + Lambda, AWS SSM State Manager, or ASG/SQS scale-from-zero blueprints.',
  },
  {
    q: 'Is the telemetry real-time or simulated?',
    a: 'CloudPulse connects directly to AWS EC2, CloudWatch, CloudTrail, EBS, S3, and RDS using your IAM Role or keys—backed by persistent WebSocket/EventBridge updates so instance state changes reflect immediately.',
  },
  {
    q: 'How does the AI FinOps Copilot avoid wrong answers?',
    a: 'The agent separates live fleet instance tools from pricing catalog lookups, preserves multi-turn conversation memory, routes workloads by tier, and is verified continuously by an automated multi-objective evaluation suite.',
  },
  {
    q: 'What happens if a rightsizing change hurts performance?',
    a: 'Every automated remediation pairs with an SLA Watchdog 60-minute canary window and rollback PR/action. If latency or P95 CPU breaches thresholds, CloudPulse reverts safely.',
  },
]

export function CloudPulseLanding() {
  const [isLoaded, setIsLoaded] = useState(false)
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [scrollY, setScrollY] = useState(0)
  const [selectedFeature, setSelectedFeature] = useState(0)
  const [autoRotateKey, setAutoRotateKey] = useState(0)
  const [wordIndex, setWordIndex] = useState(0)
  const [wordVisible, setWordVisible] = useState(true)
  const [dashboardTilt, setDashboardTilt] = useState(14)
  const [openFaq, setOpenFaq] = useState<number | null>(0)
  const [email, setEmail] = useState('')
  const [subscribed, setSubscribed] = useState(false)
  const [selectedRegion, setSelectedRegion] = useState('us-east-1')
  const dashboardRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const id = window.setInterval(() => {
      setWordVisible(false)
      window.setTimeout(() => {
        setWordIndex((prev) => (prev + 1) % DYNAMIC_WORDS.length)
        setWordVisible(true)
      }, 280)
    }, 3200)
    return () => window.clearInterval(id)
  }, [])

  useEffect(() => {
    const onScroll = () => {
      setScrollY(window.scrollY)
      if (!dashboardRef.current) return
      const rect = dashboardRef.current.getBoundingClientRect()
      const vh = window.innerHeight
      const start = vh * 0.9
      const end = vh * 0.25
      if (rect.top >= start) {
        setDashboardTilt(14)
      } else if (rect.top <= end) {
        setDashboardTilt(0)
      } else {
        const progress = (start - rect.top) / (start - end)
        setDashboardTilt(Math.max(0, 14 * (1 - progress)))
      }
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [])

  useEffect(() => {
    setIsLoaded(true)
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('animate-in')
          }
        })
      },
      { threshold: 0.1, rootMargin: '0px 0px -40px 0px' }
    )
    document.querySelectorAll('.landing-animate-on-scroll').forEach((el) => observer.observe(el))
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const timer = window.setInterval(() => {
      setSelectedFeature((prev) => (prev + 1) % FEATURES.length)
    }, 6000)
    return () => window.clearInterval(timer)
  }, [autoRotateKey])

  const scrollTo = (id: string) => {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth' })
    setIsMenuOpen(false)
  }

  return (
    <div className="relative min-h-screen bg-[#0B0C0F] text-[#F2F3F5] overflow-x-hidden selection:bg-orange-500 selection:text-white">
      {/* Floating Glass Header */}
      <header className="fixed top-6 left-6 right-6 md:right-auto z-40 border border-white/10 backdrop-blur-md bg-[#0B0C0F]/80 rounded-[16px]">
        <div className="px-5 flex items-center gap-6 h-14">
          <button
            type="button"
            onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
            className="text-base md:text-lg font-semibold font-mono tracking-tight text-white hover:text-zinc-300 transition-colors flex items-center gap-2"
          >
            <Activity className="size-4" aria-hidden="true" />
            CLOUDPULSE
          </button>

          <nav className="hidden md:flex items-center gap-7" aria-label="Primary">
            <button type="button" onClick={() => scrollTo('how-it-works')} className="text-sm text-[#A7ABB3] hover:text-white transition-colors">
              How it works
            </button>
            <button type="button" onClick={() => scrollTo('capabilities')} className="text-sm text-[#A7ABB3] hover:text-white transition-colors">
              Features
            </button>
            <button type="button" onClick={() => scrollTo('metrics')} className="text-sm text-[#A7ABB3] hover:text-white transition-colors">
              Impact
            </button>
            <button type="button" onClick={() => scrollTo('regions')} className="text-sm text-[#A7ABB3] hover:text-white transition-colors">
              Regions
            </button>
            <button type="button" onClick={() => scrollTo('faq')} className="text-sm text-[#A7ABB3] hover:text-white transition-colors">
              FAQ
            </button>
            <Link
              href="/"
              className="inline-flex items-center gap-1.5 rounded-full border border-white/20 bg-white/10 px-4 py-1.5 text-xs font-medium text-white hover:bg-white hover:text-black transition-colors"
            >
              Launch Console
              <ArrowRight className="size-3.5" aria-hidden="true" />
            </Link>
          </nav>

          <button
            type="button"
            onClick={() => setIsMenuOpen((prev) => !prev)}
            className="md:hidden ml-auto p-2 hover:bg-white/5 rounded-lg transition-colors"
            aria-label="Toggle navigation menu"
            aria-expanded={isMenuOpen}
          >
            {isMenuOpen ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
        </div>
      </header>

      {/* Mobile Fullscreen Drawer */}
      {isMenuOpen && (
        <div className="fixed inset-0 bg-[#0B0C0F]/95 backdrop-blur-md z-50 flex flex-col items-start justify-end pb-16 pt-24 px-6 gap-7">
          {[
            { label: 'Impact', id: 'metrics' },
            { label: 'Regions', id: 'regions' },
            { label: 'Platform', id: 'platform' },
            { label: 'FAQ', id: 'faq' },
          ].map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => scrollTo(item.id)}
              className="font-serif text-5xl font-light text-white hover:text-zinc-400 transition-colors"
            >
              {item.label}
            </button>
          ))}
          <Link
            href="/"
            onClick={() => setIsMenuOpen(false)}
            className="mt-4 inline-flex items-center gap-2 rounded-full bg-white text-black px-7 py-3 text-sm font-semibold"
          >
            Launch Console
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
      )}

      {/* Hero Section */}
      <section
        className={`relative min-h-screen flex flex-col items-center justify-center px-4 pt-32 pb-20 transition-all duration-[1100ms] ease-[cubic-bezier(0.16,1,0.3,1)] overflow-hidden ${
          isLoaded ? 'scale-100 opacity-100' : 'scale-[1.03] opacity-0'
        }`}
      >
        {/* Full-bleed Parallax Hero Landscape — crisp contrast & clarity */}
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none bg-cover bg-center"
          style={{
            backgroundImage: "url('/hero-landscape.jpg')",
            filter: 'contrast(1.12) saturate(1.16) brightness(1.06)',
            transform: `translateY(${scrollY * 0.24}px) scale(1.06)`,
          }}
        />
        {/* Light localized scrim only for crisp text contrast — leaves sky & clouds vivid */}
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse 68% 48% at 50% 42%, rgba(8, 12, 18, 0.38) 0%, rgba(8, 12, 18, 0.12) 60%, transparent 100%)',
          }}
        />
        {/* Smooth bottom fade into #0B0C0F only at the very bottom edge */}
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-40 bg-gradient-to-t from-[#0B0C0F] via-[#0B0C0F]/60 to-transparent pointer-events-none"
        />

        <div className="max-w-[1120px] w-full mx-auto relative z-10" style={{ transform: `translateY(${scrollY * 0.12}px)` }}>
          <div className="text-center mb-12">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/30 bg-black/40 backdrop-blur-md px-4 py-1.5 text-[11px] uppercase tracking-[0.18em] text-white font-medium mb-8 shadow-sm landing-stagger-reveal">
              <span className="size-1.5 rounded-full bg-emerald-400 animate-pulse" />
              Autonomous FinOps Control Plane
            </div>

            <h1 className="font-serif text-5xl sm:text-7xl md:text-8xl leading-[1.02] font-normal tracking-tight mb-6 text-balance text-white [text-shadow:0_4px_24px_rgba(0,0,0,0.45),0_1px_4px_rgba(0,0,0,0.55)]">
              <span
                className={`block transition-all duration-300 ${
                  wordVisible ? 'opacity-100 blur-0' : 'opacity-0 blur-md'
                }`}
              >
                Optimize <LandingAnimatedText key={wordIndex} text={DYNAMIC_WORDS[wordIndex]} />
              </span>
              <span className="block landing-stagger-reveal text-white" style={{ animationDelay: '90ms' }}>
                at scale
              </span>
            </h1>

            <p
              className="text-white text-base md:text-lg max-w-[600px] mx-auto mb-9 leading-relaxed font-normal landing-stagger-reveal [text-shadow:0_2px_14px_rgba(0,0,0,0.55)]"
              style={{ animationDelay: '180ms' }}
            >
              Real-time AWS telemetry, Auto Turn-On &amp; scheduled shutdowns, P95/P99 rightsizing, and an eval-verified
              AI FinOps Copilot — built for startups and enterprise cloud teams.
            </p>

            <div className="flex flex-wrap items-center justify-center gap-3.5 landing-stagger-reveal" style={{ animationDelay: '260ms' }}>
              <Link
                href="/"
                className="inline-flex items-center gap-2 rounded-full bg-white text-black px-8 py-3.5 text-sm font-semibold hover:bg-zinc-100 transition-all shadow-[0_8px_28px_rgba(0,0,0,0.32)] hover:scale-[1.02]"
              >
                Launch Live Console
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
              <button
                type="button"
                onClick={() => scrollTo('platform')}
                className="inline-flex items-center gap-2 rounded-full border border-white/35 bg-black/35 backdrop-blur-md px-7 py-3.5 text-sm font-medium text-white hover:bg-black/50 transition-all shadow-[0_4px_20px_rgba(0,0,0,0.25)]"
              >
                Explore Platform
              </button>
            </div>
          </div>

          {/* 3D Scroll-Tilting Live Console Preview */}
          <div ref={dashboardRef} className="mt-12 md:mt-16 landing-stagger-reveal" style={{ animationDelay: '340ms' }}>
            <div style={{ perspective: '1200px' }}>
              <div
                className="rounded-[24px] border border-white/25 bg-[#0E1015]/95 shadow-[0_24px_80px_rgba(0,0,0,0.65)] ring-1 ring-white/10 overflow-hidden transition-transform duration-100 ease-linear"
                style={{
                  transform: `rotateX(${dashboardTilt}deg)`,
                  transformStyle: 'preserve-3d',
                }}
              >
                <div className="flex items-center justify-between px-5 py-3.5 border-b border-white/10 bg-black/40">
                  <div className="flex items-center gap-2">
                    <span className="size-2.5 rounded-full bg-white/30" />
                    <span className="size-2.5 rounded-full bg-white/20" />
                    <span className="size-2.5 rounded-full bg-white/10" />
                    <span className="ml-3 text-[11px] font-mono text-zinc-400">cloudpulse // live-inventory.console</span>
                  </div>
                  <span className="text-[10px] font-mono uppercase tracking-wider text-zinc-300 border border-white/15 rounded-full px-2.5 py-0.5">
                    TCP Live Stream
                  </span>
                </div>

                <div className="p-5 md:p-7 grid grid-cols-1 md:grid-cols-3 gap-4">
                  {[
                    { label: 'Active Monthly Run-Rate', value: '$4,280', delta: '-34% projected' },
                    { label: 'Recoverable Waste / mo', value: '$1,460', delta: '12 quick wins' },
                    { label: 'Scheduled Auto Turn-On', value: '08:00 IST', delta: 'DB → App wave' },
                  ].map((kpi) => (
                    <div key={kpi.label} className="rounded-xl border border-white/10 bg-white/[0.03] p-4">
                      <div className="text-[10px] uppercase tracking-[0.14em] text-zinc-400">{kpi.label}</div>
                      <div className="mt-2 font-mono text-2xl md:text-3xl font-semibold text-white">{kpi.value}</div>
                      <div className="mt-1 text-xs text-zinc-400">{kpi.delta}</div>
                    </div>
                  ))}
                </div>

                <div className="px-5 pb-6 md:px-7 md:pb-7">
                  <div className="rounded-xl border border-white/10 bg-black/40 overflow-x-auto">
                    <table className="w-full text-left text-xs font-mono">
                      <thead className="border-b border-white/10 text-zinc-400">
                        <tr>
                          <th className="py-2.5 px-4">Instance</th>
                          <th className="py-2.5 px-4">State</th>
                          <th className="py-2.5 px-4">Type</th>
                          <th className="py-2.5 px-4">P95 CPU</th>
                          <th className="py-2.5 px-4 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/5 text-zinc-200">
                        <tr>
                          <td className="py-2.5 px-4">prod1 (i-03a953bd...)</td>
                          <td className="py-2.5 px-4 text-white">● running</td>
                          <td className="py-2.5 px-4">m5.2xlarge</td>
                          <td className="py-2.5 px-4">4.2%</td>
                          <td className="py-2.5 px-4 text-right text-zinc-300">Graviton m6g (-$112/mo)</td>
                        </tr>
                        <tr>
                          <td className="py-2.5 px-4">staging-worker</td>
                          <td className="py-2.5 px-4 text-zinc-400">○ stopped</td>
                          <td className="py-2.5 px-4">t3.micro</td>
                          <td className="py-2.5 px-4">0.0%</td>
                          <td className="py-2.5 px-4 text-right text-white">
                            <span className="inline-flex items-center gap-1 rounded border border-white/20 bg-white/10 px-2 py-0.5">
                              <Power className="size-3" /> Turn On
                            </span>
                          </td>
                        </tr>
                        <tr>
                          <td className="py-2.5 px-4">ml-batch-pool</td>
                          <td className="py-2.5 px-4 text-white">● scheduled</td>
                          <td className="py-2.5 px-4">g5.xlarge</td>
                          <td className="py-2.5 px-4">11.8%</td>
                          <td className="py-2.5 px-4 text-right text-zinc-300">Auto-TTL 60m</td>
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Infinite Stack Marquee */}
      <section className="relative py-10 border-y border-white/5 bg-[#0B0C0F] overflow-hidden">
        <p className="text-center text-[11px] uppercase tracking-[0.22em] text-[#A7ABB3] mb-6">
          Built on production cloud-native &amp; FinOps standards
        </p>
        <div className="landing-marquee">
          <div className="landing-marquee-track">
            {[...STACK_LOGOS, ...STACK_LOGOS].map((label, i) => (
              <div
                key={`${label}-${i}`}
                className="px-9 flex items-center gap-2 text-sm font-mono tracking-wider text-zinc-500 whitespace-nowrap"
              >
                <span className="size-1 rounded-full bg-zinc-600" aria-hidden="true" />
                {label}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* How It Works, Full Capability Catalog & Privacy/Isolation Guarantee */}
      <ProductGuideSections />

      {/* Impact Metrics */}
      <section id="metrics" className="relative py-24 md:py-32 px-4 landing-animate-on-scroll">
        <div className="max-w-[1120px] w-full mx-auto">
          <h2 className="font-serif text-4xl md:text-5xl font-light mb-5 text-center text-balance">
            Engineering <span className="text-zinc-400 italic">Impact</span> at Scale
          </h2>
          <p className="text-[#A7ABB3] text-sm md:text-base mb-14 text-center max-w-[580px] mx-auto leading-relaxed">
            Measurable savings without sacrificing reliability, developer velocity, or multi-device credential isolation.
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-12 max-w-[820px] mx-auto">
            {IMPACT_METRICS.map((m) => (
              <div key={m.label} className="p-8 md:p-10 text-center border-b border-white/10">
                <div className="text-[11px] uppercase tracking-[0.16em] text-[#A7ABB3] mb-4 flex items-center justify-center gap-2">
                  <span className={`size-1.5 rounded-full ${m.accent}`} aria-hidden="true" />
                  {m.label}
                </div>
                <div className="font-serif text-6xl md:text-7xl font-light text-white leading-none">
                  <AnimatedMetric value={m.value} />
                </div>
                <div className="text-xs text-[#A7ABB3] mt-3">{m.desc}</div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Global Regions Coverage */}
      <section id="regions" className="relative py-20 md:py-28 px-4 landing-animate-on-scroll border-t border-white/5">
        <div className="max-w-[1120px] mx-auto">
          <div className="text-center mb-14">
            <div className="text-[11px] uppercase tracking-[0.18em] text-[#A7ABB3] mb-5 flex items-center justify-center gap-2">
              <span className="size-1.5 rounded-full bg-white animate-pulse" />
              GLOBAL MULTI-REGION COVERAGE
            </div>
            <h2 className="font-serif text-4xl md:text-5xl font-light mb-5 text-balance">
              Scan Every Region in Real Time
            </h2>
            <p className="text-[#A7ABB3] text-sm md:text-base max-w-[580px] mx-auto leading-relaxed">
              Automatically discover orphaned volumes, idle compute, unattached IPs, and exposed security groups across
              every active AWS region.
            </p>
          </div>

          <div className="mb-8">
            <CloudRegionMap
              selectedCode={selectedRegion}
              onSelectRegion={setSelectedRegion}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {CLOUD_REGION_NODES.map((region) => {
              const active = selectedRegion === region.code
              return (
                <button
                  key={region.code}
                  type="button"
                  onClick={() => setSelectedRegion(region.code)}
                  onMouseEnter={() => setSelectedRegion(region.code)}
                  className={`text-left rounded-xl border p-4 transition-colors ${
                    active
                      ? 'border-white/35 bg-white/[0.06]'
                      : 'border-white/10 bg-white/[0.02] hover:border-white/25'
                  }`}
                >
                  <div className="flex items-center justify-between mb-2">
                    <span className="inline-flex items-center gap-2 font-mono text-xs text-white">
                      <span className={`size-2 rounded-full ${region.dotClass}`} aria-hidden="true" />
                      {region.code}
                    </span>
                    <span className="text-[10px] font-mono text-zinc-400">{region.latency}</span>
                  </div>
                  <div className="text-sm font-medium text-white">{region.name}</div>
                  <div className="text-[11px] text-[#A7ABB3] mt-0.5">{region.role}</div>
                </button>
              )
            })}
          </div>
        </div>
      </section>

      {/* Interactive 4-Pillar Platform Stack */}
      <section id="platform" className="relative py-24 md:py-32 px-4 landing-animate-on-scroll border-t border-white/5">
        <div className="max-w-[1120px] mx-auto grid grid-cols-1 md:grid-cols-2 gap-12 md:gap-16 items-center">
          <div>
            <div className="text-[11px] uppercase tracking-[0.18em] text-[#A7ABB3] mb-5 flex items-center gap-2">
              <span className="size-1.5 rounded-full bg-white animate-pulse" />
              CLOUDPULSE PLATFORM
            </div>
            <h2 className="font-serif text-4xl md:text-5xl font-light mb-6 text-balance">
              Every wasted hour <span className="text-zinc-400 italic">accounted for</span>
            </h2>
            <p className="text-[#A7ABB3] text-base leading-relaxed mb-10">
              Unify scheduling, real-time telemetry, AI-assisted rightsizing, and safe GitOps automation in one
              low-latency control plane.
            </p>

            <div className="space-y-4">
              {FEATURES.map((f, i) => {
                const Icon = f.icon
                const active = selectedFeature === i
                return (
                  <button
                    key={f.title}
                    type="button"
                    onClick={() => {
                      setSelectedFeature(i)
                      setAutoRotateKey((prev) => prev + 1)
                    }}
                    className={`relative w-full text-left flex gap-4 items-start p-4 rounded-xl border transition-colors overflow-hidden ${
                      active ? 'border-white/30 bg-white/[0.04]' : 'border-white/10 hover:border-white/20'
                    }`}
                  >
                    <Icon className={`size-5 shrink-0 mt-0.5 ${active ? 'text-white' : 'text-zinc-500'}`} aria-hidden="true" />
                    <div className="flex-1">
                      <div className="text-sm md:text-base font-medium text-white">{f.title}</div>
                      <p className="text-xs md:text-sm text-[#A7ABB3] mt-1 leading-relaxed">{f.desc}</p>
                    </div>
                    {active && (
                      <div className="absolute bottom-0 left-0 right-0 h-[2px] bg-white/10">
                        <div key={`${i}-${autoRotateKey}`} className="h-full bg-white landing-progress-bar" />
                      </div>
                    )}
                  </button>
                )
              })}
            </div>
          </div>

          <div className="relative min-h-[360px]">
            {FEATURES.map((f, i) => {
              const pos = (i - selectedFeature + FEATURES.length) % FEATURES.length
              const isActive = pos === 0
              return (
                <div
                  key={f.title}
                  className="absolute inset-0 rounded-2xl border border-white/15 bg-[#121419] p-6 md:p-8 flex flex-col justify-between transition-all duration-500 ease-out"
                  style={{
                    zIndex: FEATURES.length - pos,
                    transform: `translateX(${pos * 14}px) scale(${1 - pos * 0.03})`,
                    opacity: isActive ? 1 : Math.max(0.15, 0.55 - pos * 0.16),
                  }}
                >
                  <div>
                    <div className="flex items-center justify-between mb-6">
                      <span className="inline-flex items-center gap-1.5 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-[10px] font-mono uppercase tracking-wider text-zinc-300">
                        <Sparkles className="size-3" aria-hidden="true" />
                        {f.badge}
                      </span>
                      <Zap className="size-4 text-zinc-500" aria-hidden="true" />
                    </div>
                    <h3 className="font-serif text-2xl md:text-3xl font-light text-white mb-3">{f.title}</h3>
                    <p className="text-sm text-[#A7ABB3] leading-relaxed">{f.desc}</p>
                  </div>

                  <div className="mt-8 rounded-xl border border-white/10 bg-black/50 p-4 font-mono text-xs space-y-2">
                    {f.lines.map((line) => (
                      <div key={line} className="text-zinc-300 flex items-center gap-2">
                        <span className="text-zinc-600">&gt;</span>
                        <span>{line}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* FAQ Accordion */}
      <section id="faq" className="relative py-24 md:py-32 px-4 landing-animate-on-scroll border-t border-white/5">
        <div className="max-w-[800px] mx-auto">
          <div className="text-center mb-14">
            <div className="text-[11px] uppercase tracking-[0.18em] text-[#A7ABB3] mb-5 flex items-center justify-center gap-2">
              <span className="size-1.5 rounded-full bg-white animate-pulse" />
              FREQUENTLY ASKED QUESTIONS
            </div>
            <h2 className="font-serif text-4xl md:text-5xl font-light mb-4">
              Got <span className="text-zinc-400 italic">questions</span>?
            </h2>
            <p className="text-[#A7ABB3] text-sm md:text-base">
              Everything you need to know about running CloudPulse in production.
            </p>
          </div>

          <div className="space-y-3">
            {FAQS.map((item, i) => {
              const open = openFaq === i
              return (
                <div key={item.q} className="border border-white/10 rounded-xl overflow-hidden hover:border-white/20 transition-colors">
                  <button
                    type="button"
                    aria-expanded={open}
                    onClick={() => setOpenFaq(open ? null : i)}
                    className="w-full flex items-center justify-between p-5 md:p-6 text-left"
                  >
                    <span className="text-sm md:text-base font-medium text-white pr-4">{item.q}</span>
                    <ChevronDown
                      className={`size-4 shrink-0 text-zinc-400 transition-transform duration-300 ${open ? 'rotate-180' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                  <div
                    className={`overflow-hidden transition-all duration-300 ease-in-out ${
                      open ? 'max-h-[300px] opacity-100' : 'max-h-0 opacity-0'
                    }`}
                  >
                    <p className="px-5 md:px-6 pb-5 md:pb-6 text-sm text-[#A7ABB3] leading-relaxed">{item.a}</p>
                  </div>
                </div>
              )
            })}
          </div>
        </div>
      </section>

      {/* Final CTA */}
      <section className="relative py-28 md:py-36 px-4 landing-animate-on-scroll border-t border-white/5 overflow-hidden">
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-[radial-gradient(circle_at_center,rgba(255,255,255,0.09),transparent_65%)] pointer-events-none"
        />
        <div className="max-w-[780px] mx-auto text-center relative z-10">
          <div className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-4 py-1.5 text-xs text-zinc-300 mb-7">
            <ShieldCheck className="size-3.5" aria-hidden="true" />
            Encrypted Per-Browser Isolation
          </div>
          <h2 className="font-serif text-4xl md:text-6xl font-light leading-[1.08] mb-6 text-balance">
            Stop paying for idle cloud capacity tonight
          </h2>
          <p className="text-[#A7ABB3] text-base md:text-lg mb-10 max-w-[540px] mx-auto leading-relaxed">
            Connect your AWS account in under a minute to inspect live telemetry, arm Auto Turn-On schedules, and ship
            safe Terraform optimizations.
          </p>
          <Link
            href="/"
            className="inline-flex items-center gap-2 rounded-full bg-white text-black px-9 py-4 text-sm font-semibold hover:bg-zinc-200 transition-colors"
          >
            Launch CloudPulse Console
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
        </div>
      </section>

      {/* Footer */}
      <footer className="relative px-4 border-t border-white/5 py-12 bg-[#0B0C0F]">
        <div className="max-w-[1120px] mx-auto">
          <div className="grid grid-cols-1 md:grid-cols-4 gap-10 mb-12">
            <div className="space-y-3">
              <div className="text-base font-semibold font-mono text-white flex items-center gap-2">
                <Activity className="size-4" aria-hidden="true" />
                CLOUDPULSE
              </div>
              <p className="text-xs text-[#A7ABB3] leading-relaxed">
                Real-time cloud cost optimization, Auto Turn-On automation, and eval-verified FinOps AI.
              </p>
            </div>

            <div className="space-y-3">
              <div className="text-[11px] uppercase tracking-[0.16em] text-white font-semibold">Platform</div>
              <div className="flex flex-col gap-2 text-sm text-[#A7ABB3]">
                <button type="button" onClick={() => scrollTo('metrics')} className="text-left hover:text-white transition-colors">Impact</button>
                <button type="button" onClick={() => scrollTo('regions')} className="text-left hover:text-white transition-colors">Regions</button>
                <button type="button" onClick={() => scrollTo('platform')} className="text-left hover:text-white transition-colors">Capabilities</button>
                <Link href="/" className="hover:text-white transition-colors">Live Console</Link>
              </div>
            </div>

            <div className="space-y-3">
              <div className="text-[11px] uppercase tracking-[0.16em] text-white font-semibold">Architecture</div>
              <div className="flex flex-col gap-2 text-sm text-[#A7ABB3]">
                <span>EventBridge + Lambda</span>
                <span>AWS SSM State Manager</span>
                <span>Kubernetes / OpenCost</span>
                <span>FOCUS 1.0 Lakehouse</span>
              </div>
            </div>

            <div className="space-y-3">
              <div className="text-[11px] uppercase tracking-[0.16em] text-white font-semibold">Updates</div>
              <p className="text-xs text-[#A7ABB3]">Get FinOps release notes and optimization playbooks.</p>
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  if (email.trim()) {
                    setSubscribed(true)
                    setEmail('')
                  }
                }}
                className="flex flex-col gap-2"
              >
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@company.com"
                  aria-label="Email address"
                  className="px-3.5 py-2 bg-white/5 border border-white/10 rounded-lg text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-white/40"
                />
                <button
                  type="submit"
                  className="px-3.5 py-2 rounded-lg text-xs font-medium bg-white text-black hover:bg-zinc-200 transition-colors"
                >
                  {subscribed ? 'Subscribed' : 'Subscribe'}
                </button>
              </form>
            </div>
          </div>

          <div className="border-t border-white/5 pt-6 flex flex-col sm:flex-row justify-between items-center gap-3 text-xs text-[#A7ABB3]">
            <div>© {new Date().getFullYear()} CloudPulse. All rights reserved.</div>
            <div className="flex gap-6">
              <Link href="/" className="hover:text-white transition-colors">Dashboard</Link>
              <button type="button" onClick={() => scrollTo('faq')} className="hover:text-white transition-colors">FAQ</button>
            </div>
          </div>
        </div>
      </footer>
    </div>
  )
}

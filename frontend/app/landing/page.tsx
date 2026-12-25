import type { Metadata } from 'next'
import { CloudPulseLanding } from '@/components/landing/CloudPulseLanding'

export const metadata: Metadata = {
  title: 'CloudPulse — Autonomous Cloud Cost Optimization & FinOps Control Plane',
  description:
    'Real-time AWS telemetry, Auto Turn-On & scheduled shutdowns, P95/P99 rightsizing, GitOps Terraform PRs, and an eval-verified AI FinOps Copilot.',
}

export default function LandingPage() {
  return <CloudPulseLanding />
}

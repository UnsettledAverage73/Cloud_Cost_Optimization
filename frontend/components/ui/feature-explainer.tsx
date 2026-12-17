'use client'

import React from 'react'

export type ExplainerPlacement = 'top' | 'bottom' | 'left' | 'right'

export interface FeatureExplainerProps {
  children: React.ReactNode
  featureKey?: string
  title?: string
  category?: 'FinOps' | 'Security' | 'Architecture' | 'Performance' | 'Reliability' | 'DevOps'
  description?: string
  impact?: string
  tip?: string
  simpleText?: string
  placement?: ExplainerPlacement
  disabled?: boolean
  className?: string
  delayMs?: number
  showInfoIcon?: boolean
}

/**
 * Pass-through wrapper: hover/focus help popups have been disabled across sections.
 */
export function FeatureExplainer({ children, className = '' }: FeatureExplainerProps) {
  if (className) {
    return <div className={className}>{children}</div>
  }
  return <>{children}</>
}

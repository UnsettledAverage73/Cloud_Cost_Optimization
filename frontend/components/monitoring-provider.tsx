'use client'

import { useEffect } from 'react'
import { monitoring } from '@/lib/monitoring/logger'
import { installSessionFetchInterceptor } from '@/lib/session'

if (typeof window !== 'undefined') {
  installSessionFetchInterceptor()
}

export function MonitoringProvider({ children }: { children: React.ReactNode }) {
  useEffect(() => {
    installSessionFetchInterceptor()
    monitoring.init()
  }, [])

  return <>{children}</>
}

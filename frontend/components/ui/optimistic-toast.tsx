'use client'

import React, { createContext, useContext, useState, useCallback, useEffect, useRef, ReactNode } from 'react'
import { CheckCircle2, AlertCircle, Zap, X, ShieldCheck } from 'lucide-react'

export interface OptimisticToastItem {
  id: string
  title: string
  description?: string
  type?: 'success' | 'info' | 'warning' | 'error' | 'security'
  duration?: number
}

interface OptimisticToastContextType {
  toast: (options: Omit<OptimisticToastItem, 'id'>) => void
  dismiss: (id: string) => void
}

const OptimisticToastContext = createContext<OptimisticToastContextType | null>(null)

export function useOptimisticToast() {
  const ctx = useContext(OptimisticToastContext)
  if (!ctx) {
    return {
      toast: () => {},
      dismiss: () => {},
    }
  }
  return ctx
}

export function OptimisticToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<OptimisticToastItem[]>([])
  const timersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map())

  useEffect(() => {
    const timers = timersRef.current
    return () => {
      timers.forEach((timer) => clearTimeout(timer))
      timers.clear()
    }
  }, [])

  const dismiss = useCallback((id: string) => {
    const existing = timersRef.current.get(id)
    if (existing) {
      clearTimeout(existing)
      timersRef.current.delete(id)
    }
    setToasts((prev) => prev.filter((t) => t.id !== id))
  }, [])

  const toast = useCallback(
    ({ title, description, type = 'success', duration = 3800 }: Omit<OptimisticToastItem, 'id'>) => {
      const id = `toast-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
      setToasts((prev) => [
        ...prev.slice(-3),
        { id, title, description, type, duration },
      ])

      if (duration > 0) {
        const timer = setTimeout(() => {
          dismiss(id)
        }, duration)
        timersRef.current.set(id, timer)
      }
    },
    [dismiss]
  )

  return (
    <OptimisticToastContext.Provider value={{ toast, dismiss }}>
      {children}
      {/* Accessible Floating Toast Region (high contrast in both Light and Dark mode) */}
      <div
        aria-live="polite"
        aria-relevant="additions text"
        className="fixed bottom-5 right-5 z-50 flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0"
      >
        {toasts.map((t) => {
          const isSuccess = t.type === 'success'
          const isSecurity = t.type === 'security'
          const isWarning = t.type === 'warning'
          const isError = t.type === 'error'

          const borderStyle = isSuccess
            ? 'border-emerald-500/40 bg-card/95 text-card-foreground shadow-lg'
            : isSecurity
              ? 'border-cyan-500/40 bg-card/95 text-card-foreground shadow-lg'
              : isWarning
                ? 'border-amber-500/40 bg-card/95 text-card-foreground shadow-lg'
                : isError
                  ? 'border-rose-500/40 bg-card/95 text-card-foreground shadow-lg'
                  : 'border-border bg-card/95 text-card-foreground shadow-lg'

          const iconColor = isSuccess
            ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/25'
            : isSecurity
              ? 'text-cyan-600 dark:text-cyan-400 bg-cyan-500/10 border-cyan-500/25'
              : isWarning
                ? 'text-amber-600 dark:text-amber-400 bg-amber-500/10 border-amber-500/25'
                : isError
                  ? 'text-rose-600 dark:text-rose-400 bg-rose-500/10 border-rose-500/25'
                  : 'text-sky-600 dark:text-sky-400 bg-sky-500/10 border-sky-500/25'

          return (
            <div
              key={t.id}
              role={isError ? 'alert' : 'status'}
              className={`pointer-events-auto flex items-start gap-3 rounded-xl border p-3.5 backdrop-blur-md transition-all ${borderStyle}`}
            >
              <div className={`flex size-8 shrink-0 items-center justify-center rounded-lg border ${iconColor}`}>
                {isSuccess && <CheckCircle2 className="size-4" aria-hidden="true" />}
                {isSecurity && <ShieldCheck className="size-4" aria-hidden="true" />}
                {isWarning && <AlertCircle className="size-4" aria-hidden="true" />}
                {isError && <AlertCircle className="size-4" aria-hidden="true" />}
                {t.type === 'info' && <Zap className="size-4" aria-hidden="true" />}
              </div>
              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-semibold text-card-foreground tracking-tight">{t.title}</span>
                  <span className="inline-block size-1.5 rounded-full bg-current opacity-50" aria-hidden="true" />
                </div>
                {t.description && (
                  <p className="mt-0.5 text-[11px] leading-relaxed text-muted-foreground break-words">
                    {t.description}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => dismiss(t.id)}
                className="size-6 -mr-1 -mt-1 flex items-center justify-center rounded-md text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
                aria-label="Dismiss notification"
              >
                <X className="size-3.5" aria-hidden="true" />
              </button>
            </div>
          )
        })}
      </div>
    </OptimisticToastContext.Provider>
  )
}

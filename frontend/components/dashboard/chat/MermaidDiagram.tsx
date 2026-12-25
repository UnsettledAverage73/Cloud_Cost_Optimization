'use client'

import React, { useEffect, useId, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, Code2, Copy, Eye } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard'
import { buildMermaidConfig, enhanceMermaidChart, type DiagramRole } from '@/lib/mermaid-theme'
import { sanitizeSvg } from '@/lib/sanitize'
import { useDashboardStore } from '@/stores/useDashboardStore'

interface MermaidDiagramProps {
  chart: string
  id?: string
}

const ROLE_META: Record<DiagramRole, { label: string; dotClass: string }> = {
  baseline: { label: 'Current / Source', dotClass: 'bg-slate-500' },
  target: { label: 'Target / Action', dotClass: 'bg-blue-600 dark:bg-sky-400' },
  savings: { label: 'Savings / Outcome', dotClass: 'bg-emerald-600 dark:bg-emerald-400' },
  warning: { label: 'Guardrail / Alert', dotClass: 'bg-amber-600 dark:bg-amber-400' },
}

export function MermaidDiagram({ chart, id }: MermaidDiagramProps) {
  const light = useDashboardStore((s) => s.light)
  const copyHelper = useCopyToClipboard()
  const containerRef = useRef<HTMLDivElement>(null)
  const [svg, setSvg] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [showRaw, setShowRaw] = useState(false)

  const reactId = useId()
  const safeReactId = useMemo(() => `mermaid-${reactId.replace(/[^a-zA-Z0-9_-]/g, '')}`, [reactId])
  const uniqueBaseId = useMemo(() => {
    const suffix = id ? `-${id.replace(/[^a-zA-Z0-9_-]/g, '')}` : ''
    return `${safeReactId}${suffix}`
  }, [id, safeReactId])

  const enhanced = useMemo(() => enhanceMermaidChart(chart, light), [chart, light])

  useEffect(() => {
    let isMounted = true

    const renderChart = async () => {
      try {
        setError(null)
        const mermaid = (await import('mermaid')).default
        mermaid.initialize(buildMermaidConfig(light))

        // Unique per-theme render ID prevents Mermaid DOM cache collisions on theme switch
        const renderId = `${uniqueBaseId}-${light ? 'l' : 'd'}`
        const { svg: renderedSvg } = await mermaid.render(renderId, enhanced.source)

        if (isMounted) {
          setSvg(sanitizeSvg(renderedSvg))
        }
      } catch (err) {
        if (isMounted) {
          setError(err instanceof Error ? err.message : 'Failed to render diagram')
        }
      }
    }

    void renderChart()

    return () => {
      isMounted = false
    }
  }, [enhanced.source, light, uniqueBaseId])

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-border bg-card shadow-xs">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2 font-mono text-[11px] font-semibold text-foreground">
            <span className="size-2 rounded-full bg-blue-600 dark:bg-sky-400" aria-hidden="true" />
            <span>Architecture Topology Diagram</span>
          </div>
          {enhanced.rolesUsed.length > 0 && !showRaw && !error && (
            <div className="hidden sm:flex items-center gap-2.5 text-[10px] text-muted-foreground">
              {enhanced.rolesUsed.map((role) => (
                <span key={role} className="inline-flex items-center gap-1">
                  <span className={`size-1.5 rounded-full ${ROLE_META[role].dotClass}`} aria-hidden="true" />
                  <span>{ROLE_META[role].label}</span>
                </span>
              ))}
            </div>
          )}
        </div>

        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setShowRaw(!showRaw)}
            className="h-6 px-2 text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted"
          >
            {showRaw ? (
              <Eye className="mr-1 size-3" aria-hidden="true" />
            ) : (
              <Code2 className="mr-1 size-3" aria-hidden="true" />
            )}
            {showRaw ? 'Preview' : 'Mermaid Source'}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            aria-label="Copy Mermaid diagram source"
            onClick={() => void copyHelper.copy(chart)}
            className="h-6 px-2 text-[10px] text-muted-foreground hover:text-foreground hover:bg-muted"
          >
            {copyHelper.copied ? (
              <Check className="mr-1 size-3 text-emerald-700 dark:text-emerald-300" aria-hidden="true" />
            ) : (
              <Copy className="mr-1 size-3" aria-hidden="true" />
            )}
            {copyHelper.copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
      </div>

      {/* Main Diagram Canvas with Subtle Architectural Dot Grid */}
      <div
        className={`p-4 sm:p-6 ${
          showRaw
            ? 'bg-card'
            : light
            ? 'bg-slate-50/70 [background-image:radial-gradient(#cbd5e1_0.8px,transparent_0.8px)] [background-size:16px_16px]'
            : 'bg-zinc-950 [background-image:radial-gradient(#27272a_0.8px,transparent_0.8px)] [background-size:16px_16px]'
        }`}
      >
        {showRaw ? (
          <pre className="overflow-x-auto rounded-lg border border-border bg-zinc-950 p-3 font-mono text-xs text-zinc-100">
            {chart}
          </pre>
        ) : error ? (
          <div
            role="alert"
            className="flex flex-col gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-900 dark:text-amber-200"
          >
            <div className="flex items-center gap-2 font-medium">
              <AlertTriangle className="size-4 shrink-0" aria-hidden="true" />
              <span>Diagram Syntax Fallback</span>
            </div>
            <pre className="overflow-x-auto font-mono text-xs text-foreground">{chart}</pre>
          </div>
        ) : svg ? (
          <div
            ref={containerRef}
            className="flex justify-center overflow-x-auto py-1 [&>svg]:max-w-full [&>svg]:h-auto [&_.node_rect]:[rx:8px] [&_.node_rect]:[ry:8px] [&_.node_text]:font-semibold [&_.edgeLabel_rect]:[rx:4px] [&_.edgeLabel_rect]:[ry:4px] [&_.edgeLabel_text]:font-medium [&_.edgePath_.path]:[stroke-width:1.75px]"
            dangerouslySetInnerHTML={{ __html: svg }}
          />
        ) : (
          <div
            role="status"
            aria-busy="true"
            className="flex items-center justify-center py-8 text-xs text-muted-foreground animate-pulse font-mono"
          >
            Rendering architectural topology...
          </div>
        )}
      </div>
    </div>
  )
}

export default MermaidDiagram

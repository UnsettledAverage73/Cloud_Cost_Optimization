'use client'

import React from 'react'
import { AlertTriangle, Info, Lightbulb, ShieldAlert } from 'lucide-react'
import { CodeBlock } from './CodeBlock'
import { MermaidDiagram } from './MermaidDiagram'

interface RichChatRendererProps {
  content: string
}

type AlertKind = 'note' | 'warning' | 'tip' | 'important'

const ALERT_STYLES: Record<
  AlertKind,
  { container: string; iconWrap: string; label: string; Icon: typeof Info }
> = {
  note: {
    container: 'border-sky-500/30 bg-sky-500/5',
    iconWrap: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
    label: 'text-sky-800 dark:text-sky-300',
    Icon: Info,
  },
  tip: {
    container: 'border-emerald-500/30 bg-emerald-500/5',
    iconWrap: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
    label: 'text-emerald-800 dark:text-emerald-300',
    Icon: Lightbulb,
  },
  warning: {
    container: 'border-amber-500/30 bg-amber-500/5',
    iconWrap: 'border-amber-500/30 bg-amber-500/10 text-amber-800 dark:text-amber-300',
    label: 'text-amber-900 dark:text-amber-300',
    Icon: AlertTriangle,
  },
  important: {
    container: 'border-rose-500/30 bg-rose-500/5',
    iconWrap: 'border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300',
    label: 'text-rose-800 dark:text-rose-300',
    Icon: ShieldAlert,
  },
}

function formatInline(text: string): React.ReactNode {
  if (!text) return null
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*|\*[^*]+\*)/g)

  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 1) {
      return (
        <code
          key={idx}
          className="rounded border border-border bg-muted px-1.5 py-0.5 font-mono text-xs text-foreground font-medium"
        >
          {part.slice(1, -1)}
        </code>
      )
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 3) {
      return (
        <strong key={idx} className="font-semibold text-foreground">
          {part.slice(2, -2)}
        </strong>
      )
    }
    if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
      return (
        <em key={idx} className="italic text-foreground">
          {part.slice(1, -1)}
        </em>
      )
    }
    return part
  })
}

function normalizeAlertKind(raw: string): AlertKind {
  const lower = raw.toLowerCase()
  if (lower === 'warning' || lower === 'caution') return 'warning'
  if (lower === 'tip') return 'tip'
  if (lower === 'important') return 'important'
  return 'note'
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim()
  if (!trimmed.includes('|') || !trimmed.includes('-')) return false
  const cells = trimmed.replace(/^\|/, '').replace(/\|$/, '').split('|')
  return cells.length > 0 && cells.every((c) => /^:?-+:?$/.test(c.trim()))
}

function splitTableRow(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, '')
    .replace(/\|$/, '')
    .split('|')
    .map((cell) => cell.trim())
}

export function RichChatRenderer({ content }: RichChatRendererProps) {
  if (!content) return null

  const blocks: Array<{
    type: 'text' | 'code' | 'mermaid' | 'alert' | 'table'
    language?: string
    alertType?: AlertKind
    content: string
    headers?: string[]
    rows?: string[][]
  }> = []

  const lines = content.split('\n')
  let currentCode: string[] = []
  let currentLang = ''
  let inCodeBlock = false
  let currentText: string[] = []
  let inAlert = false
  let currentAlert: string[] = []
  let currentAlertType: AlertKind = 'note'

  const flushText = () => {
    if (currentText.length > 0) {
      blocks.push({ type: 'text', content: currentText.join('\n') })
      currentText = []
    }
  }

  const flushAlert = () => {
    if (currentAlert.length > 0) {
      blocks.push({
        type: 'alert',
        alertType: currentAlertType,
        content: currentAlert.join('\n'),
      })
      currentAlert = []
      inAlert = false
    }
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    const trimmed = line.trim()

    if (trimmed.startsWith('```')) {
      if (inAlert) flushAlert()

      if (inCodeBlock) {
        const codeContent = currentCode.join('\n')
        if (currentLang.toLowerCase() === 'mermaid') {
          blocks.push({ type: 'mermaid', content: codeContent })
        } else {
          blocks.push({ type: 'code', language: currentLang || 'text', content: codeContent })
        }
        currentCode = []
        currentLang = ''
        inCodeBlock = false
      } else {
        flushText()
        currentLang = trimmed.slice(3).trim()
        inCodeBlock = true
      }
      continue
    }

    if (inCodeBlock) {
      currentCode.push(line)
      continue
    }

    if (trimmed.startsWith('> [!') || trimmed.startsWith('>[!')) {
      flushText()
      inAlert = true
      const alertMatch = trimmed.match(/>\s*\[!(NOTE|WARNING|TIP|IMPORTANT|CAUTION)\]/i)
      currentAlertType = normalizeAlertKind(alertMatch ? alertMatch[1] : 'note')
      continue
    }

    if (inAlert) {
      if (trimmed.startsWith('>')) {
        currentAlert.push(trimmed.replace(/^>\s?/, ''))
        continue
      }
      flushAlert()
    }

    // Detect GFM Markdown table: header line with '|' followed by separator line '|:---|:---|'
    if (
      trimmed.includes('|') &&
      i + 1 < lines.length &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      flushText()
      const headers = splitTableRow(line)
      const rows: string[][] = []
      i += 2 // skip separator line
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]))
        i += 1
      }
      i -= 1 // loop will increment
      blocks.push({ type: 'table', content: '', headers, rows })
      continue
    }

    currentText.push(line)
  }

  if (inCodeBlock) {
    const codeContent = currentCode.join('\n')
    if (currentLang.toLowerCase() === 'mermaid') {
      blocks.push({ type: 'mermaid', content: codeContent })
    } else {
      blocks.push({ type: 'code', language: currentLang || 'text', content: codeContent })
    }
  }

  if (inAlert) flushAlert()
  flushText()

  return (
    <div className="space-y-2 text-sm leading-relaxed text-foreground">
      {blocks.map((block, bIdx) => {
        if (block.type === 'mermaid') {
          return <MermaidDiagram key={bIdx} chart={block.content} id={`diag-${bIdx}`} />
        }

        if (block.type === 'code') {
          return <CodeBlock key={bIdx} code={block.content} language={block.language} />
        }

        if (block.type === 'table' && block.headers) {
          return (
            <div
              key={bIdx}
              className="my-3 w-full overflow-x-auto rounded-xl border border-border bg-card shadow-xs"
            >
              <table className="w-full border-collapse text-left text-xs">
                <thead className="bg-muted/60 border-b border-border">
                  <tr>
                    {block.headers.map((h, hIdx) => (
                      <th
                        key={hIdx}
                        className="whitespace-nowrap px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground"
                      >
                        {formatInline(h)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/70">
                  {(block.rows || []).map((row, rIdx) => (
                    <tr key={rIdx} className="transition-colors hover:bg-muted/30">
                      {block.headers!.map((_, cIdx) => (
                        <td
                          key={cIdx}
                          className="whitespace-nowrap px-3 py-2.5 text-foreground tabular-nums"
                        >
                          {formatInline(row[cIdx] ?? '—')}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        }

        if (block.type === 'alert') {
          const kind = block.alertType || 'note'
          const style = ALERT_STYLES[kind]
          const Icon = style.Icon

          return (
            <div
              key={bIdx}
              role="note"
              className={`my-3 flex items-start gap-3 rounded-xl border p-3.5 ${style.container}`}
            >
              <div
                className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-lg border ${style.iconWrap}`}
              >
                <Icon className="size-3.5" aria-hidden="true" />
              </div>
              <div className="flex-1 space-y-1 text-xs leading-relaxed text-foreground">
                <div className={`font-semibold uppercase tracking-wider text-[10px] ${style.label}`}>
                  {kind}
                </div>
                <div>{formatInline(block.content)}</div>
              </div>
            </div>
          )
        }

        const textLines = block.content.split('\n')
        return (
          <div key={bIdx} className="space-y-1.5">
            {textLines.map((tLine, lIdx) => {
              const trimmed = tLine.trim()
              if (!trimmed) return <div key={lIdx} className="h-1" />

              const headingMatch = trimmed.match(/^(#{1,6})\s+(.*)$/)
              if (headingMatch) {
                const level = headingMatch[1].length
                const headingText = formatInline(headingMatch[2])
                if (level === 1) {
                  return (
                    <h2 key={lIdx} className="text-lg font-bold text-foreground mt-4 mb-2">
                      {headingText}
                    </h2>
                  )
                }
                if (level === 2) {
                  return (
                    <h3
                      key={lIdx}
                      className="text-base font-bold text-foreground mt-4 mb-1.5 border-b border-border pb-1"
                    >
                      {headingText}
                    </h3>
                  )
                }
                if (level === 3) {
                  return (
                    <h4 key={lIdx} className="text-sm font-semibold text-foreground mt-3.5 mb-1">
                      {headingText}
                    </h4>
                  )
                }
                return (
                  <h5
                    key={lIdx}
                    className="text-xs font-semibold uppercase tracking-wide text-muted-foreground mt-3 mb-1"
                  >
                    {headingText}
                  </h5>
                )
              }

              if (trimmed.startsWith('- ') || trimmed.startsWith('* ')) {
                return (
                  <div key={lIdx} className="flex items-start gap-2.5 pl-2 py-0.5">
                    <span className="mt-1.5 size-1.5 rounded-full bg-foreground shrink-0" aria-hidden="true" />
                    <span className="flex-1">{formatInline(trimmed.slice(2))}</span>
                  </div>
                )
              }

              const numMatch = trimmed.match(/^(\d+)\.\s+(.*)/)
              if (numMatch) {
                return (
                  <div key={lIdx} className="flex items-start gap-2.5 pl-2 py-0.5 font-mono text-xs">
                    <span className="font-bold text-foreground select-none shrink-0 w-4">
                      {numMatch[1]}.
                    </span>
                    <span className="flex-1 font-sans text-sm">{formatInline(numMatch[2])}</span>
                  </div>
                )
              }

              return <p key={lIdx}>{formatInline(tLine)}</p>
            })}
          </div>
        )
      })}
    </div>
  )
}

export default RichChatRenderer

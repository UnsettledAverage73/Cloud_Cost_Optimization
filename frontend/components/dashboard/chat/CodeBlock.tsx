'use client'

import React from 'react'
import { Check, Copy, Download, Terminal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard'

interface CodeBlockProps {
  code: string
  language?: string
}

export function CodeBlock({ code, language = 'text' }: CodeBlockProps) {
  const copyHelper = useCopyToClipboard()
  const lowerLang = language.toLowerCase()
  const isDiff = lowerLang === 'diff'
  const isTerraform = ['terraform', 'hcl', 'tf'].includes(lowerLang)

  const downloadCode = () => {
    const ext = isDiff
      ? 'diff'
      : isTerraform
      ? 'tf'
      : lowerLang === 'python'
      ? 'py'
      : lowerLang === 'json'
      ? 'json'
      : 'txt'
    const blob = new Blob([code], { type: 'text/plain;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `cloudpulse-code.${ext}`
    a.click()
    URL.revokeObjectURL(url)
  }

  const lines = code.trim().split('\n')

  return (
    <div className="my-3 overflow-hidden rounded-xl border border-border bg-zinc-950 text-zinc-100 shadow-xs">
      <div className="flex items-center justify-between border-b border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs">
        <div className="flex items-center gap-2 font-mono text-[11px] text-zinc-100 font-semibold">
          <Terminal className="size-3.5 text-sky-400" aria-hidden="true" />
          <span>{language.toUpperCase()}</span>
          {isDiff && <span className="text-[10px] font-normal text-zinc-400">(Unified Diff)</span>}
        </div>
        <div className="flex items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={downloadCode}
            aria-label={`Download ${language} snippet`}
            className="h-6 px-2 text-[10px] text-zinc-300 hover:text-white hover:bg-zinc-800"
            title="Download file"
          >
            <Download className="mr-1 size-3" aria-hidden="true" />
            Download
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => void copyHelper.copy(code)}
            aria-label={`Copy ${language} snippet`}
            className="h-6 px-2 text-[10px] text-zinc-300 hover:text-white hover:bg-zinc-800"
          >
            {copyHelper.copied ? (
              <Check className="mr-1 size-3 text-emerald-400" aria-hidden="true" />
            ) : (
              <Copy className="mr-1 size-3" aria-hidden="true" />
            )}
            {copyHelper.copied ? 'Copied' : 'Copy'}
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto p-3 font-mono text-xs leading-relaxed">
        {lines.map((line, idx) => {
          if (isDiff) {
            const isAdd = line.startsWith('+') && !line.startsWith('+++')
            const isRemove = line.startsWith('-') && !line.startsWith('---')
            const isHeader =
              line.startsWith('@@') || line.startsWith('---') || line.startsWith('+++')

            return (
              <div
                key={idx}
                className={`flex gap-3 py-0.5 px-2 rounded-sm ${
                  isAdd
                    ? 'bg-emerald-500/15 text-emerald-300 border-l-2 border-emerald-400'
                    : isRemove
                    ? 'bg-rose-500/15 text-rose-300 border-l-2 border-rose-400'
                    : isHeader
                    ? 'text-sky-300 font-semibold'
                    : 'text-zinc-200 border-l-2 border-transparent'
                }`}
              >
                <span className="w-6 shrink-0 select-none text-right text-zinc-500 text-[10px]">
                  {idx + 1}
                </span>
                <span className="flex-1 whitespace-pre">{line}</span>
              </div>
            )
          }

          return (
            <div key={idx} className="flex gap-3 py-0.5 px-1 hover:bg-zinc-900 rounded-sm">
              <span className="w-6 shrink-0 select-none text-right text-zinc-500 text-[10px]">
                {idx + 1}
              </span>
              <span className="flex-1 whitespace-pre text-zinc-100">{line}</span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

export default CodeBlock

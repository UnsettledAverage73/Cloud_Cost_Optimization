'use client'

import { useEffect, useState } from 'react'
import { Check, CheckCircle2, Copy, Laptop, Sparkles, Terminal, Zap } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useCopyToClipboard } from '@/hooks/useCopyToClipboard'
import { getApiBase } from '@/lib/formatters'

interface CliInstallModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  backendUrl?: string
}

export function CliInstallModal({
  open,
  onOpenChange,
  backendUrl,
}: CliInstallModalProps) {
  const resolvedBase = (backendUrl || getApiBase() || 'https://cloud-cost-optimization.onrender.com').replace(
    /\/+$/,
    ''
  )
  const copyHelper = useCopyToClipboard(2500)
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [detectedOs, setDetectedOs] = useState<'linux' | 'macos' | 'windows'>('linux')

  useEffect(() => {
    if (typeof window !== 'undefined') {
      const ua = window.navigator.userAgent.toLowerCase()
      if (ua.includes('win')) {
        setDetectedOs('windows')
      } else if (ua.includes('mac') || ua.includes('darwin')) {
        setDetectedOs('macos')
      } else {
        setDetectedOs('linux')
      }
    }
  }, [])

  const copyCommand = async (text: string, id: string) => {
    setCopiedId(id)
    await copyHelper.copy(text)
  }

  const linuxCmd = `curl -fsSL ${resolvedBase}/install.sh | bash`
  const macCmd = `curl -fsSL ${resolvedBase}/install.sh | bash`
  const winCmd = `irm ${resolvedBase}/install.ps1 | iex`
  const pipxCmd = 'pipx install git+https://github.com/UnsettledAverage73/Cloud_Cost_Optimization.git'
  const pipCmd = 'pip install git+https://github.com/UnsettledAverage73/Cloud_Cost_Optimization.git'

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-card sm:max-w-3xl lg:max-w-4xl w-[95vw] max-h-[90vh] flex flex-col shadow-2xl p-0 gap-0 overflow-hidden">
        <DialogHeader className="border-b border-border p-6 bg-card shrink-0 text-left">
          <div className="flex items-center gap-3">
            <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-foreground text-background">
              <Terminal className="size-5" aria-hidden="true" />
            </div>
            <div>
              <DialogTitle className="text-lg font-bold tracking-tight text-foreground flex flex-wrap items-center gap-2">
                Install CloudPulse CLI
                <Badge variant="outline" className="border-border bg-muted text-foreground text-[10px] font-mono">
                  v2.0 Standalone
                </Badge>
              </DialogTitle>
              <DialogDescription className="text-xs text-muted-foreground mt-0.5">
                Run FinOps audits, live telemetry, and AI Copilot directly from your terminal. No repository clone needed.
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="overflow-y-auto p-6 space-y-6 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-muted/30 px-3.5 py-2 text-xs">
            <div className="flex items-center gap-2">
              <Laptop className="size-4 text-foreground" aria-hidden="true" />
              <span className="text-muted-foreground">Auto-detected OS:</span>
              <strong className="text-foreground capitalize">
                {detectedOs === 'macos' ? 'macOS (Darwin)' : detectedOs}
              </strong>
            </div>
            <span className="flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
              <CheckCircle2 className="size-3.5" aria-hidden="true" /> 1-Step Command Ready
            </span>
          </div>

          <Tabs defaultValue={detectedOs} className="w-full">
            <TabsList className="grid grid-cols-2 sm:grid-cols-4 h-auto p-0.5 bg-muted">
              <TabsTrigger value="linux" className="text-xs font-medium">
                Linux
              </TabsTrigger>
              <TabsTrigger value="macos" className="text-xs font-medium">
                macOS
              </TabsTrigger>
              <TabsTrigger value="windows" className="text-xs font-medium">
                Windows
              </TabsTrigger>
              <TabsTrigger value="pip" className="text-xs font-medium">
                Python / pipx
              </TabsTrigger>
            </TabsList>

            <TabsContent value="linux" className="mt-4 space-y-3">
              <div className="text-xs text-muted-foreground flex items-center justify-between">
                <span>Copy and paste into your Linux terminal (Ubuntu, Debian, Fedora, Arch, Alpine):</span>
                <span className="text-[10px] font-mono">POSIX sh/bash</span>
              </div>
              <div className="relative rounded-lg border border-border bg-zinc-950 p-4 font-mono text-xs text-zinc-100">
                <div className="flex items-center gap-2 overflow-x-auto pr-20 py-1">
                  <span className="text-zinc-400 select-none">$</span>
                  <span className="text-zinc-100 font-semibold">{linuxCmd}</span>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label="Copy Linux install command"
                  className="absolute right-2 top-2.5 h-8 px-2.5 text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700"
                  onClick={() => void copyCommand(linuxCmd, 'linux')}
                >
                  {copyHelper.copied && copiedId === 'linux' ? (
                    <>
                      <Check className="mr-1.5 size-3.5" aria-hidden="true" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="mr-1.5 size-3.5" aria-hidden="true" /> Copy
                    </>
                  )}
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                • Automatically creates an isolated virtual environment, installs the global{' '}
                <code className="text-foreground font-mono">cloudpulse</code> binary, and configures your{' '}
                <code className="text-foreground font-mono">$PATH</code>.
              </p>
            </TabsContent>

            <TabsContent value="macos" className="mt-4 space-y-3">
              <div className="text-xs text-muted-foreground flex items-center justify-between">
                <span>Open Terminal or iTerm2 on your Mac (Apple Silicon or Intel):</span>
                <span className="text-[10px] font-mono">zsh/bash</span>
              </div>
              <div className="relative rounded-lg border border-border bg-zinc-950 p-4 font-mono text-xs text-zinc-100">
                <div className="flex items-center gap-2 overflow-x-auto pr-20 py-1">
                  <span className="text-zinc-400 select-none">$</span>
                  <span className="text-zinc-100 font-semibold">{macCmd}</span>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label="Copy macOS install command"
                  className="absolute right-2 top-2.5 h-8 px-2.5 text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700"
                  onClick={() => void copyCommand(macCmd, 'macos')}
                >
                  {copyHelper.copied && copiedId === 'macos' ? (
                    <>
                      <Check className="mr-1.5 size-3.5" aria-hidden="true" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="mr-1.5 size-3.5" aria-hidden="true" /> Copy
                    </>
                  )}
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                • Installs to <code className="text-foreground font-mono">~/.local/bin/cloudpulse</code> and updates your shell configuration (<code className="text-foreground font-mono">~/.zshrc</code>).
              </p>
            </TabsContent>

            <TabsContent value="windows" className="mt-4 space-y-3">
              <div className="text-xs text-muted-foreground flex items-center justify-between">
                <span>Open PowerShell (or Windows Terminal) as standard user:</span>
                <span className="text-[10px] font-mono">PowerShell 5.1+ / pwsh 7+</span>
              </div>
              <div className="relative rounded-lg border border-border bg-zinc-950 p-4 font-mono text-xs text-zinc-100">
                <div className="flex items-center gap-2 overflow-x-auto pr-20 py-1">
                  <span className="text-zinc-400 select-none">PS&gt;</span>
                  <span className="text-zinc-100 font-semibold">{winCmd}</span>
                </div>
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label="Copy Windows install command"
                  className="absolute right-2 top-2.5 h-8 px-2.5 text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700"
                  onClick={() => void copyCommand(winCmd, 'windows')}
                >
                  {copyHelper.copied && copiedId === 'windows' ? (
                    <>
                      <Check className="mr-1.5 size-3.5" aria-hidden="true" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="mr-1.5 size-3.5" aria-hidden="true" /> Copy
                    </>
                  )}
                </Button>
              </div>
              <p className="text-[11px] text-muted-foreground">
                • Automatically configures <code className="text-foreground font-mono">%USERPROFILE%\.cloudpulse\bin</code> in your Windows User PATH.
              </p>
            </TabsContent>

            <TabsContent value="pip" className="mt-4 space-y-3">
              <div className="text-xs text-muted-foreground">
                If you already have <code className="font-mono text-foreground">pipx</code> or Python installed:
              </div>
              <div className="space-y-2">
                <div className="relative rounded-lg border border-border bg-zinc-950 p-3.5 font-mono text-xs text-zinc-100">
                  <div className="overflow-x-auto pr-12 py-0.5">
                    <span className="text-zinc-100 font-semibold">{pipxCmd}</span>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label="Copy pipx install command"
                    className="absolute right-2 top-2 h-7 px-2 text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700"
                    onClick={() => void copyCommand(pipxCmd, 'pipx')}
                  >
                    {copyHelper.copied && copiedId === 'pipx' ? (
                      <Check className="size-3" aria-hidden="true" />
                    ) : (
                      <Copy className="size-3" aria-hidden="true" />
                    )}
                  </Button>
                </div>
                <div className="relative rounded-lg border border-border bg-zinc-950 p-3.5 font-mono text-xs text-zinc-100">
                  <div className="overflow-x-auto pr-12 py-0.5">
                    <span className="text-zinc-100 font-semibold">{pipCmd}</span>
                  </div>
                  <Button
                    size="sm"
                    variant="secondary"
                    aria-label="Copy pip install command"
                    className="absolute right-2 top-2 h-7 px-2 text-xs bg-zinc-800 hover:bg-zinc-700 text-zinc-100 border border-zinc-700"
                    onClick={() => void copyCommand(pipCmd, 'pip')}
                  >
                    {copyHelper.copied && copiedId === 'pip' ? (
                      <Check className="size-3" aria-hidden="true" />
                    ) : (
                      <Copy className="size-3" aria-hidden="true" />
                    )}
                  </Button>
                </div>
              </div>
            </TabsContent>
          </Tabs>

          <div className="rounded-lg border border-border bg-muted/20 p-4 space-y-3">
            <div className="text-xs font-semibold text-foreground flex items-center gap-1.5">
              <Zap className="size-3.5 text-foreground" aria-hidden="true" />
              Instant Verification &amp; Presentation Commands
            </div>
            <div className="grid gap-2 sm:grid-cols-2 text-xs font-mono">
              <div className="rounded-lg border border-border bg-card p-2.5">
                <div className="text-foreground font-semibold">cloudpulse status</div>
                <div className="text-[11px] font-sans text-muted-foreground">Test database &amp; telemetry health</div>
              </div>
              <div className="rounded-lg border border-border bg-card p-2.5">
                <div className="text-foreground font-semibold">cloudpulse audit</div>
                <div className="text-[11px] font-sans text-muted-foreground">Run FinOps spend &amp; waste audit</div>
              </div>
              <div className="rounded-lg border border-border bg-card p-2.5">
                <div className="text-foreground font-semibold">cloudpulse inspect</div>
                <div className="text-[11px] font-sans text-muted-foreground">10-category multi-cloud inventory</div>
              </div>
              <div className="rounded-lg border border-border bg-card p-2.5">
                <div className="text-foreground font-semibold">cloudpulse pov --open</div>
                <div className="text-[11px] font-sans text-muted-foreground">Generate interactive HTML dossier</div>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-border px-6 py-3 bg-muted/30 text-xs shrink-0">
          <div className="text-muted-foreground flex items-center gap-1.5">
            <Sparkles className="size-3.5 text-foreground" aria-hidden="true" />
            Zero dependencies required · Uses standard Python 3.8+
          </div>
          <Button
            size="sm"
            variant="outline"
            className="border-border bg-card hover:bg-muted"
            onClick={() => onOpenChange(false)}
          >
            Close
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}

'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Cpu, Loader2, Send, ShieldCheck, Sparkles, Zap } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { SectionTitle } from '@/components/dashboard'
import { RichChatRenderer } from '@/components/dashboard/chat/RichChatRenderer'
import { createApiClient, isAbortError } from '@/lib/api-client'

interface RoutingMetrics {
  total_requests?: number
  tier0_zero_llm?: number
  tier1_fast?: number
  tier2_standard?: number
  tier3_frontier?: number
  cache_and_dedup_hit_rate_pct?: number
  estimated_savings_usd?: number
  daily_budget_usd?: number
}

interface ArchitectChatResponse {
  answer?: string
  provider?: string
  tool_called?: string
  confidence?: number
  latency_ms?: number
  execution_plan?: string[]
}

interface ChatMessage {
  role: 'user' | 'assistant'
  text: string
  model?: string
  tool?: string
  confidence?: number
  decisionProvider?: string
  latencyMs?: number
  executionPlan?: string[]
}

interface CopilotViewProps {
  apiUrl: (path: string) => string
}

const SUGGESTION_CHIPS = [
  'Show all my EC2 instances with CPU utilization, state, and rightsizing plan',
  'Which instances are idle or stopped right now and how much can we save?',
  'Compare m5.2xlarge with Graviton pricing in us-east-1',
  'Why did our compute cost spike this week? Check CloudTrail.',
  'Generate a terraform pull request to downsize idle compute',
  'Analyze Kubernetes pod efficiency and OpenCost rightsizing',
] as const

export function CopilotView({ apiUrl }: CopilotViewProps) {
  const client = useMemo(() => createApiClient(apiUrl), [apiUrl])
  const chatAbortRef = useRef<AbortController | null>(null)
  const messagesEndRef = useRef<HTMLDivElement | null>(null)

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      role: 'assistant',
      text: "👋 Welcome to **CloudPulse FinOps Copilot**.\n\nI collect real-time AWS inventory, CloudWatch CPU/P95/P99 telemetry, CloudTrail forensics, Kubernetes OpenCost allocations, FOCUS lakehouse spend, and AWS rate cards—and route each query to the optimal tool and model tier.\n\nAsk about any instance, cost spike, rightsizing plan, or Terraform PR below!",
      model: 'Multi-Tool FinOps Agent',
      decisionProvider: 'Workload-Aware Router',
    },
  ])
  const [input, setInput] = useState('')
  const [loading, setLoading] = useState(false)
  const [routingMetrics, setRoutingMetrics] = useState<RoutingMetrics | null>(null)

  const fetchRoutingMetrics = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await client.get<RoutingMetrics>('/api/v2/ai/routing-metrics', { signal })
      if (!signal?.aborted && data) setRoutingMetrics(data)
    } catch {
      // Routing metrics are advisory; ignore fetch errors silently
    }
  }, [client])

  useEffect(() => {
    const controller = new AbortController()
    void fetchRoutingMetrics(controller.signal)
    return () => {
      controller.abort()
      chatAbortRef.current?.abort()
    }
  }, [fetchRoutingMetrics])

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, loading])

  const sendMessage = async (queryText: string) => {
    const text = queryText.trim()
    if (!text || loading) return

    chatAbortRef.current?.abort()
    const controller = new AbortController()
    chatAbortRef.current = controller

    setInput('')
    setMessages((prev) => [...prev, { role: 'user', text }])
    setLoading(true)

    try {
      const compactHistory = messages.slice(-6).map((m) => ({ role: m.role, content: m.text.slice(0, 500) }))
      const data = await client.post<ArchitectChatResponse & { model?: string; tools_called?: string[]; model_tier?: string }>(
        '/api/v2/copilot/chat',
        { message: text, query: text, history: compactHistory },
        { signal: controller.signal }
      )
      if (controller.signal.aborted) return
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: data.answer || 'No response received from Copilot.',
          model: data.model || data.provider || 'FinOps Copilot',
          tool: data.tool_called,
          confidence: data.confidence,
          decisionProvider: data.model_tier ? `${data.provider || 'copilot'} (${data.model_tier})` : data.provider,
          latencyMs: data.latency_ms,
          executionPlan: data.tools_called || data.execution_plan || [],
        },
      ])
    } catch (err) {
      if (isAbortError(err)) return
      const message = err instanceof Error ? err.message : String(err)
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: `⚠️ Error communicating with Jew System Architect: ${message}`,
          model: 'error',
        },
      ])
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false)
        void fetchRoutingMetrics()
      }
    }
  }

  return (
    <>
      <SectionTitle
        eyebrow="Optimized Multi-Tool AI Agent"
        title="CloudPulse FinOps Copilot"
        description="Real-time AWS telemetry collection, multi-tool orchestration, conversation memory, and workload-aware model routing."
        action={
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs text-foreground shadow-xs">
              <Zap className="size-3.5 text-foreground" aria-hidden="true" />
              <span>
                Decision Engine: <strong>SemIf (OpenJev)</strong>
              </span>
            </div>
            <div className="flex items-center gap-2 rounded-full border border-border bg-muted px-3 py-1 text-xs text-muted-foreground shadow-xs">
              <ShieldCheck className="size-3.5 text-foreground" aria-hidden="true" />
              <span>
                LangSmith: <strong>Active</strong>
              </span>
            </div>
          </div>
        }
      />

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-card px-4 py-2.5 text-xs shadow-sm">
        <div className="flex flex-wrap items-center gap-3">
          <span className="flex items-center gap-1.5 font-medium text-foreground">
            <span className="size-2 rounded-full bg-foreground" aria-hidden="true" />
            Decision Engine Online
          </span>
          <span className="text-border" aria-hidden="true">|</span>
          <span className="text-muted-foreground">
            Model: <strong className="text-foreground font-mono">SemIf (OpenJev / Jev drop-in)</strong>
          </span>
          <span className="text-border" aria-hidden="true">|</span>
          <span className="text-muted-foreground">
            Latency Target: <strong className="text-foreground font-mono">&lt; 15ms</strong>
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="outline" className="border-border bg-muted text-[11px] text-foreground font-mono">
            Direct Logit Readout
          </Badge>
          <Badge variant="outline" className="border-border bg-muted text-[11px] text-foreground font-mono">
            Zero-Token Generation
          </Badge>
          <Badge variant="outline" className="border-border bg-muted text-[11px] text-foreground font-mono">
            LangSmith Traced
          </Badge>
        </div>
      </div>

      {routingMetrics && (
        <div className="mb-4 grid grid-cols-2 sm:grid-cols-5 gap-2 rounded-xl border border-border bg-muted/30 p-3 text-xs">
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">AI Gateway Requests</div>
            <div className="font-mono font-semibold text-foreground">{routingMetrics.total_requests ?? 0}</div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Tier Mix (0/1/2/3)</div>
            <div className="font-mono font-semibold text-foreground">
              {routingMetrics.tier0_zero_llm ?? 0}/{routingMetrics.tier1_fast ?? 0}/
              {routingMetrics.tier2_standard ?? 0}/{routingMetrics.tier3_frontier ?? 0}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Cache & Dedup Hit Rate</div>
            <div className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
              {Number(routingMetrics.cache_and_dedup_hit_rate_pct ?? 0).toFixed(1)}%
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Est. Routing Savings</div>
            <div className="font-mono font-semibold text-emerald-700 dark:text-emerald-300">
              ${Number(routingMetrics.estimated_savings_usd ?? 0).toFixed(4)}
            </div>
          </div>
          <div>
            <div className="text-[10px] uppercase tracking-wider text-muted-foreground">Daily Budget Cap</div>
            <div className="font-mono font-semibold text-foreground">
              ${Number(routingMetrics.daily_budget_usd ?? 25).toFixed(2)}
            </div>
          </div>
        </div>
      )}

      <div className="mb-4 flex flex-wrap gap-2" role="group" aria-label="Suggested prompts">
        {SUGGESTION_CHIPS.map((chip) => (
          <button
            key={chip}
            type="button"
            onClick={() => void sendMessage(chip)}
            disabled={loading}
            className="rounded-full border border-border bg-card px-3 py-1.5 text-xs text-muted-foreground transition hover:border-foreground hover:bg-muted hover:text-foreground disabled:opacity-50 shadow-xs"
          >
            {chip}
          </button>
        ))}
      </div>

      <Card className="flex flex-col border-border bg-card shadow-sm">
        <CardContent className="flex flex-1 flex-col gap-4 p-4 lg:p-6">
          <div
            role="log"
            aria-live="polite"
            aria-label="Architect conversation"
            className="flex flex-col gap-4 overflow-y-auto min-h-96 max-h-[32rem]"
          >
            {messages.map((m, idx) => (
              <div
                key={idx}
                className={`flex gap-3 ${m.role === 'user' ? 'justify-end' : 'justify-start'}`}
              >
                {m.role === 'assistant' && (
                  <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground border border-border">
                    <Cpu className="size-4 text-foreground" aria-hidden="true" />
                  </div>
                )}
                <div
                  className={`max-w-[85%] rounded-xl p-4 text-sm leading-relaxed ${
                    m.role === 'user'
                      ? 'bg-primary text-primary-foreground font-medium shadow-xs'
                      : 'border border-border bg-card text-foreground'
                  }`}
                >
                  {m.role === 'assistant' && (m.tool || m.decisionProvider) && (
                    <div className="mb-3 flex flex-wrap items-center gap-2 text-[11px] text-muted-foreground border-b border-border pb-2">
                      {m.decisionProvider && (
                        <span className="rounded bg-muted px-2 py-0.5 font-mono text-foreground border border-border">
                          ⚡ {m.decisionProvider}
                        </span>
                      )}
                      {m.latencyMs !== undefined && (
                        <span className="rounded bg-muted px-2 py-0.5 font-mono text-foreground border border-border">
                          {m.latencyMs}ms
                        </span>
                      )}
                      {m.confidence !== undefined && (
                        <span className="rounded bg-muted px-2 py-0.5 font-mono text-foreground border border-border">
                          {Math.round(m.confidence * 100)}% Confidence
                        </span>
                      )}
                      {m.tool && (
                        <span className="rounded bg-primary text-primary-foreground px-2 py-0.5 font-mono text-[10px]">
                          Tool: {m.tool}
                        </span>
                      )}
                    </div>
                  )}

                  {m.role === 'assistant' ? (
                    <RichChatRenderer content={m.text} />
                  ) : (
                    <div className="whitespace-pre-wrap font-sans leading-relaxed">{m.text}</div>
                  )}

                  {m.role === 'assistant' && m.executionPlan && m.executionPlan.length > 0 && (
                    <div className="mt-3 border-t border-border pt-2 space-y-1">
                      <span className="text-[10px] text-muted-foreground uppercase tracking-wider font-semibold">
                        SemIf Execution Plan:
                      </span>
                      <div className="space-y-0.5 font-mono text-[11px] text-muted-foreground">
                        {m.executionPlan.map((step, si) => (
                          <div key={si}>{step}</div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            ))}
            {loading && (
              <div role="status" className="flex items-center gap-3 text-sm text-foreground animate-pulse">
                <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground border border-border shadow-xs">
                  <Sparkles className="size-4 animate-spin text-foreground" aria-hidden="true" />
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-xs">
                    SemIf Decision Engine is evaluating logits and querying live AWS infrastructure...
                  </span>
                  <span className="flex gap-1" aria-hidden="true">
                    <span className="size-1 rounded-full bg-foreground animate-bounce [animation-delay:-0.3s]" />
                    <span className="size-1 rounded-full bg-foreground animate-bounce [animation-delay:-0.15s]" />
                    <span className="size-1 rounded-full bg-foreground animate-bounce" />
                  </span>
                </div>
              </div>
            )}
            <div ref={messagesEndRef} />
          </div>

          <div className="mt-4 flex gap-2 border-t border-border pt-4">
            <Input
              aria-label="Ask Jew System Architect"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && void sendMessage(input)}
              placeholder="Ask Jew System Architect: e.g. 'Compare m5.2xlarge with Graviton pricing'..."
              disabled={loading}
              className="border-border bg-background text-foreground placeholder:text-muted-foreground font-mono text-xs"
            />
            <Button
              type="button"
              aria-label="Send message"
              onClick={() => void sendMessage(input)}
              disabled={loading || !input.trim()}
              className="bg-primary text-primary-foreground hover:bg-primary/90 font-semibold"
            >
              {loading ? (
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
              ) : (
                <Send className="size-4" aria-hidden="true" />
              )}
            </Button>
          </div>
        </CardContent>
      </Card>
    </>
  )
}

export default CopilotView

'use client'

import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Loader2, Play, Terminal } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { TableSkeleton } from '@/components/empty-state'
import { SectionTitle } from '@/components/dashboard'
import { createApiClient, isAbortError } from '@/lib/api-client'
import { formatCurrency } from '@/lib/formatters'
import type { Currency } from '@/types/dashboard'

interface FocusServiceSpend {
  ServiceName: string
  TotalEffectiveCost?: number
  ResourceCount?: number
  ProviderName?: string
}

interface FocusAnalyticsResponse {
  spend_by_service?: FocusServiceSpend[]
  spend_by_account?: unknown[]
}

interface FocusQueryResponse {
  columns?: string[]
  rows?: Array<Record<string, unknown>>
  row_count?: number
  error?: string
}

interface LakehouseViewProps {
  currency?: Currency
  apiUrl: (path: string) => string
}

const SQL_PRESETS = [
  {
    label: 'By Cloud Service',
    sql: 'SELECT ServiceName, SUM(EffectiveCost) as Spend, COUNT(*) as Resources FROM focus_costs GROUP BY ServiceName ORDER BY Spend DESC;',
  },
  {
    label: 'By Billing Account',
    sql: 'SELECT BillingAccountId, SUM(EffectiveCost) as TotalSpend, COUNT(DISTINCT ServiceName) as Services FROM focus_costs GROUP BY BillingAccountId;',
  },
  {
    label: 'Top Cost Drivers',
    sql: 'SELECT ResourceID, ServiceName, EffectiveCost, RegionName FROM focus_costs ORDER BY EffectiveCost DESC LIMIT 5;',
  },
  {
    label: 'By Region',
    sql: 'SELECT RegionName, SUM(EffectiveCost) as Spend FROM focus_costs GROUP BY RegionName ORDER BY Spend DESC;',
  },
] as const

export function LakehouseView({ currency = 'USD', apiUrl }: LakehouseViewProps) {
  const client = useMemo(() => createApiClient(apiUrl), [apiUrl])
  const queryAbortRef = useRef<AbortController | null>(null)

  const [analytics, setAnalytics] = useState<FocusAnalyticsResponse | null>(null)
  const [query, setQuery] = useState(
    'SELECT ServiceName, SUM(EffectiveCost) as TotalSpend, COUNT(*) as ResourceCount FROM focus_costs GROUP BY ServiceName ORDER BY TotalSpend DESC LIMIT 10;'
  )
  const [executing, setExecuting] = useState(false)
  const [queryResult, setQueryResult] = useState<FocusQueryResponse | null>(null)
  const [queryError, setQueryError] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    const fetchAnalytics = async () => {
      try {
        const data = await client.get<FocusAnalyticsResponse>('/api/v2/focus/analytics', {
          signal: controller.signal,
        })
        if (!controller.signal.aborted) setAnalytics(data)
      } catch (err) {
        if (!isAbortError(err)) {
          console.error('Failed to fetch FOCUS analytics:', err)
        }
      }
    }
    void fetchAnalytics()
    return () => {
      controller.abort()
      queryAbortRef.current?.abort()
    }
  }, [client])

  const runQuery = async (sqlToRun?: string) => {
    const sql = sqlToRun || query
    queryAbortRef.current?.abort()
    const controller = new AbortController()
    queryAbortRef.current = controller

    setExecuting(true)
    setQueryError(null)
    try {
      const data = await client.post<FocusQueryResponse>(
        '/api/v2/focus/query',
        { query: sql },
        { signal: controller.signal }
      )
      if (controller.signal.aborted) return
      if (data?.error) {
        setQueryError(data.error)
        setQueryResult(null)
      } else {
        setQueryResult(data)
      }
    } catch (err) {
      if (isAbortError(err)) return
      setQueryError(err instanceof Error ? err.message : 'Execution error')
      setQueryResult(null)
    } finally {
      if (!controller.signal.aborted) setExecuting(false)
    }
  }

  const columns = queryResult?.columns || Object.keys(queryResult?.rows?.[0] || {})
  const rows = queryResult?.rows || []

  return (
    <>
      <SectionTitle
        eyebrow="Zero-Copy Lakehouse"
        title="DuckDB FOCUS 1.0 SQL Analytics"
        description="Sub-millisecond analytical queries directly over normalized FinOps Open Cost & Usage Specification (FOCUS 1.0) datasets."
        status={
          <Badge variant="outline" className="border-border bg-muted text-foreground">
            DuckDB Parquet Engine
          </Badge>
        }
      />

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <span className="text-xs text-muted-foreground">Tracked Cloud Services</span>
            <div className="mt-3 text-2xl font-bold text-foreground">
              {analytics?.spend_by_service?.length || 0}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">Normalized FOCUS 1.0 services</div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <span className="text-xs text-muted-foreground">Billing Accounts</span>
            <div className="mt-3 text-2xl font-bold text-foreground">
              {analytics?.spend_by_account?.length || 0}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">Multi-tenant sovereign accounts</div>
          </CardContent>
        </Card>

        <Card className="border-border bg-card">
          <CardContent className="p-5">
            <span className="text-xs text-muted-foreground">Primary Spend Driver</span>
            <div className="mt-3 truncate text-xl font-bold text-foreground">
              {analytics?.spend_by_service?.[0]?.ServiceName || '—'}
            </div>
            <div className="mt-1 text-xs text-muted-foreground">
              {formatCurrency(analytics?.spend_by_service?.[0]?.TotalEffectiveCost, currency)}/mo run-rate
            </div>
          </CardContent>
        </Card>
      </div>

      <div className="mb-6 grid gap-6 lg:grid-cols-3">
        <Card className="border-border bg-card lg:col-span-1">
          <CardHeader>
            <CardTitle className="text-base font-semibold">Spend by Cloud Service</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {(analytics?.spend_by_service || []).map((s, idx) => (
              <div
                key={`${s.ServiceName}-${idx}`}
                className="rounded-lg border border-border bg-muted/30 p-3 text-xs"
              >
                <div className="flex items-center justify-between font-medium">
                  <span className="truncate text-muted-foreground">{s.ServiceName}</span>
                  <span className="font-semibold text-foreground">
                    {formatCurrency(s.TotalEffectiveCost, currency)}
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-muted-foreground">
                  {s.ResourceCount ?? 0} resources · {s.ProviderName || 'AWS'}
                </div>
              </div>
            ))}
          </CardContent>
        </Card>

        <Card className="border-border bg-card lg:col-span-2">
          <CardHeader>
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <CardTitle className="flex items-center gap-2 text-base font-semibold">
                <Terminal className="size-4 text-foreground" aria-hidden="true" />
                DuckDB FOCUS 1.0 SQL Query Runner
              </CardTitle>
              <div className="flex flex-wrap items-center gap-1.5">
                {SQL_PRESETS.map((p) => (
                  <Button
                    key={p.label}
                    size="sm"
                    variant="outline"
                    className="h-7 border-border px-2 text-[11px] text-foreground hover:bg-muted"
                    onClick={() => {
                      setQuery(p.sql)
                      void runQuery(p.sql)
                    }}
                  >
                    {p.label}
                  </Button>
                ))}
              </div>
            </div>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            <div className="relative">
              <textarea
                aria-label="FOCUS SQL query editor"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="h-28 w-full resize-none rounded-lg border border-border bg-muted/30 p-3 font-mono text-xs text-foreground placeholder:text-muted-foreground focus:border-foreground focus:outline-none"
                placeholder="Enter SQL query against 'focus_costs' table..."
              />
              <Button
                size="sm"
                className="absolute bottom-3 right-3 bg-primary text-primary-foreground hover:opacity-90"
                onClick={() => void runQuery()}
                disabled={executing || !query.trim()}
              >
                {executing ? (
                  <Loader2 className="mr-1 size-3 animate-spin" aria-hidden="true" />
                ) : (
                  <Play className="mr-1 size-3" aria-hidden="true" />
                )}
                Run SQL
              </Button>
            </div>

            {queryError && (
              <div
                role="alert"
                className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-700 dark:text-red-300"
              >
                {queryError}
              </div>
            )}

            {executing ? (
              <div className="pt-2">
                <TableSkeleton rows={4} cols={4} />
              </div>
            ) : queryResult ? (
              <div className="flex flex-col gap-2 pt-2">
                <div className="flex items-center justify-between text-xs text-muted-foreground">
                  <span>Returned {queryResult.row_count ?? rows.length} rows</span>
                  <span className="font-mono text-[11px] text-foreground">Engine: DuckDB in-memory</span>
                </div>
                <div className="max-h-60 overflow-auto rounded-lg border border-border">
                  <Table>
                    <TableHeader>
                      <TableRow className="border-border hover:bg-transparent">
                        {columns.map((col) => (
                          <TableHead key={col} className="text-xs font-semibold text-foreground">
                            {col}
                          </TableHead>
                        ))}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {rows.length === 0 ? (
                        <TableRow>
                          <TableCell
                            colSpan={columns.length || 1}
                            className="py-8 text-center text-xs text-muted-foreground"
                          >
                            Query executed successfully with 0 rows returned.
                          </TableCell>
                        </TableRow>
                      ) : (
                        rows.map((row, rIdx) => (
                          <TableRow key={rIdx} className="border-border">
                            {columns.map((col) => (
                              <TableCell key={col} className="font-mono text-xs">
                                {typeof row[col] === 'number' && col.toLowerCase().includes('cost')
                                  ? formatCurrency(row[col], currency)
                                  : String(row[col] ?? '')}
                              </TableCell>
                            ))}
                          </TableRow>
                        ))
                      )}
                    </TableBody>
                  </Table>
                </div>
              </div>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </>
  )
}

export default LakehouseView

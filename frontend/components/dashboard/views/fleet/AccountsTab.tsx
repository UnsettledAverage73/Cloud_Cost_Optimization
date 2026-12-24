'use client'

import React from 'react'
import { Loader2, Network, Play, Plus, Search, Server } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { EmptyState, TableSkeleton } from '@/components/empty-state'
import { formatCurrency } from '@/lib/formatters'
import type { Currency } from '@/types/dashboard'
import type { FleetAccount, FleetScanFeedback } from './types'

interface AccountsTabProps {
  currency: Currency
  loading: boolean
  filteredAccounts: FleetAccount[]
  search: string
  onSearchChange: (value: string) => void
  scanning: boolean
  scanningAccId: string | null
  discovering: boolean
  discoverResult: string | null
  scanFeedback: FleetScanFeedback | null
  onDismissScanFeedback: () => void
  onScanFleet: (accountIds?: string[]) => void
  onDiscover: () => void
  onOpenEnroll: () => void
}

export function AccountsTab({
  currency,
  loading,
  filteredAccounts,
  search,
  onSearchChange,
  scanning,
  scanningAccId,
  discovering,
  discoverResult,
  scanFeedback,
  onDismissScanFeedback,
  onScanFleet,
  onDiscover,
  onOpenEnroll,
}: AccountsTabProps) {
  return (
    <>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between mb-4">
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="border-border text-foreground hover:bg-muted font-medium text-xs"
            onClick={() => onScanFleet()}
            disabled={scanning}
          >
            {scanning ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <Play className="mr-1.5 size-3.5" />}
            {scanning ? 'Sweeping Fleet...' : 'Run Parallel Fleet Scan'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            className="border-border text-foreground hover:bg-muted font-medium text-xs"
            onClick={onDiscover}
            disabled={discovering}
          >
            {discovering ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : <Network className="mr-1.5 size-3.5" />}
            Auto-Discover Org Accounts
          </Button>
        </div>
        <Button
          size="sm"
          className="bg-primary text-primary-foreground hover:opacity-90 font-medium text-xs"
          onClick={onOpenEnroll}
        >
          <Plus className="mr-1.5 size-3.5" /> Enroll Account
        </Button>
      </div>

      {discoverResult && (
        <div className="mb-4 rounded-lg border border-border bg-muted p-3 text-xs text-foreground">
          {discoverResult}
        </div>
      )}

      {scanFeedback && (
        <div className="mb-4 rounded-lg border border-border bg-muted p-3 text-xs text-foreground flex items-center justify-between">
          <span>
            Parallel scan completed across {scanFeedback.scanned_accounts_count || scanFeedback.accounts_scanned} accounts! Total monthly spend analyzed: {formatCurrency(scanFeedback.total_fleet_monthly_spend || 0, currency)}.
          </span>
          <Button variant="ghost" size="sm" className="h-6 text-[11px]" onClick={onDismissScanFeedback}>
            Dismiss
          </Button>
        </div>
      )}

      <Card className="border-border bg-card">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between pb-3">
          <div>
            <CardTitle className="text-sm font-semibold">AWS Member Accounts Directory</CardTitle>
            <p className="text-xs text-muted-foreground mt-0.5">
              Multi-account inventory with cross-account IAM role assumption and FOCUS 1.0 billing mapping.
            </p>
          </div>
          <div className="w-full sm:w-64">
            <div className="relative">
              <Search className="absolute left-2.5 top-2.5 size-4 text-muted-foreground" aria-hidden="true" />
              <Input
                placeholder="Search account ID or name..."
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                className="pl-8 h-8 border-border bg-background text-xs text-foreground"
              />
            </div>
          </div>
        </CardHeader>
        <CardContent>
          {loading ? (
            <TableSkeleton rows={4} cols={6} />
          ) : filteredAccounts.length === 0 ? (
            <EmptyState
              icon={Server}
              title={search ? `No accounts matching "${search}"` : 'No Fleet Accounts Enrolled'}
              description={
                search
                  ? 'Try adjusting your search query.'
                  : "Click 'Auto-Discover Org Accounts' or 'Enroll Account' to start multi-account management."
              }
              action={
                <Button size="sm" className="bg-primary text-primary-foreground hover:opacity-90" onClick={onDiscover}>
                  Auto-Discover Org Accounts
                </Button>
              }
              className="my-4 border-0"
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-border hover:bg-transparent">
                    <TableHead className="text-xs">Account ID</TableHead>
                    <TableHead className="text-xs">Account Name</TableHead>
                    <TableHead className="text-xs">Region</TableHead>
                    <TableHead className="text-xs">Auth Type</TableHead>
                    <TableHead className="text-xs">Status</TableHead>
                    <TableHead className="text-xs text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredAccounts.map((acc) => (
                    <TableRow key={acc.account_id} className="border-border hover:bg-muted/40 text-xs">
                      <TableCell className="font-mono font-medium">{acc.account_id}</TableCell>
                      <TableCell className="font-medium">
                        {acc.account_name}
                        {acc.is_management_account && (
                          <Badge variant="outline" className="ml-2 text-[10px] border-border py-0">
                            Payer
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{acc.region || 'us-east-1'}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className="font-mono text-[10px] border-border">
                          {acc.auth_type || 'assume_role'}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <span className="inline-flex items-center gap-1.5 text-foreground font-medium">
                          <span className="size-1.5 rounded-full bg-foreground" />
                          Active
                        </span>
                      </TableCell>
                      <TableCell className="text-right">
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-7 text-xs border border-border hover:bg-muted"
                          onClick={() => onScanFleet([acc.account_id])}
                          disabled={scanningAccId === acc.account_id}
                        >
                          {scanningAccId === acc.account_id ? (
                            <Loader2 className="size-3 animate-spin mr-1" />
                          ) : (
                            <Play className="size-3 mr-1" />
                          )}
                          Scan
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </>
  )
}

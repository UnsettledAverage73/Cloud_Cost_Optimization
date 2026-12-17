'use client'

import { useState, useEffect, useRef, useCallback } from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { Badge } from '@/components/ui/badge'
import { Input } from '@/components/ui/input'
import { Button } from '@/components/ui/button'
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Info,
  KeyRound,
  Layers,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  UserCheck,
} from 'lucide-react'
import { validateForm, connectCloudSchema, ssoStartSchema } from '@/lib/validations/forms'
import { addBreadcrumb, captureException } from '@/lib/monitoring/logger'
import type { AuthMethod, SsoAccountRole, SsoPollResponse, SsoStartResponse } from '@/types/dashboard'

const PROFILE_STORAGE_KEY = 'cloudpulse_remembered_profile'
const LEGACY_PROFILE_STORAGE_KEY = 'cloudpulse-remembered-profile'

function readStoredProfile() {
  if (typeof window === 'undefined') return null
  const raw =
    window.localStorage.getItem(PROFILE_STORAGE_KEY) ||
    window.localStorage.getItem(LEGACY_PROFILE_STORAGE_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw)
  } catch {
    window.localStorage.removeItem(PROFILE_STORAGE_KEY)
    window.localStorage.removeItem(LEGACY_PROFILE_STORAGE_KEY)
    return null
  }
}

export function extractApiErrorMessage(data: unknown, fallback = 'Connection failed'): string {
  if (!data || typeof data !== 'object') return fallback
  const record = data as Record<string, unknown>
  const detail = record.detail
  if (typeof detail === 'string' && detail.trim()) return detail
  if (Array.isArray(detail) && detail.length > 0) {
    const first = detail[0] as Record<string, unknown> | string
    if (typeof first === 'string' && first.trim()) return first
    if (first && typeof first === 'object' && typeof first.msg === 'string') {
      const loc = Array.isArray(first.loc) ? first.loc.join('.') : ''
      return loc ? `${loc}: ${first.msg}` : first.msg
    }
  }
  if (typeof record.message === 'string' && record.message.trim() && record.status === 'error') {
    return record.message
  }
  if (typeof record.error === 'string' && record.error.trim()) return record.error
  return fallback
}

export interface ConnectPayloadParams {
  provider: string
  accountName: string
  authMethod: AuthMethod
  region: string
  roleArn?: string
  externalId?: string
  accessKey?: string
  secretKey?: string
  sessionToken?: string
  ssoStartUrl?: string
  ssoRegion?: string
  ssoAccountId?: string
  ssoRoleName?: string
  freeTierSafeMode: boolean
  includeAllRegions: boolean
  enableCostExplorer: boolean
}

export function buildConnectPayload(params: ConnectPayloadParams): Record<string, unknown> {
  const base: Record<string, unknown> = {
    provider: params.provider,
    account_name: params.accountName.trim(),
    auth_method: params.authMethod,
    region: params.region.trim() || 'us-east-1',
    free_tier_safe_mode: params.freeTierSafeMode,
    include_all_regions: params.includeAllRegions,
    enable_cost_explorer: params.enableCostExplorer,
  }

  if (params.authMethod === 'iam_role') {
    base.role_arn = (params.roleArn || '').trim()
    if (params.externalId?.trim()) {
      base.external_id = params.externalId.trim()
    }
  } else if (params.authMethod === 'keys') {
    base.access_key = (params.accessKey || '').trim()
    base.secret_key = (params.secretKey || '').trim()
  } else if (params.authMethod === 'learner_lab') {
    base.access_key = (params.accessKey || '').trim()
    base.secret_key = (params.secretKey || '').trim()
    base.session_token = (params.sessionToken || '').trim()
  } else if (params.authMethod === 'sso') {
    base.sso_start_url = (params.ssoStartUrl || '').trim()
    base.sso_region = (params.ssoRegion || '').trim() || 'us-east-1'
    if (params.ssoAccountId?.trim()) base.sso_account_id = params.ssoAccountId.trim()
    if (params.ssoRoleName?.trim()) base.sso_role_name = params.ssoRoleName.trim()
  }

  return base
}

export function buildSsoPollPayload(
  sessionData: SsoStartResponse,
  fallbackRegion = 'us-east-1'
): {
  client_id: string
  client_secret: string
  device_code: string
  sso_region: string
} {
  return {
    client_id: sessionData.client_id || '',
    client_secret: sessionData.client_secret || '',
    device_code: sessionData.device_code || '',
    sso_region: (sessionData.sso_region || fallbackRegion || 'us-east-1').trim(),
  }
}

export function classifySsoPollResponse(
  data: SsoPollResponse | Record<string, unknown>
): 'pending' | 'slow_down' | 'authorized' | 'error' {
  const record = (data && typeof data === 'object' ? data : {}) as Record<string, unknown>
  const statusVal = String(record.status || '').toLowerCase()
  if (statusVal === 'slow_down') return 'slow_down'
  if (
    record.pending === true ||
    statusVal === 'pending' ||
    statusVal === 'authorization_pending'
  ) {
    return 'pending'
  }
  if (statusVal === 'expired' || statusVal === 'error') {
    return 'error'
  }
  if (record.authorized === true || statusVal === 'authorized' || statusVal === 'ready') {
    return 'authorized'
  }
  if (record.authorized === false) {
    return 'pending'
  }
  return 'authorized'
}

export interface SsoConnectPayloadParams {
  accountName: string
  accessToken: string
  accountId: string
  roleName: string
  ssoStartUrl?: string
  ssoRegion?: string
  region?: string
  freeTierSafeMode: boolean
  includeAllRegions: boolean
  enableCostExplorer: boolean
}

export function buildSsoConnectPayload(params: SsoConnectPayloadParams): Record<string, unknown> {
  const cleanSsoRegion = (params.ssoRegion || '').trim() || 'us-east-1'
  const cleanStartUrl = (params.ssoStartUrl || '').trim()
  return {
    account_name: params.accountName.trim() || `SSO-${params.accountId}`,
    access_token: params.accessToken,
    account_id: params.accountId,
    sso_account_id: params.accountId,
    role_name: params.roleName,
    sso_role_name: params.roleName,
    ...(cleanStartUrl ? { sso_start_url: cleanStartUrl } : {}),
    sso_region: cleanSsoRegion,
    region: (params.region || '').trim() || cleanSsoRegion,
    free_tier_safe_mode: params.freeTierSafeMode,
    include_all_regions: params.includeAllRegions,
    enable_cost_explorer: params.enableCostExplorer,
  }
}

interface CloudFormationPackage {
  external_id: string
  saas_account_id?: string
  quick_create_url: string
  template_yaml?: string
  required_permissions?: string[]
}

interface ConnectModalProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  onSuccess?: (payload: any) => void
  initialProfile?: any
  apiUrl: (path: string) => string
}

export function ConnectModal({ open, onOpenChange, onSuccess, initialProfile, apiUrl }: ConnectModalProps) {
  const [cloud, setCloud] = useState('AWS')
  const [authMethod, setAuthMethod] = useState<AuthMethod>('iam_role')
  const [accountName, setAccountName] = useState('')
  const [region, setRegion] = useState('us-east-1')

  // IAM Role + CloudFormation onboarding
  const [roleArn, setRoleArn] = useState('')
  const [externalId, setExternalId] = useState('')
  const [cfPackage, setCfPackage] = useState<CloudFormationPackage | null>(null)
  const [cfLoading, setCfLoading] = useState(false)
  const [copiedExternalId, setCopiedExternalId] = useState(false)

  // Keys & Learner Lab STS
  const [accessKey, setAccessKey] = useState('')
  const [secretKey, setSecretKey] = useState('')
  const [sessionToken, setSessionToken] = useState('')

  // IAM Identity Center (SSO OIDC)
  const [ssoStartUrl, setSsoStartUrl] = useState('')
  const [ssoRegion, setSsoRegion] = useState('us-east-1')
  const [ssoStep, setSsoStep] = useState<'idle' | 'polling' | 'authorized'>('idle')
  const [ssoSession, setSsoSession] = useState<SsoStartResponse | null>(null)
  const [ssoAccessToken, setSsoAccessToken] = useState('')
  const [ssoAccounts, setSsoAccounts] = useState<SsoAccountRole[]>([])
  const [selectedSsoAccountId, setSelectedSsoAccountId] = useState('')
  const [selectedSsoRoleName, setSelectedSsoRoleName] = useState('')
  const [ssoBusy, setSsoBusy] = useState(false)
  const [copiedUserCode, setCopiedUserCode] = useState(false)
  const pollTimerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const pollIntervalMsRef = useRef<number>(5000)

  // Free-Tier-Safe discovery toggles
  const [includeAllRegions, setIncludeAllRegions] = useState(true)
  const [freeTierSafeMode, setFreeTierSafeMode] = useState(true)
  const [enableCostExplorer, setEnableCostExplorer] = useState(false)

  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({})

  const stopSsoPolling = useCallback(() => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current)
      pollTimerRef.current = null
    }
  }, [])

  const resetSsoFlow = useCallback(() => {
    stopSsoPolling()
    pollIntervalMsRef.current = 5000
    setSsoStep('idle')
    setSsoSession(null)
    setSsoAccessToken('')
    setSsoAccounts([])
    setSelectedSsoAccountId('')
    setSelectedSsoRoleName('')
    setSsoBusy(false)
  }, [stopSsoPolling])

  useEffect(() => {
    if (!open) {
      stopSsoPolling()
      return
    }
    setError('')
    setSuccess('')
    setFieldErrors({})
    const profile = initialProfile || readStoredProfile()
    if (!profile) return
    setCloud(profile.provider || 'AWS')
    setAccountName(profile.account_name || '')
    const method = profile.auth_method as AuthMethod
    if (method && ['iam_role', 'sso', 'keys', 'learner_lab'].includes(method)) {
      setAuthMethod(method)
    }
    setRoleArn(profile.role_arn || '')
    setExternalId(profile.external_id || '')
    setSsoStartUrl(profile.sso_start_url || '')
    setSsoRegion(profile.sso_region || profile.region || 'us-east-1')
    setRegion(profile.region || 'us-east-1')
    if (typeof profile.include_all_regions === 'boolean') setIncludeAllRegions(profile.include_all_regions)
    if (typeof profile.free_tier_safe_mode === 'boolean') setFreeTierSafeMode(profile.free_tier_safe_mode)
    if (typeof profile.enable_cost_explorer === 'boolean') setEnableCostExplorer(profile.enable_cost_explorer)
  }, [open, initialProfile, stopSsoPolling])

  useEffect(() => {
    return () => stopSsoPolling()
  }, [stopSsoPolling])

  const handleTabChange = (nextTab: string) => {
    const method = nextTab as AuthMethod
    setAuthMethod(method)
    setError('')
    setSuccess('')
    setFieldErrors({})
    if (method !== 'sso') {
      stopSsoPolling()
    }
  }

  const copyText = async (value: string, onCopied: (flag: boolean) => void) => {
    try {
      await navigator.clipboard.writeText(value)
      onCopied(true)
      window.setTimeout(() => onCopied(false), 1800)
    } catch {
      // Clipboard API unavailable in non-secure contexts
    }
  }

  const loadCloudFormationQuickCreate = async () => {
    setCfLoading(true)
    setError('')
    try {
      const res = await fetch(apiUrl('/api/v2/onboarding/cloudformation'))
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(extractApiErrorMessage(data, 'Unable to load CloudFormation onboarding template'))
        return
      }
      setCfPackage(data)
      if (data?.external_id && !externalId) {
        setExternalId(data.external_id)
      }
    } catch (err) {
      captureException(err, { component: 'ConnectModal', extra: { action: 'cloudformation' } })
      setError('Failed to fetch CloudFormation onboarding package')
    } finally {
      setCfLoading(false)
    }
  }

  const pollSsoOnce = useCallback(
    async (sessionData: SsoStartResponse) => {
      try {
        const res = await fetch(apiUrl('/api/v1/connect-cloud/sso/poll'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(buildSsoPollPayload(sessionData, ssoRegion)),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok) {
          stopSsoPolling()
          setSsoStep('idle')
          setError(extractApiErrorMessage(data, 'SSO authorization polling failed'))
          return
        }

        const outcome = classifySsoPollResponse(data)
        if (outcome === 'pending') {
          return
        }
        if (outcome === 'slow_down') {
          const nextIntervalMs = Math.min(60000, pollIntervalMsRef.current + 5000)
          pollIntervalMsRef.current = nextIntervalMs
          if (pollTimerRef.current) {
            clearInterval(pollTimerRef.current)
            pollTimerRef.current = setInterval(() => {
              void pollSsoOnce(sessionData)
            }, nextIntervalMs)
          }
          return
        }
        if (outcome === 'error') {
          stopSsoPolling()
          setSsoStep('idle')
          setError(extractApiErrorMessage(data, data?.message || 'SSO session expired. Start again.'))
          return
        }

        const discoveredAccounts: SsoAccountRole[] = Array.isArray(data?.accounts) ? data.accounts : []
        stopSsoPolling()
        setSsoAccessToken(data?.access_token || '')
        setSsoAccounts(discoveredAccounts)
        if (discoveredAccounts.length > 0) {
          const firstAcc = discoveredAccounts[0]
          setSelectedSsoAccountId(firstAcc.account_id)
          const roles = firstAcc.roles || firstAcc.role_names || []
          setSelectedSsoRoleName(roles[0] || '')
          if (!accountName) {
            setAccountName(firstAcc.account_name || `AWS-${firstAcc.account_id}`)
          }
        }
        setSsoStep('authorized')
      } catch (err) {
        stopSsoPolling()
        setError('Network error while checking SSO authorization status')
        captureException(err, { component: 'ConnectModal', extra: { action: 'sso_poll' } })
      }
    },
    [accountName, apiUrl, ssoRegion, stopSsoPolling]
  )

  const startSsoFlow = async () => {
    const validation = validateForm(ssoStartSchema, {
      sso_start_url: ssoStartUrl,
      sso_region: ssoRegion,
    })
    if (!validation.success) {
      setFieldErrors(validation.errors)
      setError(Object.values(validation.errors)[0] || 'Enter a valid SSO Start URL and Region')
      return
    }

    setFieldErrors({})
    setError('')
    setSuccess('')
    setSsoBusy(true)
    stopSsoPolling()

    try {
      const res = await fetch(apiUrl('/api/v1/connect-cloud/sso/start'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sso_start_url: ssoStartUrl.trim(),
          sso_region: ssoRegion.trim(),
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(extractApiErrorMessage(data, 'Failed to start IAM Identity Center device login'))
        return
      }
      setSsoSession(data)
      setSsoStep('polling')
      const intervalMs = Math.max(2, Number(data?.interval || 5)) * 1000
      pollIntervalMsRef.current = intervalMs
      pollTimerRef.current = setInterval(() => {
        void pollSsoOnce(data)
      }, intervalMs)
    } catch (err) {
      captureException(err, { component: 'ConnectModal', extra: { action: 'sso_start' } })
      setError('Failed to start IAM Identity Center sign-in')
    } finally {
      setSsoBusy(false)
    }
  }

  const completeSsoConnect = async () => {
    if (!selectedSsoAccountId || !selectedSsoRoleName) {
      setError('Select an AWS account and IAM permission set role to continue.')
      return
    }
    setLoading(true)
    setError('')
    setSuccess('')
    try {
      const selectedAcc = ssoAccounts.find((a) => a.account_id === selectedSsoAccountId)
      const resolvedName = accountName.trim() || selectedAcc?.account_name || `AWS-${selectedSsoAccountId}`
      const payload = buildSsoConnectPayload({
        accountName: resolvedName,
        accessToken: ssoAccessToken,
        accountId: selectedSsoAccountId,
        roleName: selectedSsoRoleName,
        ssoStartUrl,
        ssoRegion,
        region,
        freeTierSafeMode,
        includeAllRegions,
        enableCostExplorer,
      })
      const res = await fetch(apiUrl('/api/v1/connect-cloud/sso/connect'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(extractApiErrorMessage(data, 'Failed to connect SSO AWS account'))
        return
      }
      setSuccess(data?.message || 'Connected via AWS IAM Identity Center')
      onSuccess?.({
        ...data,
        provider: data?.connection?.provider || 'AWS',
        aws_account_id: data?.aws_account_id || data?.connection?.aws_account_id || selectedSsoAccountId,
        account_name: data?.connection?.account_name || resolvedName,
        region: data?.connection?.region || region,
        auth_method: 'sso',
        sso_start_url: ssoStartUrl.trim(),
        sso_region: ssoRegion.trim(),
        free_tier_safe_mode: freeTierSafeMode,
        include_all_regions: includeAllRegions,
        enable_cost_explorer: enableCostExplorer,
      })
      window.setTimeout(() => onOpenChange(false), 700)
    } catch (err) {
      captureException(err, { component: 'ConnectModal', extra: { action: 'sso_connect' } })
      setError('Failed to complete IAM Identity Center connection')
    } finally {
      setLoading(false)
    }
  }

  const connect = async () => {
    if (cloud === 'AWS' && authMethod === 'builder_id') {
      setError('AWS Builder ID cannot directly access AWS accounts. Choose IAM Role, IAM Identity Center (SSO), or IAM Access Keys.')
      return
    }
    if (cloud === 'AWS' && authMethod === 'sso') {
      if (ssoStep === 'authorized') {
        await completeSsoConnect()
      } else {
        await startSsoFlow()
      }
      return
    }

    const payload = buildConnectPayload({
      provider: cloud,
      accountName,
      authMethod,
      region,
      roleArn,
      externalId,
      accessKey,
      secretKey,
      sessionToken,
      ssoStartUrl,
      ssoRegion,
      freeTierSafeMode,
      includeAllRegions,
      enableCostExplorer,
    })

    if (cloud === 'AWS') {
      const validation = validateForm(connectCloudSchema, payload)
      if (!validation.success) {
        setFieldErrors(validation.errors)
        setError(Object.values(validation.errors)[0] || 'Invalid inputs')
        addBreadcrumb({
          category: 'ui',
          message: 'Cloud connection rejected by client validation',
          level: 'warning',
          data: validation.errors,
        })
        return
      }
    }

    setFieldErrors({})
    setLoading(true)
    setError('')
    setSuccess('')
    addBreadcrumb({
      category: 'api',
      message: `Connecting cloud account: ${accountName || 'Unnamed'} (${authMethod})`,
      level: 'info',
    })

    try {
      const res = await fetch(apiUrl('/api/v1/connect-cloud'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      const data = await res.json().catch(() => ({}))
      if (res.ok) {
        setSuccess(data?.message || 'Connected to AWS account')
        onSuccess?.({
          ...data,
          provider: data?.connection?.provider || data?.provider || cloud,
          aws_account_id: data?.aws_account_id || data?.connection?.aws_account_id || data?.connection?.account_id,
          account_name: data?.connection?.account_name || accountName,
          region: data?.connection?.region || region,
          auth_method: authMethod,
          role_arn: roleArn,
          external_id: externalId,
          free_tier_safe_mode: freeTierSafeMode,
          include_all_regions: includeAllRegions,
          enable_cost_explorer: enableCostExplorer,
        })
        window.setTimeout(() => onOpenChange(false), 700)
      } else {
        setError(extractApiErrorMessage(data, `Connection failed (${res.status})`))
      }
    } catch (err) {
      console.error('Failed to connect account:', err)
      captureException(err, { component: 'ConnectModal', extra: { cloud, authMethod, accountName } })
      setError('Failed to connect account')
    } finally {
      setLoading(false)
    }
  }

  const selectedAccountObj = ssoAccounts.find((a) => a.account_id === selectedSsoAccountId)
  const availableSsoRoles = selectedAccountObj?.roles || selectedAccountObj?.role_names || []

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-card sm:max-w-2xl w-[95vw] max-h-[90vh] flex flex-col p-0 gap-0 shadow-2xl overflow-hidden">
        <DialogHeader className="p-6 pb-4 border-b border-border shrink-0">
          <div className="flex items-center justify-between gap-3">
            <div>
              <DialogTitle>Connect an AWS Free Tier or Cloud Account</DialogTitle>
              <DialogDescription className="mt-1">
                Verify live STS identity and scan multi-region inventory safely without incurring surprise API fees.
              </DialogDescription>
            </div>
            <Select value={cloud} onValueChange={(value) => setCloud(value ?? 'AWS')}>
              <SelectTrigger className="w-28 border-border bg-background shrink-0" aria-label="Cloud provider">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="AWS">AWS</SelectItem>
                <SelectItem value="GCP">GCP</SelectItem>
                <SelectItem value="Azure">Azure</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </DialogHeader>

        <div className="overflow-y-auto p-6 space-y-4 flex-1">
          {cloud === 'AWS' ? (
            <Tabs value={authMethod} onValueChange={handleTabChange} className="w-full">
              <TabsList className="grid w-full grid-cols-2 sm:grid-cols-5 h-auto gap-1 p-1">
                <TabsTrigger value="iam_role" className="text-xs py-1.5 px-2">
                  <ShieldCheck className="size-3.5" />
                  <span>IAM Role</span>
                </TabsTrigger>
                <TabsTrigger value="sso" className="text-xs py-1.5 px-2">
                  <UserCheck className="size-3.5" />
                  <span>SSO</span>
                </TabsTrigger>
                <TabsTrigger value="keys" className="text-xs py-1.5 px-2">
                  <KeyRound className="size-3.5" />
                  <span>Access Keys</span>
                </TabsTrigger>
                <TabsTrigger value="learner_lab" className="text-xs py-1.5 px-2">
                  <Layers className="size-3.5" />
                  <span>Temp STS</span>
                </TabsTrigger>
                <TabsTrigger value="builder_id" className="text-xs py-1.5 px-2">
                  <Info className="size-3.5" />
                  <span>Builder ID</span>
                </TabsTrigger>
              </TabsList>

              {/* 1. IAM Role (Free Tier Recommended) */}
              <TabsContent value="iam_role" className="mt-4 space-y-4">
                <div className="rounded-lg border border-emerald-500/25 bg-emerald-500/5 p-3.5 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <Badge className="bg-emerald-600 text-white text-[10px]">Free Tier Recommended</Badge>
                      <span className="text-xs font-semibold text-foreground">1-Click CloudFormation Read-Only Stack</span>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={loadCloudFormationQuickCreate}
                      disabled={cfLoading}
                      className="h-7 text-xs border-emerald-500/30"
                    >
                      {cfLoading ? (
                        <><Loader2 className="mr-1.5 size-3 animate-spin" />Preparing...</>
                      ) : (
                        <><Sparkles className="mr-1.5 size-3" />Generate Quick-Create Link</>
                      )}
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Deploy a least-privilege IAM Role in your AWS Free Tier account using STS <code className="font-mono">ExternalId</code> — zero static keys stored.
                  </p>
                  {cfPackage && (
                    <div className="rounded-md border border-border bg-background/80 p-3 space-y-2 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-muted-foreground">Generated External ID: </span>
                          <code className="font-mono font-semibold text-foreground">{cfPackage.external_id}</code>
                        </div>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-6 px-2 text-xs"
                          onClick={() => copyText(cfPackage.external_id, setCopiedExternalId)}
                        >
                          {copiedExternalId ? <><Check className="mr-1 size-3 text-emerald-600" />Copied</> : <><Copy className="mr-1 size-3" />Copy ID</>}
                        </Button>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={cfPackage.quick_create_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-700"
                        >
                          <ExternalLink className="size-3.5" />Launch CloudFormation Stack in AWS Console
                        </a>
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-sm block">
                    Account name
                    <Input
                      value={accountName}
                      onChange={(e) => setAccountName(e.target.value)}
                      placeholder="AWS Free Tier Personal"
                      className="mt-1.5 border-border bg-background"
                    />
                    {fieldErrors.account_name && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.account_name}</p>}
                  </label>
                  <label className="text-sm block">
                    Default region
                    <Input
                      value={region}
                      onChange={(e) => setRegion(e.target.value)}
                      placeholder="us-east-1"
                      className="mt-1.5 border-border bg-background font-mono"
                    />
                    {fieldErrors.region && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.region}</p>}
                  </label>
                </div>

                <label className="text-sm block">
                  IAM Role ARN
                  <Input
                    value={roleArn}
                    onChange={(e) => setRoleArn(e.target.value)}
                    placeholder="arn:aws:iam::123456789012:role/CloudPulseFinOpsRole"
                    className="mt-1.5 border-border bg-background font-mono"
                  />
                  {fieldErrors.role_arn && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.role_arn}</p>}
                </label>

                <label className="text-sm block">
                  External ID <span className="text-xs text-muted-foreground">(recommended for confused-deputy protection)</span>
                  <Input
                    value={externalId}
                    onChange={(e) => setExternalId(e.target.value)}
                    placeholder="cp-external-id"
                    className="mt-1.5 border-border bg-background font-mono"
                  />
                  {fieldErrors.external_id && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.external_id}</p>}
                </label>
              </TabsContent>

              {/* 2. IAM Identity Center (SSO OIDC) */}
              <TabsContent value="sso" className="mt-4 space-y-4">
                <div className="rounded-lg border border-sky-500/20 bg-sky-500/5 p-3 text-xs text-muted-foreground">
                  Sign in via AWS IAM Identity Center (OIDC device authorization) if your AWS account or Organization uses AWS SSO.
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-sm block">
                    SSO Start URL
                    <Input
                      value={ssoStartUrl}
                      onChange={(e) => setSsoStartUrl(e.target.value)}
                      placeholder="https://d-1234567890.awsapps.com/start"
                      className="mt-1.5 border-border bg-background font-mono"
                      disabled={ssoStep !== 'idle'}
                    />
                    {fieldErrors.sso_start_url && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.sso_start_url}</p>}
                  </label>
                  <label className="text-sm block">
                    SSO Region
                    <Input
                      value={ssoRegion}
                      onChange={(e) => setSsoRegion(e.target.value)}
                      placeholder="us-east-1"
                      className="mt-1.5 border-border bg-background font-mono"
                      disabled={ssoStep !== 'idle'}
                    />
                    {fieldErrors.sso_region && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.sso_region}</p>}
                  </label>
                </div>

                {ssoStep === 'polling' && ssoSession && (
                  <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-foreground flex items-center gap-1.5">
                        <Loader2 className="size-3.5 animate-spin text-amber-600" />
                        Waiting for browser authorization...
                      </span>
                      <Button type="button" variant="ghost" size="sm" className="h-6 text-xs" onClick={resetSsoFlow}>
                        Cancel
                      </Button>
                    </div>
                    <div className="flex flex-wrap items-center gap-3">
                      <div className="rounded-md border border-border bg-background px-3 py-1.5 font-mono text-base font-bold tracking-widest text-foreground">
                        {ssoSession.user_code}
                      </div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => copyText(ssoSession.user_code, setCopiedUserCode)}
                      >
                        {copiedUserCode ? <><Check className="mr-1.5 size-3.5 text-emerald-600" />Copied</> : <><Copy className="mr-1.5 size-3.5" />Copy code</>}
                      </Button>
                      <a
                        href={ssoSession.verification_uri_complete || ssoSession.verification_uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-md bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
                      >
                        <ExternalLink className="size-3.5" />Authorize in AWS SSO
                      </a>
                    </div>
                    <div>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="text-xs"
                        onClick={() => void pollSsoOnce(ssoSession)}
                      >
                        <RefreshCw className="mr-1.5 size-3" />Check Authorization Now
                      </Button>
                    </div>
                  </div>
                )}

                {ssoStep === 'authorized' && (
                  <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-3">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-emerald-700 dark:text-emerald-300 flex items-center gap-1.5">
                        <CheckCircle2 className="size-4" />SSO Authorized — Select AWS Account & Role
                      </span>
                      <Button type="button" variant="ghost" size="sm" className="h-6 text-xs" onClick={resetSsoFlow}>
                        Switch SSO Session
                      </Button>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="text-xs block">
                        Discovered AWS Account
                        <Select
                          value={selectedSsoAccountId}
                          onValueChange={(val) => {
                            const accId = val ?? ''
                            setSelectedSsoAccountId(accId)
                            const acc = ssoAccounts.find((a) => a.account_id === accId)
                            const roles = acc?.roles || acc?.role_names || []
                            setSelectedSsoRoleName(roles[0] || '')
                            if (acc?.account_name) setAccountName(acc.account_name)
                          }}
                        >
                          <SelectTrigger className="mt-1.5 w-full border-border bg-background">
                            <SelectValue placeholder="Choose account" />
                          </SelectTrigger>
                          <SelectContent>
                            {ssoAccounts.map((acc) => (
                              <SelectItem key={acc.account_id} value={acc.account_id}>
                                {acc.account_name ? `${acc.account_name} (${acc.account_id})` : acc.account_id}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </label>
                      <label className="text-xs block">
                        Permission Set Role
                        <Select
                          value={selectedSsoRoleName}
                          onValueChange={(val) => setSelectedSsoRoleName(val ?? '')}
                        >
                          <SelectTrigger className="mt-1.5 w-full border-border bg-background">
                            <SelectValue placeholder="Choose role" />
                          </SelectTrigger>
                          <SelectContent>
                            {availableSsoRoles.map((role) => (
                              <SelectItem key={role} value={role}>
                                {role}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </label>
                    </div>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="text-xs block">
                        Display Name
                        <Input
                          value={accountName}
                          onChange={(e) => setAccountName(e.target.value)}
                          placeholder="AWS SSO Account"
                          className="mt-1.5 border-border bg-background"
                        />
                      </label>
                      <label className="text-xs block">
                        Primary Scan Region
                        <Input
                          value={region}
                          onChange={(e) => setRegion(e.target.value)}
                          placeholder="us-east-1"
                          className="mt-1.5 border-border bg-background font-mono"
                        />
                      </label>
                    </div>
                  </div>
                )}
              </TabsContent>

              {/* 3. Static IAM User Access Keys */}
              <TabsContent value="keys" className="mt-4 space-y-4">
                <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                  Use read-only IAM User keys for self-hosted/local AWS Free Tier accounts (never paste root account keys).
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-sm block">
                    Account name
                    <Input
                      value={accountName}
                      onChange={(e) => setAccountName(e.target.value)}
                      placeholder="AWS Free Tier Account"
                      className="mt-1.5 border-border bg-background"
                    />
                    {fieldErrors.account_name && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.account_name}</p>}
                  </label>
                  <label className="text-sm block">
                    Default region
                    <Input
                      value={region}
                      onChange={(e) => setRegion(e.target.value)}
                      placeholder="us-east-1"
                      className="mt-1.5 border-border bg-background font-mono"
                    />
                    {fieldErrors.region && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.region}</p>}
                  </label>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-sm block">
                    Access Key ID
                    <Input
                      value={accessKey}
                      onChange={(e) => setAccessKey(e.target.value)}
                      placeholder="AKIA..."
                      className="mt-1.5 border-border bg-background font-mono"
                    />
                    {fieldErrors.access_key && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.access_key}</p>}
                  </label>
                  <label className="text-sm block">
                    Secret Access Key
                    <Input
                      value={secretKey}
                      onChange={(e) => setSecretKey(e.target.value)}
                      placeholder="••••••••••••••••"
                      type="password"
                      className="mt-1.5 border-border bg-background font-mono"
                    />
                    {fieldErrors.secret_key && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.secret_key}</p>}
                  </label>
                </div>
              </TabsContent>

              {/* 4. Temporary STS / Learner Lab */}
              <TabsContent value="learner_lab" className="mt-4 space-y-4">
                <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
                  Zero-persistence quick connect using short-lived STS credentials (<code className="font-mono">ASIA...</code> + Session Token) or AWS Academy Learner Lab.
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-sm block">
                    Account name
                    <Input
                      value={accountName}
                      onChange={(e) => setAccountName(e.target.value)}
                      placeholder="AWS Sandbox / Learner Lab"
                      className="mt-1.5 border-border bg-background"
                    />
                    {fieldErrors.account_name && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.account_name}</p>}
                  </label>
                  <label className="text-sm block">
                    Default region
                    <Input
                      value={region}
                      onChange={(e) => setRegion(e.target.value)}
                      placeholder="us-east-1"
                      className="mt-1.5 border-border bg-background font-mono"
                    />
                    {fieldErrors.region && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.region}</p>}
                  </label>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-sm block">
                    Temporary Access Key ID
                    <Input
                      value={accessKey}
                      onChange={(e) => setAccessKey(e.target.value)}
                      placeholder="ASIA..."
                      className="mt-1.5 border-border bg-background font-mono"
                    />
                    {fieldErrors.access_key && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.access_key}</p>}
                  </label>
                  <label className="text-sm block">
                    Temporary Secret Key
                    <Input
                      value={secretKey}
                      onChange={(e) => setSecretKey(e.target.value)}
                      placeholder="••••••••••••••••"
                      type="password"
                      className="mt-1.5 border-border bg-background font-mono"
                    />
                    {fieldErrors.secret_key && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.secret_key}</p>}
                  </label>
                </div>
                <label className="text-sm block">
                  Session Token
                  <Input
                    value={sessionToken}
                    onChange={(e) => setSessionToken(e.target.value)}
                    placeholder="IQoJb3JpZ2luX2Vj..."
                    className="mt-1.5 border-border bg-background font-mono"
                  />
                  {fieldErrors.session_token && <p className="mt-1 text-xs text-red-600 dark:text-red-400">{fieldErrors.session_token}</p>}
                </label>
              </TabsContent>

              {/* 5. AWS Builder ID Guide Tab (NOT a broken credential form) */}
              <TabsContent value="builder_id" className="mt-4 space-y-4">
                <div className="rounded-xl border border-amber-500/30 bg-amber-500/5 p-4 space-y-3">
                  <div className="flex items-start gap-2.5">
                    <Info className="size-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                    <div className="space-y-1.5">
                      <h4 className="text-sm font-semibold text-foreground">
                        Why AWS Builder ID cannot directly fetch cloud resources or costs
                      </h4>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        <strong>AWS Builder ID</strong> is a personal developer profile used for Amazon Q Developer, AWS CodeCatalyst,
                        AWS Builder Center, and AWS Skill Builder. It issues developer-tool OAuth tokens (<code className="font-mono">BuilderIdUser</code>)
                        and does <strong>not</strong> represent an AWS Account or grant IAM/STS SigV4 access to EC2, S3, Free Tier Usage, or Billing APIs.
                      </p>
                      <p className="text-xs text-muted-foreground leading-relaxed">
                        To inspect complete multi-region cloud inventory, Free Tier limits, and budgets, connect an{' '}
                        <strong>AWS Free Tier Account</strong> (Free Plan or Paid Plan) or sign in through your organization&apos;s{' '}
                        <strong>IAM Identity Center (SSO)</strong>.
                      </p>
                    </div>
                  </div>

                  <div className="pt-2 flex flex-wrap gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => handleTabChange('iam_role')}
                      className="bg-emerald-600 text-white hover:bg-emerald-700 text-xs"
                    >
                      <ShieldCheck className="mr-1.5 size-3.5" />
                      Connect AWS Free Tier (IAM Role)
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => handleTabChange('keys')}
                      className="text-xs"
                    >
                      <KeyRound className="mr-1.5 size-3.5" />
                      Connect AWS Free Tier (Access Keys)
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => handleTabChange('sso')}
                      className="text-xs"
                    >
                      <UserCheck className="mr-1.5 size-3.5" />
                      Use IAM Identity Center (SSO)
                    </Button>
                  </div>
                </div>
              </TabsContent>
            </Tabs>
          ) : (
            <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm block">
                  Account name
                  <Input
                    value={accountName}
                    onChange={(e) => setAccountName(e.target.value)}
                    placeholder={`${cloud} Production`}
                    className="mt-1.5 border-border bg-background"
                  />
                </label>
                <label className="text-sm block">
                  Region
                  <Input
                    value={region}
                    onChange={(e) => setRegion(e.target.value)}
                    placeholder="us-east-1"
                    className="mt-1.5 border-border bg-background font-mono"
                  />
                </label>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="text-sm block">
                  Access Key / Client ID
                  <Input
                    value={accessKey}
                    onChange={(e) => setAccessKey(e.target.value)}
                    placeholder="Key / Client ID"
                    className="mt-1.5 border-border bg-background"
                  />
                </label>
                <label className="text-sm block">
                  Secret Key
                  <Input
                    value={secretKey}
                    onChange={(e) => setSecretKey(e.target.value)}
                    type="password"
                    placeholder="••••••••••••••••"
                    className="mt-1.5 border-border bg-background"
                  />
                </label>
              </div>
            </div>
          )}

          {/* Free-Tier-Safe Discovery Toggles */}
          {cloud === 'AWS' && authMethod !== 'builder_id' && (
            <div className="rounded-xl border border-border bg-muted/20 p-3.5 space-y-2.5">
              <div className="text-xs font-semibold text-foreground">Discovery & Free-Tier Cost Safety</div>
              <label className="flex items-start gap-2.5 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeAllRegions}
                  onChange={(e) => setIncludeAllRegions(e.target.checked)}
                  className="mt-0.5 accent-sky-600 rounded"
                />
                <span>
                  <span className="font-medium text-foreground">Scan all enabled AWS regions</span>
                  <span className="block text-muted-foreground">
                    Discovers resources across every opted-in region via free DescribeRegions, Resource Tagging, and service APIs.
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={freeTierSafeMode}
                  onChange={(e) => setFreeTierSafeMode(e.target.checked)}
                  className="mt-0.5 accent-emerald-600 rounded"
                />
                <span>
                  <span className="font-medium text-foreground">Free-Tier-Safe Mode (recommended)</span>
                  <span className="block text-muted-foreground">
                    Uses free GetFreeTierUsage, DescribeBudgets, and CloudWatch GetMetricStatistics (1M free/mo).
                  </span>
                </span>
              </label>

              <label className="flex items-start gap-2.5 text-xs cursor-pointer">
                <input
                  type="checkbox"
                  checked={enableCostExplorer}
                  onChange={(e) => setEnableCostExplorer(e.target.checked)}
                  className="mt-0.5 accent-amber-600 rounded"
                />
                <span>
                  <span className="font-medium text-foreground flex flex-wrap items-center gap-1.5">
                    <span>Enable AWS Cost Explorer API</span>
                    <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300 text-[10px]">
                      $0.01/request AWS Cost Explorer fee
                    </Badge>
                  </span>
                  <span className="block text-muted-foreground">
                    Off by default to keep Free Tier accounts at $0. Enable only if you want live ce:GetCostAndUsage syncs.
                  </span>
                </span>
              </label>

              {enableCostExplorer && (
                <div className="flex items-start gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-2 text-[11px] text-amber-800 dark:text-amber-200">
                  <AlertTriangle className="size-3.5 shrink-0 mt-0.5" />
                  <span>
                    AWS charges <strong>$0.01/request AWS Cost Explorer fee</strong> for every <code className="font-mono">ce:GetCostAndUsage</code> API call (including pagination).
                  </span>
                </div>
              )}
            </div>
          )}

          {error && (
            <div role="alert" className="rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-700 dark:text-red-300">
              {error}
            </div>
          )}
          {success && (
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">
              {success}
            </div>
          )}
        </div>

        {!(cloud === 'AWS' && authMethod === 'builder_id') && (
          <div className="p-4 px-6 border-t border-border bg-muted/20 shrink-0">
            <Button
              onClick={connect}
              disabled={loading || ssoBusy || (cloud === 'AWS' && authMethod === 'sso' && ssoStep === 'polling')}
              className="w-full bg-sky-600 dark:bg-sky-400 text-white dark:text-slate-950 hover:bg-sky-700 dark:hover:bg-sky-300 font-semibold shadow-xs"
            >
              {loading || ssoBusy ? (
                <><RefreshCw className="animate-spin mr-1.5 size-4" />{authMethod === 'sso' ? 'Connecting SSO...' : 'Verifying STS Identity...'}</>
              ) : cloud === 'AWS' && authMethod === 'sso' ? (
                ssoStep === 'authorized'
                  ? 'Connect Selected AWS Account'
                  : ssoStep === 'polling'
                  ? 'Waiting for AWS SSO Authorization...'
                  : 'Start SSO Sign-In'
              ) : (
                'Verify & Connect Account'
              )}
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

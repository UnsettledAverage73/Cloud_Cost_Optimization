import type { Currency } from '@/types/dashboard'

const DEFAULT_PROD_BACKEND_ORIGIN = 'https://cloud-cost-optimization.onrender.com'

const INR_FORMATTER = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  maximumFractionDigits: 0,
})

const USD_FORMATTER = new Intl.NumberFormat('en-US', {
  style: 'currency',
  currency: 'USD',
  maximumFractionDigits: 0,
})

const INT_FORMATTER = new Intl.NumberFormat('en-US')

export function getApiBase(): string {
  if (process.env.NEXT_PUBLIC_API_URL) {
    return process.env.NEXT_PUBLIC_API_URL.replace(/\/+$/, '')
  }
  if (typeof window !== 'undefined') {
    const host = window.location.hostname
    const port = window.location.port
    if ((host === 'localhost' || host === '127.0.0.1') && port !== '8000') {
      return `http://${host}:8000`
    }
    if (host.endsWith('.onrender.com') && host.includes('frontend')) {
      return DEFAULT_PROD_BACKEND_ORIGIN
    }
  }
  return ''
}

export const apiUrl = (path: string) => {
  if (path.startsWith('http')) return path
  const base = getApiBase()
  return `${base}${path}`
}

export function getWsBase(): string {
  const explicitWs = (process.env.NEXT_PUBLIC_WS_URL || '').trim().replace(/\/+$/, '')
  if (explicitWs) {
    return explicitWs.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:')
  }
  const apiBase = getApiBase()
  if (apiBase) {
    return apiBase.replace(/^http:/i, 'ws:').replace(/^https:/i, 'wss:')
  }
  if (typeof window !== 'undefined') {
    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
    return `${protocol}//${window.location.host}`
  }
  return 'ws://localhost:8000'
}

export function wsUrl(path: string, params?: Record<string, string | undefined>): string {
  const base = getWsBase()
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const search = new URLSearchParams()
  if (params) {
    for (const [k, v] of Object.entries(params)) {
      if (v) search.set(k, v)
    }
  }
  const qs = search.toString()
  return qs ? `${base}${normalizedPath}?${qs}` : `${base}${normalizedPath}`
}

export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || Number.isNaN(bytes)) return 'N/A'
  if (bytes <= 0) return '0 B'
  const k = 1024
  const sizes = ['B', 'KB', 'MB', 'GB', 'TB']
  const i = Math.min(sizes.length - 1, Math.floor(Math.log(bytes) / Math.log(k)))
  return `${parseFloat((bytes / Math.pow(k, i)).toFixed(1))} ${sizes[i]}`
}

export function formatCurrency(
  value: number | null | undefined,
  curr: Currency = 'USD',
  rate = 84.0
): string {
  if (typeof value !== 'number' || Number.isNaN(value)) return curr === 'INR' ? '₹0' : '$0'
  if (curr === 'INR') {
    const inrVal = value * rate
    if (inrVal >= 10_000_000) {
      return `₹${(inrVal / 10_000_000).toFixed(2)} Cr`
    }
    if (inrVal >= 100_000) {
      return `₹${(inrVal / 100_000).toFixed(2)} L`
    }
    return INR_FORMATTER.format(inrVal)
  }
  if (value >= 1_000_000) {
    return `$${(value / 1_000_000).toFixed(2)}M`
  }
  return USD_FORMATTER.format(value)
}

export function formatInteger(value: number | null | undefined): string {
  if (typeof value !== 'number' || Number.isNaN(value)) return '0'
  return INT_FORMATTER.format(value)
}

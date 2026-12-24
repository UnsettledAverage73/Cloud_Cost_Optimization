import { describe, it, expect, afterEach, vi } from 'vitest'
import { sanitizeSvg } from '@/lib/sanitize'
import { formatBytes, formatCurrency, getWsBase, wsUrl } from '@/lib/formatters'

describe('sanitizeSvg', () => {
  it('returns empty string for empty or non-string input', () => {
    expect(sanitizeSvg('')).toBe('')
    expect(sanitizeSvg(null as unknown as string)).toBe('')
  })

  it('strips script, iframe, object, embed, and foreignObject elements', () => {
    const dirty = [
      '<svg xmlns="http://www.w3.org/2000/svg">',
      '<script>alert(1)</script>',
      '<script src="https://evil.test/x.js" />',
      '<iframe src="https://evil.test"></iframe>',
      '<object data="evil.swf"></object>',
      '<embed src="evil.swf">',
      '<foreignObject><div>xss</div></foreignObject>',
      '<path d="M0 0 L10 10" />',
      '</svg>',
    ].join('')

    const clean = sanitizeSvg(dirty)
    expect(clean).not.toMatch(/<script/i)
    expect(clean).not.toMatch(/<iframe/i)
    expect(clean).not.toMatch(/<object/i)
    expect(clean).not.toMatch(/<embed/i)
    expect(clean).not.toMatch(/<foreignObject/i)
    expect(clean).toContain('<path d="M0 0 L10 10" />')
  })

  it('strips inline event handlers and dangerous URI schemes', () => {
    const dirty =
      '<svg><a xlink:href="javascript:alert(1)" href="vbscript:msgbox(1)"><rect onclick="alert(2)" onerror=alert(3) width="10" height="10" /></a><image src=\'data:text/html,<script>alert(4)</script>\' /><a href=javascript:alert(5)>x</a></svg>'

    const clean = sanitizeSvg(dirty)
    expect(clean).not.toMatch(/\bonclick=/i)
    expect(clean).not.toMatch(/\bonerror=/i)
    expect(clean).not.toMatch(/javascript:/i)
    expect(clean).not.toMatch(/vbscript:/i)
    expect(clean).not.toMatch(/data:text\/html/i)
    expect(clean).toContain('<rect width="10" height="10" />')
  })

  it('preserves valid Mermaid SVG markup and safe hrefs', () => {
    const valid =
      '<svg viewBox="0 0 100 100"><g class="node"><rect width="40" height="20" /><text>EC2</text><a href="https://aws.amazon.com">AWS</a></g></svg>'
    expect(sanitizeSvg(valid)).toBe(valid)
  })
})

describe('wsUrl and getWsBase', () => {
  const originalApiUrl = process.env.NEXT_PUBLIC_API_URL
  const originalWsUrl = process.env.NEXT_PUBLIC_WS_URL

  afterEach(() => {
    process.env.NEXT_PUBLIC_API_URL = originalApiUrl
    process.env.NEXT_PUBLIC_WS_URL = originalWsUrl
    vi.unstubAllGlobals()
  })

  it('converts http and https API URLs to ws and wss bases', () => {
    delete process.env.NEXT_PUBLIC_WS_URL
    process.env.NEXT_PUBLIC_API_URL = 'http://localhost:8000/'
    expect(getWsBase()).toBe('ws://localhost:8000')

    process.env.NEXT_PUBLIC_API_URL = 'https://cloud-cost-optimization.onrender.com///'
    expect(getWsBase()).toBe('wss://cloud-cost-optimization.onrender.com')
  })

  it('prefers NEXT_PUBLIC_WS_URL when configured', () => {
    process.env.NEXT_PUBLIC_API_URL = 'https://api.example.com'
    process.env.NEXT_PUBLIC_WS_URL = 'https://ws.example.com/'
    expect(getWsBase()).toBe('wss://ws.example.com')
  })

  it('builds encoded WebSocket URLs and omits empty query params', () => {
    delete process.env.NEXT_PUBLIC_WS_URL
    process.env.NEXT_PUBLIC_API_URL = 'https://cloud-cost-optimization.onrender.com'
    expect(
      wsUrl('ws/events', { session_id: 'cp-123 abc', empty: '', missing: undefined })
    ).toBe('wss://cloud-cost-optimization.onrender.com/ws/events?session_id=cp-123+abc')
  })
})

describe('formatBytes', () => {
  it('handles null, undefined, NaN, and non-positive values', () => {
    expect(formatBytes(null)).toBe('N/A')
    expect(formatBytes(undefined)).toBe('N/A')
    expect(formatBytes(Number.NaN)).toBe('N/A')
    expect(formatBytes(0)).toBe('0 B')
    expect(formatBytes(-512)).toBe('0 B')
  })

  it('formats KB, MB, GB, and TB values accurately', () => {
    expect(formatBytes(1024)).toBe('1 KB')
    expect(formatBytes(1536)).toBe('1.5 KB')
    expect(formatBytes(1024 ** 2)).toBe('1 MB')
    expect(formatBytes(2.5 * 1024 ** 3)).toBe('2.5 GB')
    expect(formatBytes(1024 ** 4)).toBe('1 TB')
  })
})

describe('formatCurrency', () => {
  it('formats USD values including millions and invalid inputs', () => {
    expect(formatCurrency(null, 'USD')).toBe('$0')
    expect(formatCurrency(Number.NaN, 'USD')).toBe('$0')
    expect(formatCurrency(1250, 'USD')).toBe('$1,250')
    expect(formatCurrency(1_500_000, 'USD')).toBe('$1.50M')
  })

  it('formats INR values including lakhs, crores, and invalid inputs', () => {
    expect(formatCurrency(null, 'INR')).toBe('₹0')
    expect(formatCurrency(100, 'INR', 84)).toBe('₹8,400')
    expect(formatCurrency(2000, 'INR', 84)).toBe('₹1.68 L')
    expect(formatCurrency(200_000, 'INR', 84)).toBe('₹1.68 Cr')
  })
})

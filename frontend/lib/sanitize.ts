/**
 * Lightweight, zero-dependency SVG sanitizer for rendered Mermaid diagrams.
 * Defense-in-depth alongside Mermaid `securityLevel: 'strict'`.
 */
export function sanitizeSvg(rawSvg: string): string {
  if (!rawSvg || typeof rawSvg !== 'string') return ''

  let clean = rawSvg
  // Remove dangerous elements and their contents (including self-closing forms)
  clean = clean.replace(/<script\b[\s\S]*?(?:<\/script\s*>|\/>)/gi, '')
  clean = clean.replace(/<iframe\b[\s\S]*?(?:<\/iframe\s*>|\/>)/gi, '')
  clean = clean.replace(/<object\b[\s\S]*?(?:<\/object\s*>|\/>)/gi, '')
  clean = clean.replace(/<embed\b[\s\S]*?(?:<\/embed\s*>|\/?>)/gi, '')
  clean = clean.replace(/<foreignObject\b[\s\S]*?(?:<\/foreignObject\s*>|\/>)/gi, '')
  // Strip inline event handlers (onclick, onerror, onload, etc.)
  clean = clean.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
  // Neutralize javascript: / vbscript: / data:text/html URIs in href/xlink:href/src (quoted or unquoted)
  clean = clean.replace(
    /\s(xlink:href|href|src)\s*=\s*(?:"\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"]*"|'\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^']*'|(?:javascript|vbscript|data\s*:\s*text\/html)[^\s>]*)/gi,
    ' $1=""'
  )
  return clean
}

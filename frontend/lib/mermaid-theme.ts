export type DiagramRole = 'baseline' | 'target' | 'savings' | 'warning'

export interface MermaidPalette {
  background: string
  nodeFill: string
  nodeBorder: string
  nodeText: string
  clusterFill: string
  clusterBorder: string
  lineColor: string
  edgeLabelBg: string
  edgeLabelText: string
  roles: Record<DiagramRole, { fill: string; stroke: string; color: string }>
}

export function getMermaidPalette(isLight: boolean): MermaidPalette {
  if (isLight) {
    return {
      background: '#f8fafc',
      nodeFill: '#ffffff',
      nodeBorder: '#334155',
      nodeText: '#0f172a',
      clusterFill: '#f1f5f9',
      clusterBorder: '#94a3b8',
      lineColor: '#334155',
      edgeLabelBg: '#ffffff',
      edgeLabelText: '#1e293b',
      roles: {
        baseline: { fill: '#f1f5f9', stroke: '#475569', color: '#0f172a' },
        target: { fill: '#eff6ff', stroke: '#2563eb', color: '#1e3a8a' },
        savings: { fill: '#ecfdf5', stroke: '#059669', color: '#065f46' },
        warning: { fill: '#fffbeb', stroke: '#d97706', color: '#92400e' },
      },
    }
  }

  return {
    background: '#09090b',
    nodeFill: '#18181b',
    nodeBorder: '#71717a',
    nodeText: '#f4f4f5',
    clusterFill: '#111113',
    clusterBorder: '#3f3f46',
    lineColor: '#94a3b8',
    edgeLabelBg: '#18181b',
    edgeLabelText: '#e2e8f0',
    roles: {
      baseline: { fill: '#18181b', stroke: '#71717a', color: '#f4f4f5' },
      target: { fill: '#0c1f3a', stroke: '#38bdf8', color: '#e0f2fe' },
      savings: { fill: '#052e16', stroke: '#34d399', color: '#d1fae5' },
      warning: { fill: '#2c1a04', stroke: '#fbbf24', color: '#fef3c7' },
    },
  }
}

export function buildMermaidConfig(isLight: boolean) {
  const palette = getMermaidPalette(isLight)
  return {
    startOnLoad: false,
    securityLevel: 'strict' as const,
    htmlLabels: false,
    theme: 'base' as const,
    flowchart: {
      htmlLabels: false,
      useMaxWidth: true,
      curve: 'basis' as const,
      padding: 18,
      nodeSpacing: 52,
      rankSpacing: 64,
    },
    sequence: {
      useMaxWidth: true,
      actorMargin: 44,
      messageMargin: 32,
      boxMargin: 10,
      mirrorActors: false,
    },
    themeVariables: {
      darkMode: !isLight,
      background: palette.background,
      primaryColor: palette.nodeFill,
      primaryTextColor: palette.nodeText,
      primaryBorderColor: palette.nodeBorder,
      secondaryColor: palette.roles.target.fill,
      secondaryTextColor: palette.roles.target.color,
      secondaryBorderColor: palette.roles.target.stroke,
      tertiaryColor: palette.clusterFill,
      tertiaryTextColor: palette.nodeText,
      tertiaryBorderColor: palette.clusterBorder,
      mainBkg: palette.nodeFill,
      nodeBkg: palette.nodeFill,
      nodeBorder: palette.nodeBorder,
      textColor: palette.nodeText,
      lineColor: palette.lineColor,
      clusterBkg: palette.clusterFill,
      clusterBorder: palette.clusterBorder,
      edgeLabelBackground: palette.edgeLabelBg,
      // Sequence diagram tokens
      actorBkg: palette.nodeFill,
      actorBorder: palette.nodeBorder,
      actorTextColor: palette.nodeText,
      actorLineColor: palette.lineColor,
      signalColor: palette.lineColor,
      signalTextColor: palette.nodeText,
      noteBkgColor: palette.roles.warning.fill,
      noteBorderColor: palette.roles.warning.stroke,
      noteTextColor: palette.roles.warning.color,
      labelBoxBkgColor: palette.clusterFill,
      labelBoxBorderColor: palette.clusterBorder,
      labelTextColor: palette.nodeText,
      loopTextColor: palette.nodeText,
      activationBkgColor: palette.roles.target.fill,
      activationBorderColor: palette.roles.target.stroke,
      // State diagram tokens
      labelColor: palette.nodeText,
      altBackground: palette.clusterFill,
      fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif',
      fontSize: '13px',
    },
  }
}

function classifyFlowchartNode(nodeId: string, label: string): DiagramRole {
  const text = `${nodeId} ${label}`.toLowerCase()
  if (/(saving|roi|reduction|optimal|healthy|approved|promote|done|pass)/.test(text)) {
    return 'savings'
  }
  if (/(watchdog|alert|idle|breach|spike|rollback|warn|risk|error|freeze)/.test(text)) {
    return 'warning'
  }
  if (/(graviton|arm64|target|plan|terraform|pr\b|canary|compute|p95|deploy|rightsize)/.test(text)) {
    return 'target'
  }
  return 'baseline'
}

export interface EnhancedMermaidResult {
  source: string
  rolesUsed: DiagramRole[]
  isFlowchart: boolean
}

/**
 * Normalizes Mermaid source for strict native-SVG rendering (`htmlLabels: false`)
 * and injects semantic Light/Dark-aware `classDef` styling on flowchart nodes
 * when the diagram does not already define custom styles.
 */
export function enhanceMermaidChart(rawChart: string, isLight: boolean): EnhancedMermaidResult {
  const normalized = rawChart
    .trim()
    .replace(/<br\s*\/?>/gi, '\\n')

  const firstLine = normalized.split('\n')[0]?.trim().toLowerCase() || ''
  const isFlowchart = /^(flowchart|graph)\b/.test(firstLine)
  const hasCustomStyles = /^\s*(classDef|style|class)\s+/m.test(normalized)

  if (!isFlowchart || hasCustomStyles) {
    return { source: normalized, rolesUsed: [], isFlowchart }
  }

  const nodeMatches = new Map<string, DiagramRole>()
  const nodePattern = /\b([A-Za-z][A-Za-z0-9_]*)\s*(?:\["([^"]*)"\]|\['([^']*)'\]|\(\["([^"]*)"\]\)|\(\("([^"]*)"\)\)|\("([^"]*)"\)|\{([^}]*)\})/g
  let match: RegExpExecArray | null
  while ((match = nodePattern.exec(normalized)) !== null) {
    const id = match[1]
    if (id.toLowerCase() === 'subgraph' || id.toLowerCase() === 'end') continue
    const label = match[2] || match[3] || match[4] || match[5] || match[6] || match[7] || ''
    if (!nodeMatches.has(id)) {
      nodeMatches.set(id, classifyFlowchartNode(id, label))
    }
  }

  if (nodeMatches.size === 0) {
    return { source: normalized, rolesUsed: [], isFlowchart }
  }

  const palette = getMermaidPalette(isLight)
  const rolesSet = new Set<DiagramRole>(nodeMatches.values())
  const lines = [normalized]

  for (const role of rolesSet) {
    const colors = palette.roles[role]
    lines.push(
      `classDef cp_${role} fill:${colors.fill},stroke:${colors.stroke},color:${colors.color},stroke-width:1.75px`
    )
  }
  for (const [id, role] of nodeMatches.entries()) {
    lines.push(`class ${id} cp_${role}`)
  }

  const orderedRoles: DiagramRole[] = ['baseline', 'target', 'savings', 'warning'].filter(
    (r): r is DiagramRole => rolesSet.has(r as DiagramRole)
  )

  return {
    source: lines.join('\n'),
    rolesUsed: orderedRoles,
    isFlowchart,
  }
}

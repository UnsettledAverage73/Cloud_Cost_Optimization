import { describe, it, expect } from 'vitest'
import { buildMermaidConfig, enhanceMermaidChart, getMermaidPalette } from '@/lib/mermaid-theme'

describe('mermaid-theme', () => {
  it('disables htmlLabels so sanitizeSvg never strips node text labels', () => {
    const lightCfg = buildMermaidConfig(true)
    const darkCfg = buildMermaidConfig(false)
    expect(lightCfg.htmlLabels).toBe(false)
    expect(lightCfg.flowchart.htmlLabels).toBe(false)
    expect(lightCfg.securityLevel).toBe('strict')
    expect(darkCfg.htmlLabels).toBe(false)
    expect(darkCfg.flowchart.htmlLabels).toBe(false)
  })

  it('uses distinct high-contrast palettes for light and dark modes', () => {
    const light = getMermaidPalette(true)
    const dark = getMermaidPalette(false)
    expect(light.nodeFill).not.toBe(dark.nodeFill)
    expect(light.lineColor).not.toBe('#ffffff')
    expect(dark.lineColor).not.toBe('#000000')
    expect(light.nodeText).toBe('#0f172a')
    expect(dark.nodeText).toBe('#f4f4f5')
  })

  it('classifies Graviton migration flowchart nodes with semantic roles and normalizes <br/>', () => {
    const raw = `graph LR
    Current["x86 Profile: m5.2xlarge<br/>$280/mo"] -->|Architectural Modernization| Graviton["Graviton ARM64: m7g.2xlarge\\n$224/mo"]
    Graviton --> Savings["Annual ROI: $672.00/yr\\n20% Spend Reduction"]`

    const res = enhanceMermaidChart(raw, true)
    expect(res.isFlowchart).toBe(true)
    expect(res.rolesUsed).toEqual(['baseline', 'target', 'savings'])
    expect(res.source).not.toContain('<br/>')
    expect(res.source).toContain('class Current cp_baseline')
    expect(res.source).toContain('class Graviton cp_target')
    expect(res.source).toContain('class Savings cp_savings')
    expect(res.source).toContain('classDef cp_target fill:#eff6ff')
  })

  it('does not inject flowchart classDefs into sequenceDiagram or custom-styled charts', () => {
    const seq = `sequenceDiagram\n    actor CI as Actor: deploy\n    participant AWS as AWS CloudTrail`
    expect(enhanceMermaidChart(seq, true).rolesUsed).toEqual([])
    expect(enhanceMermaidChart(seq, true).source).not.toContain('classDef')

    const custom = `flowchart LR\n    A["One"] --> B["Two"]\n    style A fill:#ff0`
    expect(enhanceMermaidChart(custom, true).source).not.toContain('cp_baseline')
  })
})

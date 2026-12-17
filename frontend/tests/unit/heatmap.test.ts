import { describe, it, expect } from 'vitest'
import {
  buildFallbackInstanceHeatmap,
  getThermalColorClass,
  getThermalLabel,
} from '@/lib/heatmap'

describe('Per-Instance Utilization Heatmaps', () => {
  it('generates a deterministic 7x24 thermal matrix and 24h strip for running instances', () => {
    const hm = buildFallbackInstanceHeatmap(
      {
        instance_id: 'i-abc123',
        name: 'dev-api-01',
        state: 'running',
        region: 'us-east-1',
        department: 'Developers',
        os_distro: 'Ubuntu',
        cpu_utilization: 45,
      },
      7
    )

    expect(hm.instance_id).toBe('i-abc123')
    expect(hm.department).toBe('Developers')
    expect(hm.os_distro).toBe('Ubuntu')
    expect(hm.matrix_7x24).toHaveLength(7)
    hm.matrix_7x24.forEach((row) => {
      expect(row.cells).toHaveLength(24)
    })
    expect(hm.hourly_strip).toHaveLength(24)
    expect(hm.summary.total_hours).toBe(168)
    expect(hm.summary.avg_cpu).toBeGreaterThan(0)
  })

  it('zeros CPU and marks stopped instances accurately', () => {
    const stopped = buildFallbackInstanceHeatmap(
      {
        instance_id: 'i-stop1',
        name: 'idle-box',
        state: 'stopped',
      },
      7
    )
    expect(stopped.summary.avg_cpu).toBe(0)
    expect(stopped.summary.status).toBe('stopped')
    expect(getThermalLabel(5, 'cpu')).toBe('Idle')
    expect(getThermalLabel(90, 'cpu')).toBe('Hot Spot')
    expect(getThermalColorClass(90, 'cpu')).toContain('rose')
  })
})

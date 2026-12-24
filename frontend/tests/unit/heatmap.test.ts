import { describe, it, expect } from 'vitest'
import {
  buildFallbackInstanceHeatmap,
  getThermalColorClass,
  getThermalLabel,
} from '@/lib/heatmap'

describe('Per-Instance Utilization Heatmaps', () => {
  it('returns an honest empty 7x24 matrix with zero fabricated metrics until live data loads', () => {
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
    expect(hm.source).toBe('no_data')
    expect(hm.matrix_7x24).toHaveLength(7)
    hm.matrix_7x24.forEach((row) => {
      expect(row.cells).toHaveLength(24)
      expect(row.cells[0].cpu).toBeNull()
      expect(row.cells[0].mem).toBeNull()
    })
    expect(hm.hourly_strip).toHaveLength(24)
    expect(hm.summary.total_hours).toBe(168)
    expect(hm.summary.observed_hours).toBe(0)
    expect(hm.summary.avg_cpu).toBe(0)
    expect(hm.summary.avg_mem).toBeNull()
    expect(getThermalLabel(null, 'cpu')).toBe('No Data')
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

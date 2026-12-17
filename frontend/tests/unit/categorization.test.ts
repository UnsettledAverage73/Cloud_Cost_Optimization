import { describe, it, expect } from 'vitest'
import {
  buildNodeCategorization,
  filterAndPaginateNodes,
  getNodeDepartment,
  getNodeOsDistro,
} from '@/lib/categorization'
import type { ComputeNode } from '@/types/dashboard'

describe('Multi-Dimensional AWS Tag & OS Instance Categorization', () => {
  it('normalizes department aliases and OS distros from tags and metadata', () => {
    const devNode: ComputeNode = {
      instance_id: 'i-dev-1',
      name: 'dev-api',
      state: 'running',
      platform: 'linux',
      platform_details: 'Ubuntu Pro',
      tags: { Department: 'developers', Team: 'backend' },
      cost: 30,
    }
    const sysNode: ComputeNode = {
      instance_id: 'i-sys-1',
      name: 'dc-01',
      state: 'running',
      platform: 'windows',
      tags: { Role: 'sysadmin' },
      cost: 70,
    }
    const untaggedNode: ComputeNode = {
      instance_id: 'i-raw-1',
      name: 'orphan-1',
      state: 'stopped',
      platform: 'linux',
      tags: {},
      cost: 10,
    }

    expect(getNodeDepartment(devNode)).toBe('Developers')
    expect(getNodeOsDistro(devNode)).toBe('Ubuntu')
    expect(getNodeDepartment(sysNode)).toBe('SysAdmin')
    expect(getNodeOsDistro(sysNode)).toBe('Windows')
    expect(getNodeDepartment(untaggedNode)).toBe('Unassigned')
    expect(getNodeOsDistro(untaggedNode)).toBe('Linux/UNIX')
  })

  it('builds facets, matrix, and paginates 1,500+ production instances cleanly', () => {
    const depts = ['Developers', 'SysAdmin', 'DevOps', 'Cloud']
    const distros = ['Ubuntu', 'Amazon Linux', 'RHEL', 'Windows']
    const nodes: ComputeNode[] = Array.from({ length: 1500 }, (_, i) => ({
      instance_id: `i-${String(i).padStart(5, '0')}`,
      name: `node-${i}`,
      state: i % 4 === 0 ? 'stopped' : 'running',
      region: i % 2 === 0 ? 'us-east-1' : 'us-west-2',
      department: depts[i % 4],
      os_distro: distros[i % 4],
      tag_compliant: true,
      cost: 25,
    }))

    const summary = buildNodeCategorization(nodes)
    expect(summary.totalCount).toBe(1500)
    expect(summary.taggingCoveragePct).toBe(100)
    expect(summary.departments.find((d) => d.name === 'Developers')?.count).toBe(375)
    expect(summary.osDistros.find((o) => o.name === 'RHEL')?.count).toBe(375)
    expect(summary.departmentXOs['DevOps']['RHEL'].count).toBe(375)

    const page2 = filterAndPaginateNodes(nodes, {
      department: 'Developers',
      osDistro: 'Ubuntu',
      page: 2,
      pageSize: 50,
    })
    expect(page2.filtered).toHaveLength(375)
    expect(page2.totalPages).toBe(8)
    expect(page2.page).toBe(2)
    expect(page2.pageItems).toHaveLength(50)
  })
})

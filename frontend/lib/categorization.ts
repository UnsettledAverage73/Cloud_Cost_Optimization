import type { ComputeNode } from '@/types/dashboard'

export interface NodeFacetBucket {
  name: string
  count: number
  running: number
  stopped: number
  monthlyCost: number
}

export interface NodeCategorizationSummary {
  totalCount: number
  taggedCount: number
  untaggedCount: number
  taggingCoveragePct: number
  departments: NodeFacetBucket[]
  osDistros: NodeFacetBucket[]
  departmentXOs: Record<string, Record<string, { count: number; monthlyCost: number }>>
}

const DEPARTMENT_ALIASES: Record<string, string> = {
  dev: 'Developers',
  developer: 'Developers',
  developers: 'Developers',
  eng: 'Developers',
  engineering: 'Developers',
  swe: 'Developers',
  sysadmin: 'SysAdmin',
  'sys-admin': 'SysAdmin',
  sys_admin: 'SysAdmin',
  'system-admin': 'SysAdmin',
  'system administrator': 'SysAdmin',
  admin: 'SysAdmin',
  'it-ops': 'SysAdmin',
  devops: 'DevOps',
  'dev-ops': 'DevOps',
  sre: 'DevOps',
  platform: 'DevOps',
  cloud: 'Cloud',
  cloudops: 'Cloud',
  'cloud-ops': 'Cloud',
  infra: 'Cloud',
  infrastructure: 'Cloud',
  finops: 'Cloud',
  security: 'Security',
  secops: 'Security',
  data: 'Data',
  qa: 'QA',
}

function getLowerTags(node: ComputeNode): Record<string, string> {
  const tags = node.tags || {}
  const map: Record<string, string> = {}
  for (const [k, v] of Object.entries(tags)) {
    if (k && v != null && String(v).trim()) {
      map[k.trim().toLowerCase()] = String(v).trim()
    }
  }
  return map
}

export function getNodeDepartment(node: ComputeNode): string {
  if (node.department && node.department.trim()) {
    return node.department.trim()
  }
  const tags = getLowerTags(node)
  const raw =
    tags.department ||
    tags.dept ||
    tags.role ||
    tags.accessgroup ||
    tags.access_group ||
    tags.group ||
    tags.team ||
    tags.owner
  if (!raw) return 'Unassigned'
  const alias = DEPARTMENT_ALIASES[raw.toLowerCase()]
  return alias || raw
}

export function getNodeOsDistro(node: ComputeNode): string {
  if (node.os_distro && node.os_distro.trim()) {
    return node.os_distro.trim()
  }
  const tags = getLowerTags(node)
  const combined = `${node.platform || ''} ${node.platform_details || ''} ${tags.os || ''} ${tags.operating_system || ''}`.toLowerCase()
  if (combined.includes('windows')) return 'Windows'
  if (combined.includes('ubuntu')) return 'Ubuntu'
  if (combined.includes('amzn') || combined.includes('amazon linux') || combined.includes('al2023') || combined.includes('al2')) return 'Amazon Linux'
  if (combined.includes('rhel') || combined.includes('red hat')) return 'RHEL'
  if (combined.includes('suse') || combined.includes('sles')) return 'SUSE'
  if (combined.includes('debian')) return 'Debian'
  if (combined.includes('macos') || combined.includes('darwin')) return 'macOS'
  return 'Linux/UNIX'
}

export function isNodeTagCompliant(node: ComputeNode): boolean {
  if (typeof node.tag_compliant === 'boolean') return node.tag_compliant
  return getNodeDepartment(node) !== 'Unassigned'
}

function aggregateFacet(nodes: ComputeNode[], getKey: (n: ComputeNode) => string): NodeFacetBucket[] {
  const buckets = new Map<string, NodeFacetBucket>()
  for (const node of nodes) {
    const name = getKey(node) || 'Unknown'
    const current = buckets.get(name) || {
      name,
      count: 0,
      running: 0,
      stopped: 0,
      monthlyCost: 0,
    }
    current.count += 1
    const st = String(node.state || '').toLowerCase()
    if (st === 'running') current.running += 1
    else if (st === 'stopped') current.stopped += 1
    current.monthlyCost += Number(node.cost ?? node.monthly_cost ?? 0)
    buckets.set(name, current)
  }
  return Array.from(buckets.values())
    .map((b) => ({ ...b, monthlyCost: Math.round(b.monthlyCost * 100) / 100 }))
    .sort((a, b) => b.count - a.count || b.monthlyCost - a.monthlyCost || a.name.localeCompare(b.name))
}

export function buildNodeCategorization(nodes: ComputeNode[]): NodeCategorizationSummary {
  const totalCount = nodes.length
  const taggedCount = nodes.filter(isNodeTagCompliant).length
  const taggingCoveragePct = totalCount > 0 ? Math.round((taggedCount / totalCount) * 1000) / 10 : 0

  const departmentXOs: Record<string, Record<string, { count: number; monthlyCost: number }>> = {}
  for (const node of nodes) {
    const dept = getNodeDepartment(node)
    const os = getNodeOsDistro(node)
    if (!departmentXOs[dept]) departmentXOs[dept] = {}
    const cell = departmentXOs[dept][os] || { count: 0, monthlyCost: 0 }
    cell.count += 1
    cell.monthlyCost = Math.round((cell.monthlyCost + Number(node.cost ?? node.monthly_cost ?? 0)) * 100) / 100
    departmentXOs[dept][os] = cell
  }

  return {
    totalCount,
    taggedCount,
    untaggedCount: totalCount - taggedCount,
    taggingCoveragePct,
    departments: aggregateFacet(nodes, getNodeDepartment),
    osDistros: aggregateFacet(nodes, getNodeOsDistro),
    departmentXOs,
  }
}

export function filterAndPaginateNodes(
  nodes: ComputeNode[],
  options: {
    department?: string
    osDistro?: string
    region?: string
    page?: number
    pageSize?: number
  }
): {
  filtered: ComputeNode[]
  pageItems: ComputeNode[]
  page: number
  pageSize: number
  totalPages: number
} {
  const { department = 'all', osDistro = 'all', region = 'all', page = 1, pageSize = 25 } = options
  const filtered = nodes.filter((node) => {
    if (department !== 'all' && getNodeDepartment(node).toLowerCase() !== department.toLowerCase()) {
      return false
    }
    if (osDistro !== 'all' && getNodeOsDistro(node).toLowerCase() !== osDistro.toLowerCase()) {
      return false
    }
    if (region !== 'all' && (node.region || 'us-east-1').toLowerCase() !== region.toLowerCase()) {
      return false
    }
    return true
  })

  const safeSize = Math.max(1, pageSize)
  const totalPages = Math.max(1, Math.ceil(filtered.length / safeSize))
  const safePage = Math.min(Math.max(1, page), totalPages)
  const start = (safePage - 1) * safeSize
  return {
    filtered,
    pageItems: filtered.slice(start, start + safeSize),
    page: safePage,
    pageSize: safeSize,
    totalPages,
  }
}

import type { EntryRow } from '@/data/types'

export const MODULE = 'slow'
export const ENTITY = '慢资源'
export const NAME = '慢资源'
export const OPERATION_TERM = "标记慢资源"
export const FIELDS = ["采样批次", "采样时序", "资源路径", "加载耗时", "阻塞影响", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["资源路径", "加载耗时", "阻塞影响"]
// 采样批次/时序由采样数据层维护，筛选只开放业务字段。
export const FILTER_FIELDS = ["资源路径", "加载耗时", "阻塞影响"]
// 人工登记时不开放的系统字段：采样身份由数据层自动分配，避免与 2400 条预置冲突。
export const SYSTEM_FIELDS = ["采样批次", "采样时序"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"标记慢资源": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  const errors: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (!values[field]?.trim()) errors.push(field)
  }
  const path = values['资源路径']?.trim()
  if (path && !path.startsWith('/') && !path.startsWith('http')) {
    errors.push('资源路径需以/或http开头')
  }
  const costStr = values['加载耗时']?.trim()
  if (costStr && (isNaN(Number(costStr)) || Number(costStr) < 0)) {
    errors.push('加载耗时必须为非负整数(毫秒)')
  }
  const impact = values['阻塞影响']?.trim()
  if (impact && impact.length < 4) {
    errors.push('阻塞影响描述过短，请至少包含4个字符')
  }
  return errors
}

export function actionTarget(action: string): string | undefined {
  return ACTION_RULES[action]
}

export function domainSnapshot(rows: EntryRow[]) {
  return {
    module: MODULE,
    entity: ENTITY,
    artifact: `${ENTITY}状态记录`,
    count: rows.length,
    abnormal: rows.filter((row) => row.abnormal).length,
    byStatus: Object.fromEntries(
      STATUS_ORDER.map((status) => [status, rows.filter((row) => row.status === status).length]),
    ),
  }
}

export interface SlowResourceStats {
  totalRecords: number
  avgLoadTime: number
  medianLoadTime: number
  p95LoadTime: number
  criticalResources: number
  nonCriticalResources: number
  avgBlockingImpact: number
}

export function calculateStats(rows: EntryRow[]): SlowResourceStats {
  const times = rows
    .map((row) => Number(row['加载耗时']))
    .filter((t) => !isNaN(t) && t >= 0)
    .sort((a, b) => a - b)

  const p95Index = Math.ceil(times.length * 0.95) - 1
  const critical = rows.filter((row) => {
    const impact = String(row['阻塞影响'] ?? '')
    return impact.length > 15
  }).length

  return {
    totalRecords: rows.length,
    avgLoadTime: times.length > 0 ? Math.round(times.reduce((s, v) => s + v, 0) / times.length) : 0,
    medianLoadTime: times.length > 0 ? times[Math.floor(times.length / 2)] : 0,
    p95LoadTime: times.length > 0 ? times[Math.max(0, p95Index)] : 0,
    criticalResources: critical,
    nonCriticalResources: rows.length - critical,
    avgBlockingImpact: critical > 0 ? Math.round((critical / rows.length) * 100) : 0,
  }
}

export function getResourceTypeDistribution(rows: EntryRow[]): { type: string; count: number; avgLoadTime: number }[] {
  const resourceTypes = [
    { pattern: '.js', name: 'JavaScript' },
    { pattern: '.css', name: 'CSS' },
    { pattern: '.png', name: 'PNG图片' },
    { pattern: '.jpg', name: 'JPEG图片' },
    { pattern: '.woff', name: '字体文件' },
    { pattern: '.svg', name: 'SVG' },
  ]
  const map = new Map<string, { count: number; totalTime: number }>()
  for (const row of rows) {
    const path = String(row['资源路径'] ?? '').toLowerCase()
    const time = Number(row['加载耗时']) || 0
    const found = resourceTypes.find((rt) => path.includes(rt.pattern))
    const type = found ? found.name : '其他'
    const existing = map.get(type) ?? { count: 0, totalTime: 0 }
    existing.count++
    existing.totalTime += time
    map.set(type, existing)
  }
  return Array.from(map.entries())
    .map(([type, data]) => ({
      type,
      count: data.count,
      avgLoadTime: data.count > 0 ? Math.round(data.totalTime / data.count) : 0,
    }))
    .sort((a, b) => b.count - a.count)
}

export function detectSlowWarnings(rows: EntryRow[], threshold: number = 3000): { path: string; loadTime: number; impact: string }[] {
  return rows
    .filter((row) => {
      const t = Number(row['加载耗时'])
      return !isNaN(t) && t > threshold
    })
    .map((row) => ({
      path: String(row['资源路径'] ?? ''),
      loadTime: Number(row['加载耗时']),
      impact: String(row['阻塞影响'] ?? ''),
    }))
    .sort((a, b) => b.loadTime - a.loadTime)
}

export function classifyResourceSpeed(loadTime: number): 'fast' | 'moderate' | 'slow' {
  if (loadTime < 1000) return 'fast'
  if (loadTime < 3000) return 'moderate'
  return 'slow'
}
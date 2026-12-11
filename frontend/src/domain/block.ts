import type { EntryRow } from '@/data/types'

export const MODULE = 'block'
export const ENTITY = '阻塞清单'
export const NAME = '阻塞清单'
export const OPERATION_TERM = "确认阻塞"
export const FIELDS = ["阻塞资源", "阻塞类型", "阻塞时长", "来源采样批次", "来源采样时序", "来源登记编号", "登记编号", "负责人", "生效版本", "附注"]
export const REQUIRED_FIELDS = ["阻塞资源", "阻塞类型", "阻塞时长"]
// 来源采样字段由慢资源交接自动带入，不作为人工筛选条件。
export const FILTER_FIELDS = ["阻塞资源", "阻塞类型", "阻塞时长"]
// 来源采样锚点只能由慢资源交接带入，人工登记留空（将无法签出，需先完成交接）。
export const SYSTEM_FIELDS = ["来源采样批次", "来源采样时序", "来源登记编号"]
export const STATUS_ORDER = ["草稿", "待确认", "已确认", "已撤回"]
export const ACTION_RULES: Record<string, string> = {"确认阻塞": "已确认", "提交确认": "待确认", "撤回记录": "已撤回"}

export function validate(values: Record<string, string>): string[] {
  const errors: string[] = []
  for (const field of REQUIRED_FIELDS) {
    if (!values[field]?.trim()) errors.push(field)
  }
  const blockType = values['阻塞类型']?.trim()
  const validTypes = ['Render-blocking', 'Parser-blocking', 'Network-blocking', 'Layout-blocking', 'Script-blocking', 'Style-blocking', 'Font-blocking']
  if (blockType && !validTypes.some((t) => blockType.includes(t) || t.includes(blockType))) {
    errors.push('阻塞类型不合法(支持渲染阻塞/解析阻塞/网络阻塞等)')
  }
  const costStr = values['阻塞时长']?.trim()
  if (costStr && (isNaN(Number(costStr)) || Number(costStr) < 0)) {
    errors.push('阻塞时长必须为非负整数(毫秒)')
  }
  const resource = values['阻塞资源']?.trim()
  if (resource && resource.length < 3) {
    errors.push('阻塞资源名称过短')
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

export interface BlockStats {
  totalRecords: number
  totalBlockTime: number
  avgBlockTime: number
  maxBlockTime: number
  renderBlocks: number
  parserBlocks: number
  networkBlocks: number
  otherBlocks: number
}

export function calculateStats(rows: EntryRow[]): BlockStats {
  const times = rows
    .map((row) => Number(row['阻塞时长']))
    .filter((t) => !isNaN(t) && t >= 0)
    .sort((a, b) => a - b)

  const renderBlocks = rows.filter((row) => {
    const t = String(row['阻塞类型'] ?? '')
    return t.includes('Render') || t.includes('渲染')
  }).length
  const parserBlocks = rows.filter((row) => {
    const t = String(row['阻塞类型'] ?? '')
    return t.includes('Parser') || t.includes('解析')
  }).length
  const networkBlocks = rows.filter((row) => {
    const t = String(row['阻塞类型'] ?? '')
    return t.includes('Network') || t.includes('网络')
  }).length

  return {
    totalRecords: rows.length,
    totalBlockTime: times.reduce((s, v) => s + v, 0),
    avgBlockTime: times.length > 0 ? Math.round(times.reduce((s, v) => s + v, 0) / times.length) : 0,
    maxBlockTime: times[times.length - 1] ?? 0,
    renderBlocks,
    parserBlocks,
    networkBlocks,
    otherBlocks: rows.length - renderBlocks - parserBlocks - networkBlocks,
  }
}

export function getBlockTypeDistribution(rows: EntryRow[]): { type: string; count: number; totalTime: number; avgTime: number }[] {
  const map = new Map<string, { count: number; totalTime: number }>()
  for (const row of rows) {
    const type = String(row['阻塞类型'] ?? '未知')
    const time = Number(row['阻塞时长']) || 0
    const existing = map.get(type) ?? { count: 0, totalTime: 0 }
    existing.count++
    existing.totalTime += time
    map.set(type, existing)
  }
  return Array.from(map.entries())
    .map(([type, data]) => ({
      type,
      count: data.count,
      totalTime: data.totalTime,
      avgTime: data.count > 0 ? Math.round(data.totalTime / data.count) : 0,
    }))
    .sort((a, b) => b.totalTime - a.totalTime)
}

export function detectBlockingIssues(rows: EntryRow[], threshold: number = 500): { resource: string; type: string; blockTime: number; severity: string }[] {
  return rows
    .filter((row) => {
      const t = Number(row['阻塞时长'])
      return !isNaN(t) && t > threshold
    })
    .map((row) => {
      const blockTime = Number(row['阻塞时长'])
      let severity = 'low'
      if (blockTime > 3000) severity = 'critical'
      else if (blockTime > 1000) severity = 'high'
      else if (blockTime > 500) severity = 'medium'
      return {
        resource: String(row['阻塞资源'] ?? ''),
        type: String(row['阻塞类型'] ?? ''),
        blockTime,
        severity,
      }
    })
    .sort((a, b) => b.blockTime - a.blockTime)
}

export function classifyBlockSeverity(blockTime: number): 'critical' | 'high' | 'medium' | 'low' {
  if (blockTime > 3000) return 'critical'
  if (blockTime > 1000) return 'high'
  if (blockTime > 500) return 'medium'
  return 'low'
}
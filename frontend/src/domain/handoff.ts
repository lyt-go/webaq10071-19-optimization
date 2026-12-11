import { filterRows } from '@/api/local-service'
import type { HandoffDraft } from '@/data/handoff-store'
import { listRows } from '@/data/local-store'
import type { EntryRow } from '@/data/types'

// 交接选择相对当前筛选结果的可核查状态。
// - resolvable：A 仍在当前可见范围内，可直接核对
// - out_of_scope：A 仍有效但已离开当前筛选范围；历史选择优先，当前可见范围不能顶替
// - withdrawn：原采样已撤回，不能签出阻塞凭据
// - missing：原采样已删除/无法定位，不能签出阻塞凭据
export type HandoffResolution =
  | 'resolvable'
  | 'out_of_scope'
  | 'withdrawn'
  | 'missing'

export interface ResolvedHandoff {
  resolution: HandoffResolution
  source: EntryRow | null
  inCurrentScope: boolean
  // 当前筛选范围里是否存在同路径但时序不同的「同名请求」，用来提示不能接手调查。
  samePathCompetitors: EntryRow[]
  message: string
}

export function resolveHandoff(
  draft: HandoffDraft,
  filters: Record<string, string>,
): ResolvedHandoff {
  const slowRows = listRows('slow')
  // 只按稳定身份（慢资源记录 id，即采样时序）找 A，绝不按路径/位置匹配。
  const source = slowRows.find((row) => Number(row.id) === draft.slowId) ?? null
  const visible = filterRows(slowRows, filters)
  const inCurrentScope = source ? visible.some((row) => Number(row.id) === source.id) : false
  const samePathCompetitors = source
    ? visible.filter((row) => row['资源路径'] === source['资源路径'] && Number(row.id) !== source.id)
    : []

  if (!source) {
    return {
      resolution: 'missing',
      source: null,
      inCurrentScope: false,
      samePathCompetitors,
      message: `原采样（${draft.sampleId} 时序#${draft.sampleSeq}）已删除或无法定位，不能签出阻塞凭据；当前同名请求不能接手这份调查。`,
    }
  }
  if (source.status === '已撤回') {
    return {
      resolution: 'withdrawn',
      source,
      inCurrentScope,
      samePathCompetitors,
      message: `原采样 ${draft.slowCode}（时序#${draft.sampleSeq}）已撤回，不能签出阻塞凭据；同路径的其他请求不能接手这份调查。`,
    }
  }
  if (!inCurrentScope) {
    return {
      resolution: 'out_of_scope',
      source,
      inCurrentScope: false,
      samePathCompetitors,
      message: `历史选择优先：准备登记的仍是 ${draft.slowCode}（${draft.sampleId} 时序#${draft.sampleSeq}）。它仍有效但已离开当前筛选范围，当前可见范围内同路径的请求不能顶替。`,
    }
  }
  return {
    resolution: 'resolvable',
    source,
    inCurrentScope: true,
    samePathCompetitors,
    message: `已锁定 ${draft.slowCode}（${draft.sampleId} 时序#${draft.sampleSeq}），可核对并交接阻塞登记。`,
  }
}

// 阻塞清单页面据此判断某条已登记记录的来源采样是否还能确切核查。
export function resolveBlockSource(row: EntryRow): {
  resolution: HandoffResolution
  source: EntryRow | null
  message: string
} {
  const code = String(row['来源登记编号'] ?? '')
  const source = code ? listRows('slow').find((item) => item['登记编号'] === code) ?? null : null
  if (!code || !source) {
    return {
      resolution: 'missing',
      source: null,
      message: '来源采样缺失或无法定位，不能签出阻塞凭据',
    }
  }
  if (source.status === '已撤回') {
    return {
      resolution: 'withdrawn',
      source,
      message: `来源采样 ${code} 已撤回，不能签出阻塞凭据`,
    }
  }
  return {
    resolution: 'resolvable',
    source,
    message: `来源采样 ${code}（${source['采样批次']} 时序#${source['采样时序']}）可核查`,
  }
}

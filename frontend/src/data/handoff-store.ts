import type { EntryRow } from './types'

// 慢资源 → 阻塞清单的交接草稿。
// 选择只锚定「采样批次 + 采样时序 + 慢资源记录 id」这一稳定身份，
// 不记录行的当前位置，所以同 URL 的另一笔请求（B）永远顶替不了已选的 A。
export interface HandoffDraft {
  draftId: string
  slowId: number
  sampleId: string
  sampleSeq: number
  path: string
  loadTime: string
  slowCode: string
  impact: string
  filters: Record<string, string>
  createdAt: number
  updatedAt: number
  // 阻塞登记表单里可继续编辑的草稿字段。
  blockDraft: {
    blockType: string
    blockTime: string
    note: string
  }
}

const STORAGE_KEY = 'load-timeline:slow-block-handoff:v1'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function readAll(): HandoffDraft[] {
  if (typeof window === 'undefined' || !window.localStorage) return []
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as HandoffDraft[]) : []
  } catch {
    return []
  }
}

function writeAll(drafts: HandoffDraft[]): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(drafts))
}

// 把一条慢资源记录快照成可交接的草稿；同一 slowId 重复交接只更新同一份草稿。
export function saveHandoffDraft(row: EntryRow, filters: Record<string, string>): HandoffDraft {
  const drafts = readAll()
  const now = Date.now()
  const existing = drafts.find((draft) => draft.slowId === Number(row.id))
  const draft: HandoffDraft = existing
    ? {
        ...clone(existing),
        sampleId: String(row['采样批次'] ?? ''),
        sampleSeq: Number(row['采样时序'] ?? row.id),
        path: String(row['资源路径'] ?? ''),
        loadTime: String(row['加载耗时'] ?? ''),
        slowCode: String(row['登记编号'] ?? ''),
        impact: String(row['阻塞影响'] ?? ''),
        filters: clone(filters),
        updatedAt: now,
      }
    : {
        draftId: `HAND-${now}-${row.id}`,
        slowId: Number(row.id),
        sampleId: String(row['采样批次'] ?? ''),
        sampleSeq: Number(row['采样时序'] ?? row.id),
        path: String(row['资源路径'] ?? ''),
        loadTime: String(row['加载耗时'] ?? ''),
        slowCode: String(row['登记编号'] ?? ''),
        impact: String(row['阻塞影响'] ?? ''),
        filters: clone(filters),
        createdAt: now,
        updatedAt: now,
        blockDraft: { blockType: '', blockTime: '', note: '' },
      }
  const next = existing ? drafts.map((item) => (item.slowId === draft.slowId ? draft : item)) : [...drafts, draft]
  writeAll(next)
  return draft
}

export function updateBlockDraft(slowId: number, patch: Partial<HandoffDraft['blockDraft']>): HandoffDraft | null {
  const drafts = readAll()
  const index = drafts.findIndex((draft) => draft.slowId === slowId)
  if (index < 0) return null
  drafts[index] = {
    ...drafts[index],
    blockDraft: { ...drafts[index].blockDraft, ...patch },
    updatedAt: Date.now(),
  }
  writeAll(drafts)
  return drafts[index]
}

export function listHandoffDrafts(): HandoffDraft[] {
  return readAll().sort((a, b) => b.updatedAt - a.updatedAt)
}

export function getHandoffDraft(slowId: number): HandoffDraft | undefined {
  return readAll().find((draft) => draft.slowId === slowId)
}

export function latestHandoffDraft(): HandoffDraft | undefined {
  return listHandoffDrafts()[0]
}

export function removeHandoffDraft(slowId: number): void {
  writeAll(readAll().filter((draft) => draft.slowId !== slowId))
}

export function clearHandoffDrafts(): void {
  writeAll([])
}

import { SEED_ROWS } from './seed'
import type { EntryRow } from './types'

// 本地持久化：数据放在 localStorage 里，刷新、关掉再打开都还在。
// v2：慢资源冷开预置升级为同一次浏览器采样的 2400 条记录，旧 key 不合并，直接按新种子播种。
const STORAGE_KEY = 'load-timeline:entries:v2'
const LEGACY_STORAGE_KEY = 'load-timeline:entries'

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T
}

function cleanupLegacyKey(): void {
  if (typeof window === 'undefined' || !window.localStorage) return
  // 老版本数据不再使用；清理动作很小，放空闲帧执行，不占用冷开关键路径。
  const cleanup = () => window.localStorage.removeItem(LEGACY_STORAGE_KEY)
  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(cleanup, { timeout: 3000 })
  } else {
    setTimeout(cleanup, 0)
  }
}

function readStorage(): Record<string, EntryRow[]> {
  const fallback = clone(SEED_ROWS)
  if (typeof window === 'undefined' || !window.localStorage) {
    return fallback
  }
  const raw = window.localStorage.getItem(STORAGE_KEY)
  if (!raw) {
    // 种子是确定性数据：冷开只在内存里构建 2400 条，不做同步序列化落盘，
    // 避免大 JSON 写入形成长主线程任务；首次业务写入（saveRows）时自然持久化。
    cleanupLegacyKey()
    return fallback
  }
  try {
    const parsed = JSON.parse(raw) as Record<string, EntryRow[]>
    return { ...fallback, ...parsed }
  } catch {
    cleanupLegacyKey()
    return fallback
  }
}

let cache: Record<string, EntryRow[]> | null = null

export function allRows(): Record<string, EntryRow[]> {
  if (cache === null) {
    performance.mark?.('lt:seed-load:start')
    cache = readStorage()
    performance.measure?.('lt:seed-load', 'lt:seed-load:start')
  }
  return cache
}

export function listRows(key: string): EntryRow[] {
  return allRows()[key] ?? []
}

export function saveRows(key: string, rows: EntryRow[]): void {
  const next = { ...allRows(), [key]: rows }
  cache = next
  if (typeof window !== 'undefined' && window.localStorage) {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next))
  }
}

export function resetRows(key: string): EntryRow[] {
  const rows = clone(SEED_ROWS[key] ?? [])
  saveRows(key, rows)
  return rows
}

export function storageKey(): string {
  return STORAGE_KEY
}

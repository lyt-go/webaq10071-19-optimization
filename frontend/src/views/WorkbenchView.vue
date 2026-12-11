<template>
  <section class="page" :data-module="meta.key">
    <header class="page-head">
      <div>
        <h2>{{ meta.name }}</h2>
        <p class="page-desc">{{ meta.desc }}</p>
      </div>
      <div class="page-actions">
        <button class="btn primary" data-testid="open-create" type="button" @click="openCreate()">
          登记{{ meta.entity }}
        </button>
        <button
          v-if="isSlow"
          class="btn primary"
          data-testid="open-handoff"
          type="button"
          :disabled="!selectedRow"
          @click="handoffToBlock"
        >
          带采样时序交接阻塞登记
        </button>
        <button class="btn" data-testid="export" type="button" @click="exportRows">
          导出{{ meta.name }}清单
        </button>
        <button class="btn" type="button" @click="batchConfirm">
          批量提交确认
        </button>
        <button class="btn" type="button" @click="resetCurrentModule">
          重置本模块
        </button>
      </div>
    </header>

    <div class="stat-row">
      <article v-for="item in stats" :key="item.label" class="stat-card">
        <span class="stat-label">{{ item.label }}</span>
        <strong class="stat-value">{{ item.value }}</strong>
      </article>
      <article v-if="domainStats" class="stat-card">
        <span class="stat-label">性能等级</span>
        <strong class="stat-value" :class="perfClass">{{ perfLabel }}</strong>
      </article>
    </div>

    <p class="status-legend">
      <span v-for="item in statusSummary" :key="item.status" class="legend-item">
        {{ item.status }}：{{ item.count }}
      </span>
    </p>

    <div v-if="domainStatsText" class="tr-summary" style="padding: 12px 16px; border-radius: 8px; margin-bottom: 12px;">
      <p style="margin: 0; font-size: 13px;">{{ domainStatsText }}</p>
    </div>

    <!-- 慢资源：交接选择与当前筛选范围的冲突说明，历史选择优先 -->
    <SlowHandoffPanel
      v-if="isSlow"
      :selected="selectedRow"
      :resolution="selectionResolution"
      @reselect="onReselect"
      @clear="clearSelection"
      @handoff="handoffToBlock"
    />

    <!-- 阻塞清单：中断后恢复草稿，并说明来源采样是否还能确切核查 -->
    <BlockHandoffPanel
      v-if="isBlock"
      :drafts="handoffDrafts"
      @resume="resumeDraft"
      @discard="discardDraft"
    />

    <form class="filter-bar" @submit.prevent="reload">
      <label v-for="field in filterFields" :key="field" class="filter-item">
        <span>{{ field }}</span>
        <input v-model="filters[field]" :data-testid="`filter-${field}`" :placeholder="`按${field}检索`" />
      </label>
      <button class="btn" data-testid="query" type="submit">查询</button>
      <button class="btn ghost" data-testid="reset" type="button" @click="resetFilters">重置条件</button>
    </form>

    <VirtualTable
      ref="tableRef"
      :rows="rows"
      :columns="meta.fields"
      :selection-enabled="isSlow"
      :selected-id="selectedId"
      :testid="`table-${meta.key}`"
      :empty-text="`暂无${meta.name}数据，可先登记${meta.entity}`"
      @select="onSelectRow"
    >
      <template #cell="{ row, column }">
        <template v-if="isBlock && column === '来源登记编号'">
          <span :data-testid="`source-state-${row.id}`" :title="blockSourceState(row).message">
            {{ row[column] || '—' }}
            <span class="source-dot" :class="blockSourceState(row).kind">{{ blockSourceState(row).label }}</span>
          </span>
        </template>
        <template v-else>{{ row[column] ?? '—' }}</template>
      </template>
      <template #actions="{ row }">
        <button
          v-for="action in meta.actions"
          :key="action"
          class="link"
          type="button"
          :data-testid="`action-${row.id}-${action}`"
          @click="runAction(action, row)"
        >
          {{ action }}
        </button>
      </template>
    </VirtualTable>

    <div v-if="showCreate" class="modal-backdrop" data-testid="create-modal">
      <form class="modal" @submit.prevent="submitCreate">
        <h3>登记{{ meta.entity }}</h3>
        <p v-if="isBlock && blockPrefillNotice" class="handoff-notice" data-testid="block-prefill-notice">
          {{ blockPrefillNotice }}
        </p>
        <label v-for="field in meta.fields" :key="field" class="create-field">
          <span>{{ field }}</span>
          <input
            v-model="createValues[field]"
            :data-testid="`create-${field}`"
            :required="requiredFields.has(field)"
            :readonly="systemFields.has(field)"
            :placeholder="systemFields.has(field) ? '系统字段，登记时自动分配' : ''"
          />
        </label>
        <div class="page-actions">
          <button class="btn" type="button" @click="cancelCreate">取消</button>
          <button class="btn primary" data-testid="submit-create" type="submit" :disabled="creating">
            {{ creating ? '提交中…' : '确认登记' }}
          </button>
        </div>
      </form>
    </div>

    <footer class="page-foot">
      <span data-testid="result-total">共 {{ total }} 条{{ meta.name }}记录</span>
      <span v-if="errorMessage" class="error-text" data-testid="error-message">{{ errorMessage }}</span>
    </footer>
  </section>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRouter } from 'vue-router'

import VirtualTable from '@/components/VirtualTable.vue'
import SlowHandoffPanel from '@/components/SlowHandoffPanel.vue'
import BlockHandoffPanel from '@/components/BlockHandoffPanel.vue'
import {
  createEntry,
  downloadEntries,
  listEntries,
  moduleMeta,
  runAction as applyAction,
  batchRunAction,
  resetModule,
} from '@/api/local-service'
import type { EntryRow } from '@/data/types'
import { domainFor } from '@/domain'
import { resolveBlockSource, resolveHandoff, type ResolvedHandoff } from '@/domain/handoff'
import {
  getHandoffDraft,
  latestHandoffDraft,
  listHandoffDrafts,
  removeHandoffDraft,
  saveHandoffDraft,
  updateBlockDraft,
  type HandoffDraft,
} from '@/data/handoff-store'

const props = defineProps<{ moduleKey: string }>()
const router = useRouter()
const meta = moduleMeta(props.moduleKey)
const isSlow = meta.key === 'slow'
const isBlock = meta.key === 'block'

// 字段策略集中来自领域模块：筛选字段、系统只读字段、必填字段。
const domainConfig = domainFor(meta.key) as {
  FILTER_FIELDS?: string[]
  SYSTEM_FIELDS?: string[]
  REQUIRED_FIELDS?: string[]
}
const filterFields = domainConfig.FILTER_FIELDS ?? meta.fields.slice(0, 3)
const systemFields = new Set([
  ...(domainConfig.SYSTEM_FIELDS ?? []),
  ...(isBlock ? ['来源采样批次', '来源采样时序', '来源登记编号'] : []),
])
const requiredFields = new Set(domainConfig.REQUIRED_FIELDS ?? meta.fields.slice(0, 3))

const rows = ref<EntryRow[]>([])
const total = ref(0)
const errorMessage = ref('')
const filters = ref<Record<string, string>>({})
const showCreate = ref(false)
const creating = ref(false)
const createValues = ref<Record<string, string>>({})
const tableRef = ref<InstanceType<typeof VirtualTable> | null>(null)

const fullRows = ref<EntryRow[]>([])
const asyncStats = ref<Record<string, unknown> | null>(null)
let statsJob = 0

function scheduleStats() {
  const job = ++statsJob
  const compute = () => {
    if (job !== statsJob) return
    performance.mark?.('lt:stats:start')
    try {
      const domain = domainFor(meta.key)
      asyncStats.value =
        typeof domain.calculateStats === 'function'
          ? (domain.calculateStats(fullRows.value) as unknown as Record<string, unknown>)
          : null
    } catch {
      asyncStats.value = null
    }
    performance.measure?.('lt:stats', 'lt:stats:start')
  }
  if ('requestIdleCallback' in window) {
    window.requestIdleCallback(compute, { timeout: 1000 })
  } else {
    setTimeout(compute, 0)
  }
}

// ========== 慢资源选择：只锚定稳定 id（即采样时序），与行的当前位置无关 ==========
const selectedId = ref<number | null>(null)
const selectedRow = computed(() =>
  selectedId.value === null ? null : fullRows.value.find((row) => Number(row.id) === selectedId.value) ?? null,
)
// 选择状态依赖响应式的 selectedRow/fullRows：撤回等动作刷新数据后，
// 交接面板的可核查结论会同步重算，不会停留在旧状态。
const selectionResolution = computed<ResolvedHandoff | null>(() => {
  if (!isSlow || selectedId.value === null) return null
  // 先建立对响应式数据的依赖，确保动作（如撤回）触发 reload 后结论重算。
  void selectedRow.value
  void fullRows.value
  const draft = getHandoffDraft(selectedId.value)
  if (!draft) return null
  return resolveHandoff(draft, filters.value)
})

// 阻塞清单页的可恢复交接草稿。
const handoffDrafts = ref<HandoffDraft[]>([])
const blockPrefillNotice = ref('')
// 当前正在登记的交接草稿对应的慢资源稳定 id（不依赖表单里的时序字段反推）。
const activeDraftSlowId = ref(0)

const stats = computed(() => [
  { label: meta.metrics[0], value: fullRows.value.length },
  { label: meta.metrics[1], value: fullRows.value.filter((row) => row.status === meta.statuses[1]).length },
  {
    label: meta.metrics[2],
    value: fullRows.value.filter((row) => row.status === (meta.statuses.includes('已确认') ? '已确认' : meta.statuses[meta.statuses.length - 1])).length,
  },
])

const domainStats = computed<Record<string, unknown> | null>(() => asyncStats.value)

const domainStatsText = computed(() => {
  const ds = domainStats.value
  if (!ds) return ''
  const lines: string[] = []
  for (const [key, value] of Object.entries(ds)) {
    if (typeof value === 'number') {
      const label = key.replace(/([A-Z])/g, ' $1').trim()
        .replace(/^./, (s: string) => s.toUpperCase())
      lines.push(`${label}: ${Math.round(value)}`)
    } else if (typeof value === 'string' && value) {
      lines.push(`${key}: ${value}`)
    }
  }
  return lines.slice(0, 5).join(' ｜ ')
})

const perfLabel = computed(() => {
  const ds = domainStats.value as unknown as Record<string, unknown> | null
  if (!ds) return '—'
  try {
    const domain = domainFor(meta.key) as Record<string, unknown>
    if (typeof domain.classifyPerformance === 'function' && ds.avgLoadTime !== undefined) {
      const level = (domain.classifyPerformance as (v: number) => string)(ds.avgLoadTime as number)
      const labels: Record<string, string> = { excellent: '优秀', good: '良好', needs_improvement: '需改进', poor: '差' }
      return labels[level] ?? level
    }
    if (typeof domain.classifyLcpPerformance === 'function' && ds.avgLcpTime !== undefined) {
      return (domain.classifyLcpPerformance as (v: number) => string)(ds.avgLcpTime as number)
    }
    if (typeof domain.classifyFcpPerformance === 'function' && ds.avgFcpTime !== undefined) {
      return (domain.classifyFcpPerformance as (v: number) => string)(ds.avgFcpTime as number)
    }
  } catch { /* noop */ }
  return '—'
})

const perfClass = computed(() => {
  const label = perfLabel.value
  if (label === '优秀' || label === 'good') return 'pass-tag'
  if (label === '良好' || label === 'normal' || label === 'needs_improvement') return 'warn-tag'
  if (label === '差' || label === 'poor') return 'fail-tag'
  return ''
})

const statusSummary = computed(() =>
  meta.statuses.map((status) => ({
    status,
    count: fullRows.value.filter((row) => String(row.status) === status).length,
  })),
)

function resetFilters() {
  filters.value = {}
  void reload()
}

async function exportRows() {
  errorMessage.value = ''
  try {
    await downloadEntries(meta.key, filters.value)
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '导出失败'
  }
}

function onSelectRow(row: EntryRow) {
  // 单选：选择的是稳定记录身份，筛选变化后同位置出现的 B 不会替换 A。
  selectedId.value = Number(row.id)
  saveHandoffDraft(row, filters.value)
}

function onReselect() {
  if (selectedId.value !== null) tableRef.value?.scrollToId(selectedId.value)
}

function clearSelection() {
  selectedId.value = null
}

function handoffToBlock() {
  if (!selectedRow.value) return
  const draft = saveHandoffDraft(selectedRow.value, filters.value)
  updateBlockDraft(draft.slowId, {})
  void router.push({ path: '/block', query: { from: 'slow', slowId: String(draft.slowId) } })
}

function refreshDraftList() {
  handoffDrafts.value = listHandoffDrafts()
}

// 阻塞清单每行的来源采样核查状态，保证清单与慢资源列表对的是同一次浏览器采样。
function blockSourceState(row: EntryRow): { kind: 'pass' | 'fail'; label: string; message: string } {
  const resolved = resolveBlockSource(row)
  if (resolved.resolution === 'resolvable') {
    return { kind: 'pass', label: '可核查', message: resolved.message }
  }
  return { kind: 'fail', label: resolved.resolution === 'withdrawn' ? '已撤回' : '无法定位', message: resolved.message }
}

function resumeDraft(draft: HandoffDraft) {
  activeDraftSlowId.value = draft.slowId
  blockPrefillNotice.value = `交接自 ${draft.slowCode}（${draft.sampleId} 时序#${draft.sampleSeq}）：来源采样字段只读，请补全阻塞类型与时长。`
  openCreate(draft)
}

function discardDraft(draft: HandoffDraft) {
  removeHandoffDraft(draft.slowId)
  refreshDraftList()
}

function openCreate(draft?: HandoffDraft) {
  createValues.value = Object.fromEntries(meta.fields.map((field) => [field, '']))
  errorMessage.value = ''
  activeDraftSlowId.value = draft?.slowId ?? 0
  if (isBlock && draft) {
    createValues.value['阻塞资源'] = draft.path
    createValues.value['来源采样批次'] = draft.sampleId
    createValues.value['来源采样时序'] = String(draft.sampleSeq)
    createValues.value['来源登记编号'] = draft.slowCode
    createValues.value['阻塞类型'] = draft.blockDraft.blockType
    createValues.value['阻塞时长'] = draft.blockDraft.blockTime
    createValues.value['附注'] = draft.blockDraft.note
  }
  showCreate.value = true
}

function cancelCreate() {
  showCreate.value = false
  blockPrefillNotice.value = ''
}

async function submitCreate() {
  creating.value = true
  errorMessage.value = ''
  try {
    const result = await createEntry(meta.key, createValues.value)
    if (!result.ok) throw new Error(result.message)
    if (isBlock && activeDraftSlowId.value) {
      // 登记成功后把表单内容回写草稿，调查中断后可继续；来源被撤回/删除时确认环节会拦截。
      updateBlockDraft(activeDraftSlowId.value, {
        blockType: createValues.value['阻塞类型'] ?? '',
        blockTime: createValues.value['阻塞时长'] ?? '',
        note: createValues.value['附注'] ?? '',
      })
    }
    showCreate.value = false
    blockPrefillNotice.value = ''
    activeDraftSlowId.value = 0
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '登记失败'
  } finally {
    creating.value = false
  }
}

async function runAction(action: string, row: EntryRow) {
  errorMessage.value = ''
  try {
    const result = await applyAction(meta.key, Number(row.id), action)
    if (!result.ok) throw new Error(result.message)
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '操作失败'
  }
}

async function batchConfirm() {
  errorMessage.value = ''
  try {
    const result = await batchRunAction(meta.key, '提交确认')
    errorMessage.value = result.message
    await reload()
  } catch (error) {
    errorMessage.value = error instanceof Error ? error.message : '批量确认失败'
  }
}

async function resetCurrentModule() {
  if (confirm(`确定要重置${meta.name}模块为初始示例数据吗？`)) {
    resetModule(meta.key)
    await reload()
  }
}

// 查询合并：同一时刻只认最后一次查询；本地数据为同步计算，
// 连续 40ms 间隔的三次提交最终只渲染最新条件的结果。
let requestNumber = 0
function reload() {
  const current = ++requestNumber
  errorMessage.value = ''
  // 固定名称的 mark/measure：浏览器性能记录里可直接按名称取每次查询的耗时，
  // measure 会自动配对最近一次同名 start mark。
  performance.mark?.('lt:query:start')
  performance.mark?.('lt:phase-filter:start')
  const startMark = `lt:query:${current}:start`
  performance.mark?.(startMark)
  const payload = listEntries(meta.key, filters.value)
  performance.measure?.('lt:phase-filter', 'lt:phase-filter:start')
  if (current !== requestNumber) return
  performance.mark?.('lt:phase-assign:start')
  rows.value = payload.items
  total.value = payload.total
  fullRows.value = listEntries(meta.key).items
  scheduleStats()
  performance.measure?.('lt:phase-assign', 'lt:phase-assign:start')
  // 到这里是查询处理这「单个主线程任务」的全部同步工作（筛选+赋值+调度），
  // 不含跨帧的空闲等待；直接度量它的真实任务时长。
  performance.measure?.('lt:query:sync', startMark)
  // ready mark 表示下一帧渲染完成、结果可选/可交接；其时间跨度含帧调度间隙，
  // 只用于功能就绪口径（≤300ms），不作为单任务时长。
  requestAnimationFrame(() => {
    if (current !== requestNumber) return
    try {
      performance.measure?.(`lt:query:${current}`, startMark)
      performance.measure?.('lt:query:duration', 'lt:query:start')
      performance.mark?.(`lt:query:${current}:ready`)
      performance.mark?.('lt:query:ready')
    } catch { /* measure 起点缺失时忽略 */ }
  })
}

onMounted(() => {
  performance.mark?.('lt:cold:start')
  reload()
  requestAnimationFrame(() => performance.mark?.('lt:cold:ready'))
  if (isBlock) {
    refreshDraftList()
    const slowId = Number((router.currentRoute.value.query.slowId as string) ?? 0)
    if (slowId) {
      const draft = getHandoffDraft(slowId) ?? latestHandoffDraft()
      if (draft) resumeDraft(draft)
      router.replace({ path: '/block' })
    }
  }
  if (isSlow) {
    // 跨页面返回时恢复选择状态：仍以稳定 id 锚定 A，不靠行位置。
    const locateId = Number((router.currentRoute.value.query.locate as string) ?? 0)
    const restoreId = locateId || latestHandoffDraft()?.slowId || 0
    if (restoreId) {
      const target = listEntries(meta.key).items.find((row) => Number(row.id) === restoreId)
      if (target) {
        selectedId.value = restoreId
        if (!getHandoffDraft(restoreId)) saveHandoffDraft(target, filters.value)
        requestAnimationFrame(() => tableRef.value?.scrollToId(restoreId))
      }
    }
    if (locateId) router.replace({ path: '/slow' })
  }
})
</script>

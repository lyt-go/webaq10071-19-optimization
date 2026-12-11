<template>
  <div ref="viewportRef" class="virtual-scroll" :data-testid="testid" :style="{ height: viewportHeight + 'px' }" @scroll="onScroll">
    <table class="data-table virtual-table" :style="{ height: totalHeight + 'px' }">
      <thead>
        <tr>
          <th v-if="selectionEnabled" class="col-select">选择</th>
          <th v-for="column in columns" :key="column">{{ column }}</th>
          <th>当前状态</th>
          <th v-if="actionColumn">可执行动作</th>
        </tr>
      </thead>
      <tbody :style="{ transform: `translateY(${offsetY}px)` }">
        <tr
          v-for="row in visibleRows"
          :key="String(row[rowKey])"
          :data-testid="`row-${row[rowKey]}`"
          :data-status="String(row.status)"
          :data-seq="row['采样时序'] !== undefined ? String(row['采样时序']) : undefined"
          :class="{ 'row-selected': selectionEnabled && selectedId === row[rowKey] }"
          :style="{ height: rowHeight + 'px' }"
        >
          <td v-if="selectionEnabled" class="col-select">
            <input
              type="radio"
              name="slow-resource-pick"
              :value="String(row[rowKey])"
              :checked="selectedId === row[rowKey]"
              :data-testid="`select-${row[rowKey]}`"
              :aria-label="`选择采样时序 ${String(row['采样时序'] ?? row[rowKey])}`"
              @change="emit('select', row)"
            />
          </td>
          <td v-for="column in columns" :key="column">
            <slot name="cell" :row="row" :column="column">{{ row[column] ?? '—' }}</slot>
          </td>
          <td>{{ row.status }}</td>
          <td v-if="actionColumn" class="row-actions">
            <slot name="actions" :row="row" />
          </td>
        </tr>
        <tr v-if="!rows.length">
          <td :colspan="columns.length + (selectionEnabled ? 3 : 2)" class="empty-state">{{ emptyText }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'

import type { EntryRow } from '@/data/types'

// 只挂载视口附近的行，2400 条记录也保持 DOM 节点数恒定，
// 冷开列表构建因此被压成一个很短的主线程任务。
const props = withDefaults(
  defineProps<{
    rows: EntryRow[]
    columns: string[]
    rowKey?: string
    rowHeight?: number
    viewportHeight?: number
    overscan?: number
    selectionEnabled?: boolean
    selectedId?: number | null
    actionColumn?: boolean
    emptyText?: string
    testid?: string
  }>(),
  {
    rowKey: 'id',
    rowHeight: 48,
    viewportHeight: 520,
    overscan: 8,
    selectionEnabled: false,
    selectedId: null,
    actionColumn: true,
    emptyText: '暂无数据',
    testid: 'virtual-table',
  },
)

const emit = defineEmits<{ (event: 'select', row: EntryRow): void }>()

const viewportRef = ref<HTMLElement | null>(null)
const scrollTop = ref(0)
let frame = 0

function onScroll(event: Event) {
  const top = (event.target as HTMLElement).scrollTop
  // 同一帧内的多次滚动（含 40ms 间隔的连续查询触发的重排）合并成一次重算。
  if (frame) return
  frame = requestAnimationFrame(() => {
    frame = 0
    scrollTop.value = top
  })
}

onMounted(() => {
  if (viewportRef.value) scrollTop.value = viewportRef.value.scrollTop
})

onBeforeUnmount(() => {
  if (frame) cancelAnimationFrame(frame)
})

const totalHeight = computed(() => Math.max(props.rows.length * props.rowHeight, props.viewportHeight))

const startIndex = computed(() => {
  const raw = Math.floor(scrollTop.value / props.rowHeight) - props.overscan
  return Math.max(0, raw)
})

const endIndex = computed(() => {
  const visibleCount = Math.ceil(props.viewportHeight / props.rowHeight)
  return Math.min(props.rows.length, startIndex.value + visibleCount + props.overscan * 2)
})

const visibleRows = computed(() => props.rows.slice(startIndex.value, endIndex.value))
const offsetY = computed(() => startIndex.value * props.rowHeight)

// 数据/筛选变化后让选中行保持可见（交接 A 离开再回到筛选范围时自动滚回 A 的时序位置）。
function scrollToId(id: number): void {
  const index = props.rows.findIndex((row) => Number(row[props.rowKey]) === id)
  if (index < 0 || !viewportRef.value) return
  viewportRef.value.scrollTop = index * props.rowHeight
  scrollTop.value = viewportRef.value.scrollTop
}

defineExpose({ scrollToId })
</script>

<style scoped>
.virtual-scroll {
  overflow-y: auto;
  overflow-x: hidden;
  border: 1px solid var(--border);
  border-radius: 10px;
  background: #fff;
  position: relative;
}
.virtual-table {
  table-layout: fixed;
  border-collapse: separate;
  border-spacing: 0;
}
.virtual-table thead th {
  position: sticky;
  top: 0;
  z-index: 2;
}
.virtual-table tbody {
  display: block;
}
.virtual-table thead,
.virtual-table tbody tr {
  display: table;
  width: 100%;
  table-layout: fixed;
}
.virtual-table tbody tr {
  contain: layout;
}
.col-select {
  width: 52px;
  text-align: center;
}
.row-selected {
  background: #eaf2ec;
}
.row-selected td {
  font-weight: 600;
}
</style>

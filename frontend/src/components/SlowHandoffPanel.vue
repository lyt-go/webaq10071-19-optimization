<template>
  <section v-if="selected" class="handoff-panel" data-testid="slow-handoff-panel" :data-resolution="resolution?.resolution ?? 'unknown'">
    <header class="handoff-head">
      <strong>待交接选择（按采样时序锁定，不随行位置变化）</strong>
      <span class="handoff-tag" :class="resolutionClass">{{ resolutionLabel }}</span>
    </header>
    <dl class="handoff-meta">
      <dt>采样批次</dt><dd data-testid="handoff-sample-id">{{ selected['采样批次'] }}</dd>
      <dt>请求时序</dt><dd data-testid="handoff-seq">#{{ selected['采样时序'] }}</dd>
      <dt>资源路径</dt><dd>{{ selected['资源路径'] }}</dd>
      <dt>登记编号</dt><dd data-testid="handoff-code">{{ selected['登记编号'] }}</dd>
      <dt>当前状态</dt><dd>{{ selected.status }}</dd>
    </dl>
    <p v-if="resolution" class="handoff-message" :class="resolutionClass" data-testid="handoff-message">
      {{ resolution.message }}
    </p>
    <ul v-if="resolution?.samePathCompetitors.length" class="handoff-competitors" data-testid="handoff-competitors">
      <li v-for="other in resolution.samePathCompetitors.slice(0, 5)" :key="String(other.id)">
        同名请求 #{{ other['采样时序'] }}（{{ other['登记编号'] }}）— 不能接手本调查
      </li>
    </ul>
    <div class="handoff-actions">
      <button class="btn" type="button" data-testid="handoff-reselect" @click="emit('reselect')">滚回 A 的时序位置</button>
      <button class="btn primary" type="button" data-testid="handoff-continue" :disabled="!canHandoff" @click="emit('handoff')">
        带原始时序交接阻塞登记
      </button>
      <button class="btn ghost" type="button" data-testid="handoff-clear" @click="emit('clear')">放弃选择</button>
    </div>
    <p v-if="!canHandoff" class="handoff-message fail" data-testid="handoff-blocked">
      原采样已撤回、删除或无法定位，阻塞入口不会签出凭据；需先在慢资源列表找回原采样 A。
    </p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue'

import type { EntryRow } from '@/data/types'
import type { ResolvedHandoff } from '@/domain/handoff'

const props = defineProps<{
  selected: EntryRow | null
  resolution: ResolvedHandoff | null
}>()

const emit = defineEmits<{
  (event: 'reselect'): void
  (event: 'clear'): void
  (event: 'handoff'): void
}>()

const resolutionClass = computed(() => {
  switch (props.resolution?.resolution) {
    case 'resolvable': return 'pass'
    case 'out_of_scope': return 'warn'
    case 'withdrawn':
    case 'missing': return 'fail'
    default: return ''
  }
})

const resolutionLabel = computed(() => {
  switch (props.resolution?.resolution) {
    case 'resolvable': return '在当前筛选范围内'
    case 'out_of_scope': return '历史选择优先 · 已离开当前范围'
    case 'withdrawn': return '原采样已撤回'
    case 'missing': return '原采样无法定位'
    default: return '待核查'
  }
})

// 只有来源仍可确切核查（有效且未撤回）才允许交接开单。
const canHandoff = computed(() =>
  props.resolution !== null && ['resolvable', 'out_of_scope'].includes(props.resolution.resolution),
)
</script>

<style scoped>
.handoff-panel {
  background: #fff;
  border: 1px solid var(--border);
  border-left: 4px solid var(--brand);
  border-radius: 10px;
  padding: 14px 16px;
  margin-bottom: 14px;
}
.handoff-head {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 10px;
  margin-bottom: 8px;
}
.handoff-tag {
  border-radius: 999px;
  padding: 2px 10px;
  font-size: 12px;
}
.handoff-tag.pass { background: #c6f6d5; color: #1b5e21; }
.handoff-tag.warn { background: #feebc8; color: #9a4b00; }
.handoff-tag.fail { background: #fed7d7; color: #9b2c2c; }
.handoff-meta {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
  gap: 6px 14px;
  margin: 0 0 8px;
  font-size: 13px;
}
.handoff-meta dt { color: var(--muted); font-size: 12px; }
.handoff-meta dd { margin: 0; font-family: "IBM Plex Mono", monospace; }
.handoff-message { font-size: 13px; margin: 6px 0; }
.handoff-message.pass { color: #1b5e21; }
.handoff-message.warn { color: #9a4b00; }
.handoff-message.fail { color: #9b2c2c; }
.handoff-competitors {
  margin: 6px 0;
  padding-left: 18px;
  font-size: 12px;
  color: var(--muted);
}
.handoff-actions {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 8px;
}
</style>

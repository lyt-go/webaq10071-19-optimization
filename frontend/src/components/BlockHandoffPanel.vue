<template>
  <section v-if="drafts.length" class="handoff-panel" data-testid="block-handoff-panel">
    <header class="handoff-head">
      <strong>未完成的慢资源交接草稿（可恢复继续定位）</strong>
    </header>
    <ul class="draft-list">
      <li v-for="draft in drafts" :key="draft.draftId" class="draft-item" :data-testid="`draft-${draft.slowId}`">
        <div class="draft-main">
          <span class="draft-code" data-testid="draft-code">{{ draft.slowCode }}</span>
          <span class="draft-seq">{{ draft.sampleId }} 时序#{{ draft.sampleSeq }}</span>
          <span class="draft-path">{{ draft.path }}</span>
          <span class="draft-tag" :class="statusOf(draft).kind">{{ statusOf(draft).label }}</span>
        </div>
        <p class="draft-message">{{ statusOf(draft).message }}</p>
        <div class="handoff-actions">
          <button
            class="btn primary"
            type="button"
            :data-testid="`draft-resume-${draft.slowId}`"
            :disabled="!canOpen(draft)"
            @click="emit('resume', draft)"
          >
            恢复草稿登记
          </button>
          <RouterLink class="btn" :to="`/slow?locate=${draft.slowId}`" :data-testid="`draft-locate-${draft.slowId}`">
            回慢资源找回该采样
          </RouterLink>
          <button class="btn ghost" type="button" :data-testid="`draft-discard-${draft.slowId}`" @click="emit('discard', draft)">
            丢弃草稿
          </button>
        </div>
      </li>
    </ul>
  </section>
</template>

<script setup lang="ts">
import { resolveHandoff, type HandoffResolution } from '@/domain/handoff'
import type { HandoffDraft } from '@/data/handoff-store'

defineProps<{ drafts: HandoffDraft[] }>()
const emit = defineEmits<{
  (event: 'resume', draft: HandoffDraft): void
  (event: 'discard', draft: HandoffDraft): void
}>()

function statusOf(draft: HandoffDraft): { kind: 'pass' | 'warn' | 'fail'; label: string; message: string } {
  // 阻塞页按草稿保存时的原始筛选条件复核 A 是否仍可确切核查。
  const resolved = resolveHandoff(draft, draft.filters)
  const map: Record<HandoffResolution, { kind: 'pass' | 'warn' | 'fail'; label: string }> = {
    resolvable: { kind: 'pass', label: '可确切核查' },
    out_of_scope: { kind: 'warn', label: 'A 已离开原筛选范围' },
    withdrawn: { kind: 'fail', label: '原采样已撤回' },
    missing: { kind: 'fail', label: '原采样无法定位' },
  }
  return { ...map[resolved.resolution], message: resolved.message }
}

function canOpen(draft: HandoffDraft): boolean {
  // 撤回/无法定位的来源不允许从这里签出凭据，但仍可回慢资源页重新定位。
  return !['withdrawn', 'missing'].includes(resolveHandoff(draft, draft.filters).resolution)
}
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
.handoff-head { margin-bottom: 10px; }
.draft-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
.draft-item { border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; }
.draft-main { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; font-size: 13px; }
.draft-code { font-family: "IBM Plex Mono", monospace; font-weight: 600; }
.draft-seq { color: var(--muted); font-size: 12px; }
.draft-path { color: var(--muted); }
.draft-tag { border-radius: 999px; padding: 2px 10px; font-size: 12px; }
.draft-tag.pass { background: #c6f6d5; color: #1b5e21; }
.draft-tag.warn { background: #feebc8; color: #9a4b00; }
.draft-tag.fail { background: #fed7d7; color: #9b2c2c; }
.draft-message { font-size: 12px; margin: 6px 0; color: var(--muted); }
.handoff-actions { display: flex; gap: 8px; flex-wrap: wrap; }
</style>

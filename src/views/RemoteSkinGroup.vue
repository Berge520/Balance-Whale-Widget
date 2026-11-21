<script lang="ts" setup>
// ============================================================================
// 「资源 → 形象」卡下段「可下载形象」的两批格子（随包内置 / 共享角色）。
// 原来这两段在 AssetsSkinsCard.vue 里是同一套结构各抄一遍（共 60 行），差异只有
// 清单来源、缩略图地址、点击事件与展示名；抽成组件后卡本身才压得进体积棘轮。
// 本组件只读：下载 / 选用 / 删除全部 emit 给父级，不碰 cfg、不调 services。
// ============================================================================
import type { SkinPackItem } from '../types/services'

const props = defineProps<{
  // 段标题下那行小字（如「6 / 12 已下载」）
  title: string
  // 标题右侧的补充说明（如「上游分享，不随插件分发」）
  note: string
  items: SkinPackItem[]
  installed: Record<string, boolean>
  // 缩略图地址 / 展示名 / 悬停说明：拼法归父级（打包图与共享图各一套）
  thumbOf: (id: string) => string
  nameOf: (id: string) => string
  titleOf: (id: string) => string
  removeTitleOf: (id: string, name: string) => string
  // thumbBroken 的键前缀（'p-' / 'sh-'），与父级的失败记录同源
  keyPrefix: string
  thumbBroken: Record<string, boolean>
  // 正在使用的那张（未下载时打警示角标）
  inUseId: string
  inUseMissing: boolean
  // 二次确认态的删除按钮（父级 useDeleteConfirm）
  removeConfirmId: string
  // 确认 id 前缀：'skin:' 与 'shared:' —— 两张清单里可能有同 id，必须分开记
  confirmPrefix: string
  // 下载中（含任一批）：禁用重复点击
  busy: boolean
}>()

const emit = defineEmits<{
  (e: 'cell', id: string): void
  (e: 'remove', id: string): void
  (e: 'thumb-error', key: string): void
}>()

function keyOf(id: string) {
  return props.keyPrefix + id
}
function confirmKeyOf(id: string) {
  return props.confirmPrefix + id
}
function clsOf(id: string) {
  return { active: !!props.inUseId && id === props.inUseId, 'is-remote': !props.installed[id] }
}
</script>

<template>
  <template v-if="items.length">
    <p class="skin-sub-title">{{ title }} <em>（{{ note }}）</em></p>
    <div class="skin-grid">
      <div v-for="s in items" :key="keyOf(s.id)" class="skin-cell" :class="clsOf(s.id)">
        <div class="skin-box">
          <button class="skin-cell-pick" type="button"
                  :disabled="busy"
                  :title="titleOf(s.id)"
                  @click="emit('cell', s.id)">
            <img v-if="!thumbBroken[keyOf(s.id)]" class="skin-cell-img" :src="thumbOf(s.id)"
                 :alt="nameOf(s.id)" @error="emit('thumb-error', keyOf(s.id))" />
            <span v-else class="skin-cell-broken">预览加载失败</span>
          </button>
          <span v-if="!installed[s.id]" class="skin-cell-badge">下载</span>
          <span v-if="inUseMissing && s.id === inUseId" class="skin-cell-tag warn">正在使用 · 未下载</span>
          <span v-else class="skin-cell-tag">{{ nameOf(s.id) }}</span>
          <span v-if="installed[s.id]" class="skin-cell-ops">
            <button class="skin-op danger" type="button"
                    :title="removeTitleOf(s.id, nameOf(s.id))"
                    @click.stop="emit('remove', s.id)">{{ removeConfirmId === confirmKeyOf(s.id) ? '确认删' : '删' }}</button>
          </span>
        </div>
      </div>
    </div>
  </template>
</template>

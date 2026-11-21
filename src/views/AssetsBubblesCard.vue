<script lang="ts" setup>
// ============================================================================
// 「资源」Tab 的「导入的气泡图」卡：整卡从 AssetsView.vue 抽出。
// 与形象卡不同 —— 气泡图没有「当前用哪张」（有图就随机抽，删光即回退内置动图），
// 所以这里只有画廊 + 导入格 + 删除，没有使用中标记与置顶。
//
// 划界：根节点显隐 / 置顶 class 由父级挂在组件标签上；折叠态归父级 useAssetsFolds
// （:open / @toggle）；缩略图失败标记（thumbBroken）与删除二次确认（removeConfirmId）
// 都在父级，本组件只读并转发。
// ============================================================================
import { msgCls, type Flash } from '../composables/useFlash'
import type { BubbleMeta } from '../types/services'

defineProps<{
  open: boolean
  items: BubbleMeta[]
  // 缩略图解码失败标记（键是素材 id）
  thumbBroken: Record<string, boolean>
  // 二次确认态（父级 useDeleteConfirm，键是 'bubble:<id>'）
  removeConfirmId: string
  flash: Flash
  // 体积 / 导入时间文案（父级 useAssetsStats，跨卡共用同一套口径）
  assetSize: (m: { size?: number } | null | undefined) => string
  assetAt: (m: { at?: number } | null | undefined) => string
}>()

const emit = defineEmits<{
  (e: 'toggle'): void
  (e: 'import'): void
  (e: 'remove', id: string): void
  (e: 'thumb-error', key: string): void
}>()
</script>

<template>
  <section class="card" data-search="assetsBubbles">
    <div class="card-head">
      <!-- 整卡可折叠（默认收起）：与「形象」「音效」两张合并卡同一套「私有折叠 + 搜索命中强制展开」。
           气泡图卡只有一屏图（最多 8 张）加导入按钮，日常点鲸鱼就会看到，不必常驻铺开 -->
      <button class="fold-title" type="button" :aria-expanded="open" @click="emit('toggle')">
        <span class="fold-caret">{{ open ? '▾' : '▸' }}</span>
        导入的气泡图
      </button>
      <div class="head-actions">
        <button class="export-btn utils-btn utils-outline" type="button" @click="emit('import')">导入图片…</button>
      </div>
    </div>
    <p v-if="!open" class="hint">
      <template v-if="items.length">已有 {{ items.length }} 张，点小鲸鱼抽到「动图组」时随机显示一张；最多保留 8 张。</template>
      <template v-else>还没有导入气泡图，点小鲸鱼时显示内置动图。</template>
    </p>
    <template v-if="open">
      <div class="skin-grid">
        <div v-for="it in items" :key="it.id" class="skin-cell"
             :class="{ broken: thumbBroken[it.id], noprev: !it.thumb && !thumbBroken[it.id] }">
          <div class="skin-box">
            <span class="skin-cell-pick" :title="`${it.name}（${assetSize(it)} · ${assetAt(it)}）`">
              <img v-if="it.thumb && !thumbBroken[it.id]" class="skin-cell-img" :src="it.thumb" :alt="it.name"
                   @error="emit('thumb-error', it.id)" />
              <span v-else-if="thumbBroken[it.id]" class="skin-cell-broken">预览失败</span>
              <span v-else class="skin-cell-none">无预览</span>
            </span>
            <span class="skin-cell-ops">
              <button class="skin-op danger" type="button"
                      :title="removeConfirmId === 'bubble:' + it.id ? '再点一次确认删除（3 秒后自动取消）' : '删除这张'"
                      @click.stop="emit('remove', it.id)">{{ removeConfirmId === 'bubble:' + it.id ? '确认删' : '删' }}</button>
            </span>
          </div>
        </div>
        <button class="skin-cell skin-cell-add" type="button" title="导入图片" @click="emit('import')">
          <span class="skin-cell-add-plus">＋</span>
          <span class="skin-cell-add-txt">导入</span>
        </button>
      </div>
      <p v-if="items.length" class="hint">
        点小鲸鱼抽到「动图组」时，从这 {{ items.length }} 张里随机显示一张；删光回退内置动图，最多保留 8 张。
      </p>
      <p v-else class="hint">
        还没有导入气泡图，点小鲸鱼时显示内置动图。点「导入图片…」添加，支持 png / jpg / webp / gif / apng（动图保留动画）。
      </p>
      <p v-if="flash.msg" class="msg" :class="msgCls(flash)">{{ flash.msg }}</p>
    </template>
  </section>
</template>

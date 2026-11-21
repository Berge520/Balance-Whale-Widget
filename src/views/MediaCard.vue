<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { msgCls, useFlash, type Flash } from '../composables/useFlash'
import { assetSize, fmtBytes } from '../utils/format'
import type { MediaItem, WhaleServices } from '../types/services'

// 「资源」Tab 的背景与片头媒体卡：整卡从 AssetsView.vue 抽出（模板 + 列表状态 + 导入 / 删除 /
// 预览 / 设为背景或片头的交互）。
//
// 为什么要抽：AssetsView 是本页最大的视图，而媒体卡是其中**唯一不与其它卡共享状态**的一段 ——
// 形象 / 音效 / 气泡图三卡共用的挑选态与消息槽都在父级，媒体列表却只服务这一张卡
// （父级唯一要用它的是「清除未使用」的计数，那条改由 emit('items') 上抛一份只读快照）。
//
// 划界：
//   · mediaItems（列表快照）、mediaFlash（卡内回执）、mediaBusy / mediaConfirmId（导入与删除确认）、
//     mediaPreview（预览弹层 + blob URL 回收）全归本组件；
//   · 展开态由父级从 useFold 取（与其它卡同一套「默认收起 + 搜索命中强制展开」），按 :open 传入、@toggle 上抛；
//   · 卡片显隐与置顶 class 由父级 v-if / :class 挂在组件标签上（同其它整卡视图）。
// 对外事件：
//   · patch —— 「用作背景 / 设为片头」要写宿主配置，父级落盘（本组件不直接改 cfg）
//   · media-changed —— 删除可能让宿主回退当前背景 / 片头，父级据此刷新背景层
//   · items —— 列表变化后上抛快照，供父级算「未使用媒体」条数
//   · toggle —— 卡头折叠切换
const props = withDefaults(defineProps<{
  services: Partial<WhaleServices>
  // 当前配置：用于「使用中」标记与「当前背景 / 片头」回显（本组件只读）
  cfg: any
  // 展开态：父级用 useFold('assetsMedia') 统管，搜索命中时由父级强制展开
  open?: boolean
  // 外部改动信号：父级清数据 / 清空全部素材后自增，本组件据此重拉列表
  refreshTick?: number
}>(), { open: false, refreshTick: 0 })
const emit = defineEmits<{
  (e: 'patch', patch: Record<string, unknown>): void
  (e: 'media-changed'): void
  (e: 'items', items: MediaItem[]): void
  (e: 'toggle'): void
}>()

const mediaItems = ref<MediaItem[]>([])
const mediaFlash: Flash = useFlash()
const mediaBusy = ref(false)
const mediaConfirmId = ref('')
let mediaConfirmTimer = 0
const mediaTotalBytes = computed(() => mediaItems.value.reduce((n, m) => n + (Number(m.size) || 0), 0))

// 拉一次列表并把快照上抛（父级「清除未使用（N）」要用条数，但它拿不到本组件的 ref）
function refreshMedia() {
  try {
    const r = props.services.mediaList?.()
    mediaItems.value = r && r.ok ? (r.items || []) : []
  } catch (err) { mediaItems.value = [] }
  emit('items', mediaItems.value)
}
function mediaNameOf(id: string) {
  return mediaItems.value.find((m) => m.id === id)?.name || ''
}
function mediaUsageLabel(it: MediaItem) {
  const tags = []
  if (props.cfg.bgMode === 'custom' && props.cfg.bgMediaId === it.id) tags.push('背景使用中')
  if (props.cfg.bootIntroSource === 'media' && props.cfg.bootIntroMediaId === it.id) tags.push('片头使用中')
  return tags.join(' · ')
}
// 图片缩略图：cover 裁成 320×180，webp 体积小；失败就返回空串（宿主仍可导入，只是无预览）
function makeMediaThumb(dataUrl: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image()
    img.onload = () => {
      try {
        const w = 320
        const h = 180
        const c = document.createElement('canvas')
        c.width = w
        c.height = h
        const ctx = c.getContext('2d')
        if (!ctx) { resolve(''); return }
        const scale = Math.max(w / img.width, h / img.height)
        const dw = img.width * scale
        const dh = img.height * scale
        ctx.drawImage(img, (w - dw) / 2, (h - dh) / 2, dw, dh)
        resolve(c.toDataURL('image/webp', 0.8))
      } catch (err) { resolve('') }
    }
    img.onerror = () => resolve('')
    img.src = dataUrl
  })
}
async function importMedia(kind: 'image' | 'video') {
  if (mediaBusy.value) return
  mediaBusy.value = true
  mediaFlash.msg = ''
  mediaFlash.err = false
  try {
    const picked = props.services.mediaPick?.(kind)
    if (!picked) { mediaFlash.err = true; mediaFlash.msg = '宿主未提供媒体导入'; return }
    if (picked.canceled) return
    if (!picked.ok || !picked.ticket) {
      mediaFlash.err = true
      mediaFlash.msg = picked.error || '选择文件失败'
      return
    }
    const thumb = kind === 'image' && picked.dataUrl ? await makeMediaThumb(picked.dataUrl) : ''
    // 只回传票号：真实路径留在宿主侧，页面拿不到也伪造不了别的路径
    const r = props.services.mediaImport?.({ ticket: picked.ticket, name: picked.name, thumb })
    if (!r || !r.ok) {
      mediaFlash.err = true
      mediaFlash.msg = '导入失败：' + ((r && r.error) || '未知错误')
      return
    }
    refreshMedia()
    mediaFlash.msg = `已导入「${r.item?.name || picked.name || '媒体'}」`
  } catch (err: any) {
    mediaFlash.err = true
    mediaFlash.msg = '导入失败：' + String(err?.message || err)
  } finally {
    mediaBusy.value = false
  }
}
function removeMedia(it: MediaItem) {
  mediaFlash.msg = ''
  mediaFlash.err = false
  // 删除是破坏性操作：第一次点只进入确认态，第二次才真删
  if (mediaConfirmId.value !== it.id) {
    mediaConfirmId.value = it.id
    if (mediaConfirmTimer) window.clearTimeout(mediaConfirmTimer)
    mediaConfirmTimer = window.setTimeout(() => { mediaConfirmId.value = ''; mediaConfirmTimer = 0 }, 4000)
    mediaFlash.msg = mediaUsageLabel(it)
      ? '这段媒体正在使用，再点一次「确认删除」会同时回退背景 / 片头'
      : '再点一次「确认删除」'
    return
  }
  mediaConfirmId.value = ''
  if (mediaConfirmTimer) { window.clearTimeout(mediaConfirmTimer); mediaConfirmTimer = 0 }
  try {
    const r = props.services.mediaRemove?.(it.id)
    if (!r || !r.ok) {
      mediaFlash.err = true
      mediaFlash.msg = '删除失败：' + ((r && r.error) || '未知错误')
      return
    }
    refreshMedia()
    mediaFlash.msg = `已删除「${it.name}」` + (r.configChanged ? '；已回退正在使用它的背景 / 片头' : '')
    emit('media-changed')
  } catch (err: any) {
    mediaFlash.err = true
    mediaFlash.msg = '删除失败：' + String(err?.message || err)
  }
}
function useMediaAsBackground(it: MediaItem) {
  emit('patch', { bgMode: 'custom', bgMediaId: it.id })
  mediaFlash.msg = `已设为背景：「${it.name}」`
  mediaFlash.err = false
}
function useMediaAsIntro(it: MediaItem) {
  if (it.type !== 'video') return
  emit('patch', { bootIntroOn: true, bootIntroSource: 'media', bootIntroMediaId: it.id })
  mediaFlash.msg = `已设为片头：「${it.name}」`
  mediaFlash.err = false
}
// 媒体预览：图片显示大图，视频用带控件的 <video> 直接播；关闭时回收 blob URL
const mediaPreview = ref<{ item: MediaItem; url: string } | null>(null)
const mediaPreviewBusy = ref(false)
let mediaPreviewOwnsUrl = false
async function previewMedia(it: MediaItem) {
  if (mediaPreviewBusy.value) return
  mediaPreviewBusy.value = true
  try {
    const r = props.services.mediaData?.(it.id)
    if (!r || !r.ok || !r.dataUrl) {
      mediaFlash.err = true
      mediaFlash.msg = '预览失败：' + ((r && r.error) || '读不到媒体文件')
      return
    }
    closeMediaPreview()
    let url = r.dataUrl
    try {
      const blob = await (await fetch(r.dataUrl)).blob()
      url = URL.createObjectURL(blob)
      mediaPreviewOwnsUrl = true
    } catch (err) { /* fetch(data:) 失败时退回 data URL */ }
    mediaPreview.value = { item: it, url: url }
  } catch (err: any) {
    mediaFlash.err = true
    mediaFlash.msg = '预览失败：' + String(err?.message || err)
  } finally {
    mediaPreviewBusy.value = false
  }
}
function closeMediaPreview() {
  if (mediaPreviewOwnsUrl && mediaPreview.value?.url) {
    try { URL.revokeObjectURL(mediaPreview.value.url) } catch (err) {}
  }
  mediaPreviewOwnsUrl = false
  mediaPreview.value = null
}
// 预览弹层开着时按 Esc 关闭：监听挂在 document 上，故卸载时必须摘掉。
// 与 AssetsView 原有的同名监听分开 —— 那边管整理面板，这里只管预览
function onMediaPreviewKey(e: KeyboardEvent) {
  if (e.key === 'Escape' && mediaPreview.value) closeMediaPreview()
}

onMounted(() => {
  refreshMedia()
  document.addEventListener('keydown', onMediaPreviewKey)
})
onUnmounted(() => {
  if (mediaConfirmTimer) { clearTimeout(mediaConfirmTimer); mediaConfirmTimer = 0 }
  document.removeEventListener('keydown', onMediaPreviewKey)
  closeMediaPreview()
})
// 外部改动了媒体库（清除数据 / 概览「清除全部素材」）：父级自增信号，这里重拉
watch(() => props.refreshTick, () => refreshMedia())

// 父级要的两条出口：重拉列表（清除数据后回显）/ 清掉卡内回执
defineExpose({ refreshMedia, clearFlash() { mediaFlash.msg = ''; mediaFlash.err = false } })
</script>

<template>
  <!-- 根元素即 .card：父级 v-if="cardOn('assets', 'assetsMedia')" 控显隐、:class="pinCls(...)" 挂置顶高亮，
       data-search 供搜索滚动锚点定位（构建期据此抽卡片全文索引）。 -->
  <section class="card" data-search="assetsMedia">
    <div class="card-head">
      <button class="fold-title" type="button" :aria-expanded="props.open" @click="emit('toggle')">
        <span class="fold-caret">{{ props.open ? '▾' : '▸' }}</span>
        背景与片头
      </button>
      <div class="head-actions">
        <button class="export-btn utils-btn utils-outline" type="button" :disabled="mediaBusy" @click="importMedia('image')">导入图片</button>
        <button class="export-btn utils-btn utils-outline" type="button" :disabled="mediaBusy" @click="importMedia('video')">导入视频</button>
      </div>
    </div>
    <p v-if="!props.open" class="hint">
      背景/片头媒体 {{ mediaItems.length }} / 20 项 · 合计 {{ fmtBytes(mediaTotalBytes) }}
    </p>
    <template v-if="props.open">
      <p class="hint">
        已用 {{ mediaItems.length }} / 20 项 · 合计 {{ fmtBytes(mediaTotalBytes) }}。图片 / 视频各 ≤10MB；复制进本地数据目录，不联网。图片用于背景，视频还可作启动片头。媒体不随素材包导出，换机器请打开数据目录单独备份。
      </p>
      <p v-if="mediaFlash.msg" class="msg" :class="msgCls(mediaFlash)">{{ mediaFlash.msg }}</p>
      <p v-if="!mediaItems.length" class="hint">还没有导入。点右上角「导入图片 / 导入视频」。</p>
      <div v-else class="media-list">
        <div v-for="it in mediaItems" :key="it.id" class="media-row">
          <span class="media-thumb">
            <img v-if="it.thumb" :src="it.thumb" alt="" />
            <span v-else class="media-kind">{{ it.type === 'video' ? '视频' : '图片' }}</span>
          </span>
          <span class="media-info">
            <span class="media-name">{{ it.name }}</span>
            <span class="media-meta">
              {{ it.type === 'video' ? '视频' : '图片' }} · {{ assetSize(it) }}
              <template v-if="mediaUsageLabel(it)"> · {{ mediaUsageLabel(it) }}</template>
            </span>
          </span>
          <span class="media-actions">
            <button class="export-btn utils-btn utils-outline" type="button" :disabled="mediaPreviewBusy" @click="previewMedia(it)">预览</button>
            <button class="export-btn utils-btn utils-outline" type="button" @click="useMediaAsBackground(it)">用作背景</button>
            <button v-if="it.type === 'video'" class="export-btn utils-btn utils-outline" type="button" @click="useMediaAsIntro(it)">设为片头</button>
            <button class="export-btn utils-btn utils-danger" type="button" @click="removeMedia(it)">{{ mediaConfirmId === it.id ? '确认删除' : '删除' }}</button>
          </span>
        </div>
      </div>
      <p class="hint">
        当前背景：{{ cfg.bgMode === 'custom' ? (mediaNameOf(cfg.bgMediaId) || '未选择 / 已丢失') : '未使用自定义媒体' }}
        · 当前片头：{{ cfg.bootIntroSource === 'media' ? (mediaNameOf(cfg.bootIntroMediaId) || '未选择 / 已丢失') : '未指定媒体' }}
      </p>
    </template>

    <!-- 预览弹层（原先在 AssetsView 模板末尾，用 Teleport 挂 body 以免被卡片裁切） -->
    <Teleport to="body">
      <div v-if="mediaPreview" class="media-preview-mask" @click.self="closeMediaPreview">
        <div class="media-preview-box" role="dialog" aria-modal="true" :aria-label="`预览 ${mediaPreview.item.name}`">
          <div class="media-preview-head">
            <span class="media-preview-name">{{ mediaPreview.item.name }}</span>
            <button class="export-btn utils-btn utils-secondary" type="button" @click="closeMediaPreview">关闭</button>
          </div>
          <video v-if="mediaPreview.item.type === 'video'" class="media-preview-media"
                 :src="mediaPreview.url" controls autoplay muted playsinline></video>
          <img v-else class="media-preview-media" :src="mediaPreview.url" alt="" />
        </div>
      </div>
    </Teleport>
  </section>
</template>

<style scoped>
/* 设计令牌（--card-border / --track / --fg-faint / --bar-bg 等）来自 main.css 的 :root；
   通用控件样式（.card / .hint / .msg / .export-btn 等）由 main.css 统一提供。
   本段样式原先写在 AssetsView.vue 的 scoped 块里，随媒体卡一起搬来 —— 留在那边哈希匹配不上
   本组件渲染的元素（.media-list / .media-preview-* 会整片失效）。 */
/* 背景/片头媒体列表：缩略图 + 名称/体积/使用状态 + 右侧操作 */
.media-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin: 10px 0;
}
.media-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px;
  border: 1px solid var(--card-border);
  border-radius: 8px;
  background: var(--track);
}
.media-thumb {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 96px;
  height: 54px;
  overflow: hidden;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.2);
}
.media-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.media-kind {
  font-size: 11px;
  color: var(--fg-dim);
}
.media-info {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: 4px;
  min-width: 0;
}
.media-name {
  overflow: hidden;
  font-size: 13px;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.media-meta {
  font-size: 11px;
  color: var(--fg-faint);
}
.media-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 6px;
}
@media (max-width: 520px) {
  .media-row { flex-wrap: wrap; }
  .media-actions { width: 100%; justify-content: flex-start; }
}
/* 媒体预览弹层：Teleport 到 body；z-index 与设置页弹窗同档，避免被卡片裁切 */
.media-preview-mask {
  position: fixed;
  inset: 0;
  z-index: 10000;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
  background: rgba(0, 0, 0, 0.68);
}
.media-preview-box {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-width: min(920px, 92vw);
  max-height: 92vh;
  padding: 12px;
  border: 1px solid var(--card-border);
  border-radius: 10px;
  background: var(--bar-bg);
  color: var(--fg);
}
.media-preview-head {
  display: flex;
  align-items: center;
  gap: 12px;
}
.media-preview-name {
  flex: 1 1 auto;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13px;
}
.media-preview-media {
  max-width: 100%;
  max-height: 72vh;
  object-fit: contain;
  border-radius: 6px;
  background: #000;
}
</style>

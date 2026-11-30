<script lang="ts" setup>
import { computed, onMounted, onUnmounted, reactive, ref, watch } from 'vue'
import { msgCls, type Flash } from '../composables/useFlash'
import DownloadBox from '../components/DownloadBox.vue'
import type { DownloadProgress, MediaItem, WhaleServices } from '../types/services'
import { isPageVisible } from '../utils/page-visibility'

// 「设置页视觉」卡：背景氛围（纯 CSS / 视频壁纸 / 自定义媒体）/ 视频与自定义媒体的构图微调 /
// 智能遮罩 / 启动片头。从 LookView.vue 拆出：那张卡已顶到体积棘轮基线，而这块自成闭环
// （自己的宿主状态、自己的轮询、自己的卡头摘要），搬走不动「挂件外观」卡。
//
// 仍留在父级、按 props / emit 往来的：
//   - cfg 整体：落盘一律 emit('patch')，本组件不改写 prop（vue/no-mutating-props 是 error 级）。
//   - 背景层本身（<video> 的挂载与播放状态 bgMediaPaused / bgMediaIsVideo / bgMediaError）：
//     由设置页全局背景层持有，本卡只显示状态并 emit 播放入口。
//   - 片头执行（preview-boot-intro / bootIntroAutoPlayed）与「系统动画设置」跳转：归父级。
//   - 媒体导入 / 删除：在「资源」页，本卡只读列表做选择，emit('go-assets') 指路。
const props = defineProps<{
  cfg: any
  // 卡头折叠态：收起时父级要显示摘要，故展开与否由父级决定，本组件只管正文
  open: boolean
  // 素材体积格式化（跨卡共享的小工具，父级唯一来源）
  assetSize: (m: { size?: number } | null) => string
  // 宿主 API（父级注入）：本卡只用 bgVideo* / downloadProgress / mediaList
  services: Partial<WhaleServices>
  // 视频壁纸的播放状态（父级持有 <video>）：自动播放被拦 / 解码失败时给用户播放入口
  bgMediaPaused: boolean
  bgMediaIsVideo: boolean
  bgMediaError: string
  // 本次插件启动是否已经自动播过片头（由宿主进程内标记回读）
  bootIntroAutoPlayed: boolean
}>()
const emit = defineEmits<{
  (e: 'patch', p: Record<string, any>): void
  // 视频壁纸下载 / 删除后通知父级重读宿主缓存并挂载（或释放）背景层
  (e: 'bg-video-updated'): void
  // 背景视频暂停 / 解码失败时，用户点按钮要求播放
  (e: 'bg-media-play'): void
  // 暂停当前背景视频
  (e: 'bg-media-pause'): void
  // 背景遮罩 / 模糊 / 亮度 / 暗角 / 构图滑杆：本地先应用再落库（父级负责即时预览）
  (e: 'bg-tune', p: { bgScrim?: number; bgBlur?: number; bgBrightness?: number; bgVignette?: number; bgFit?: 'cover' | 'contain'; bgFocusX?: number; bgFocusY?: number; bgZoom?: number }): void
  // 按当前画面亮度自动给遮罩一个建议值
  (e: 'bg-auto-tune'): void
  // 预览设置页启动片头（显式点击，不受「每次启动只播一次」限制）；参数是当前「纯净播放」勾选值
  (e: 'preview-boot-intro', clean: boolean): void
  // 纯净播放开关：本地立即应用再落库（否则预览时 cfg 还没回填）
  (e: 'boot-intro-clean-change', on: boolean): void
  // 打开系统「减少动态效果」设置页（Win10 轻松使用→显示 / Win11 辅助功能→视觉效果）
  (e: 'open-system-animation-settings'): void
  // 切到资源页「背景与片头」卡
  (e: 'go-assets'): void
}>()

// —— 「未至之境」视频壁纸：按需下载 + 本地状态 ——
// 素材不随包（CC BY-NC-SA 4.0），下载/删除都由用户主动点；挂件不读，只在设置页播放。
const bgVideo = reactive({
  installed: false,
  bytes: 0,
  legacy: false,
  busy: false,
  flash: null as Flash | null,
})
const bgDl = ref<DownloadProgress | null>(null)
let bgPollTimer = 0
let bgDlClearTimer = 0

function refreshBgVideo() {
  try {
    const s = props.services.bgVideoStatus?.()
    if (s && s.ok) {
      bgVideo.installed = s.installed === true
      bgVideo.bytes = Number(s.bytes) || 0
      bgVideo.legacy = s.legacy === true
    }
  } catch (err) { /* 宿主未提供（浏览器预览）时按未下载处理 */ }
}
const bgDlPercent = computed<number | null>(() => {
  const s = bgDl.value
  if (!s || !s.totalKnown || !(s.total > 0)) return null
  return Math.max(0, Math.min(100, Math.round((Number(s.received) || 0) / s.total * 100)))
})
const bgDlAmount = computed(() => {
  const s = bgDl.value
  if (!s) return ''
  const got = Number(s.received) || Number(s.bytes) || 0
  return s.totalKnown && s.total > 0
    ? `${props.assetSize({ size: got })} / ${props.assetSize({ size: s.total })}`
    : props.assetSize({ size: got })
})
function bgDlTick() {
  if (!isPageVisible()) return // 250ms 一跳：隐藏时跳读宿主（不停表），见 utils/page-visibility
  let s: DownloadProgress | null = null
  try { s = props.services.downloadProgress?.() || null; if (s && s.pack !== 'bg-video') s = null } catch (err) {}
  bgDl.value = s
  if (!s || s.phase === 'done' || s.phase === 'failed' || s.phase === 'cancelled') {
    stopBgPoll()
    if (s && (s.phase === 'done' || s.phase === 'failed' || s.phase === 'cancelled')) scheduleBgDlClear()
  }
}
function startBgPoll() {
  bgDlTick()
  if (!bgPollTimer) bgPollTimer = window.setInterval(bgDlTick, 250)
}
function stopBgPoll() {
  if (bgPollTimer) { window.clearInterval(bgPollTimer); bgPollTimer = 0 }
}
function scheduleBgDlClear() {
  if (bgDlClearTimer) return
  bgDlClearTimer = window.setTimeout(() => { bgDl.value = null; bgDlClearTimer = 0 }, 8000)
}
async function onBgVideoDownload() {
  if (bgVideo.busy) return
  bgVideo.busy = true
  bgVideo.flash = null
  bgDl.value = null
  if (bgDlClearTimer) { window.clearTimeout(bgDlClearTimer); bgDlClearTimer = 0 }
  startBgPoll()
  try {
    const r = await props.services.bgVideoDownload?.()
    if (r && r.cancelled) {
      bgVideo.flash = { msg: '已取消下载', err: false }
      return
    }
    if (r && r.ok) {
      bgVideo.flash = { msg: r.skipped ? '视频壁纸已在本地' : '视频壁纸已下载，正在启用', err: false }
      refreshBgVideo()
      emit('bg-video-updated')
    } else {
      bgVideo.flash = { msg: '下载失败：' + ((r && r.error) || '未知错误'), err: true }
    }
  } catch (err: any) {
    bgVideo.flash = { msg: '下载失败：' + String((err && err.message) || err || '未知错误'), err: true }
  } finally {
    bgVideo.busy = false
    stopBgPoll()
    refreshBgVideo()
  }
}
function onCancelBgDownload() {
  // 取消是全局单例操作（同一时刻只有一条下载在跑），不需要带 pack 参数
  const r = props.services.cancelDownload?.()
  if (r && r.ok) bgVideo.flash = { msg: '正在取消…', err: false }
}
// 背景视频会访问的第三方域名（宿主 downloadHosts().bgVideo，按候选链顺序）：
// 与素材下载同一套「事前告知」口径，避免用户不知道点下载会连哪些站点
const bgHosts = computed<string[]>(() => {
  try { return props.services.downloadHosts?.()?.bgVideo || [] } catch (err) { return [] }
})
function onBgVideoRemove() {
  try {
    const r = props.services.bgVideoRemove?.()
    if (r && r.ok) {
      bgVideo.flash = { msg: '已删除本地视频，背景回退为深海底色', err: false }
      bgDl.value = null
      refreshBgVideo()
      emit('bg-video-updated')
    } else {
      bgVideo.flash = { msg: '删除失败：' + ((r && r.error) || '未知错误'), err: true }
    }
  } catch (err: any) {
    bgVideo.flash = { msg: '删除失败：' + String((err && err.message) || err || '未知错误'), err: true }
  }
}
function onBgModeChange(mode: string) {
  emit('patch', { bgMode: mode })
  if (mode === 'video') refreshBgVideo()
  if (mode === 'custom') refreshMedia()
}

// 背景/片头媒体库（资源页导入）：外观页只读列表做选择，导入与删除仍在资源页
const mediaItems = ref<MediaItem[]>([])
function refreshMedia() {
  try {
    const r = props.services.mediaList?.()
    if (r && r.ok) mediaItems.value = r.items || []
  } catch (err) { mediaItems.value = [] }
}
const mediaVideos = computed(() => mediaItems.value.filter((m) => m.type === 'video'))
const selectedBgMedia = computed(() => mediaItems.value.find((m) => m.id === props.cfg.bgMediaId) || null)
const BG_OPTIONS = [
  { value: 'off', label: '关闭' },
  { value: 'deep', label: '深海光晕' },
  { value: 'aurora', label: '极光' },
  { value: 'stars', label: '星海' },
  { value: 'mist', label: '薄雾' },
  { value: 'polar', label: '极夜' },
  { value: 'warm', label: '暖光' },
  { value: 'video', label: '鲸鱼娘视频' },
  { value: 'custom', label: '我的媒体' },
] as const
function bgOptionNote(value: string) {
  if (value === 'video') return bgVideo.installed ? '已下载' : '需下载'
  if (value === 'custom') return selectedBgMedia.value ? selectedBgMedia.value.name : '未选择'
  if (value === 'off') return ''
  return '纯 CSS'
}
function mediaNameOf(id: string) {
  const m = mediaItems.value.find((x) => x.id === id)
  return m ? m.name : ''
}
// 卡头收起时的摘要：背景模式 + 片头状态
const BG_LABELS: Record<string, string> = {
  off: '关闭', deep: '深海光晕', aurora: '极光', stars: '星海',
  mist: '薄雾', polar: '极夜', warm: '暖光',
}
const cardSummary = computed(() => {
  const mode = props.cfg.bgMode
  let bg = BG_LABELS[mode] || '关闭'
  if (mode === 'video') bg = bgVideo.installed ? '鲸鱼娘视频' : '鲸鱼娘视频（未下载）'
  else if (mode === 'custom') {
    const name = mediaNameOf(props.cfg.bgMediaId)
    bg = name ? `自定义 · ${name}` : (props.cfg.bgMediaId ? '自定义（媒体丢失）' : '自定义（未选择）')
  }
  let intro = '片头关'
  if (props.cfg.bootIntroOn) {
    const mediaName = props.cfg.bootIntroSource === 'media' ? mediaNameOf(props.cfg.bootIntroMediaId) : ''
    const source = props.cfg.bootIntroSource === 'media'
      ? (mediaName ? ' · ' + mediaName : '（未选视频）')
      : ''
    intro = '片头开' + source + (props.cfg.bootIntroClean ? ' · 纯净' : '')
  }
  return `背景：${bg} · ${intro}`
})
// 卡头收起时的摘要由父级放在 .card-sum 里：状态都在本组件内，父级拿不到，故 expose 出去
defineExpose({ cardSummary })

onMounted(() => { refreshBgVideo(); refreshMedia() })
watch(() => props.cfg.bgMode, (v) => {
  if (v === 'video') refreshBgVideo()
  if (v === 'custom') refreshMedia()
})
onUnmounted(() => {
  stopBgPoll()
  if (bgDlClearTimer) { window.clearTimeout(bgDlClearTimer); bgDlClearTimer = 0 }
})
</script>

<template>
  <!-- 卡外壳（标题 / 折叠箭头 / 显隐与置顶）仍由 LookView 持有，折叠态也在父级统一管理：
       卡头是各卡一致的骨架，搬进来只会再把父子耦合一层。本组件只按 open 渲染正文，
       并额外提供收起时的摘要文案（父级放在卡头 .card-sum 里）。 -->
  <template v-if="open">
      <div class="field">
        <span class="label">背景氛围</span>
        <div class="bg-gallery">
          <button v-for="opt in BG_OPTIONS" :key="opt.value" type="button" class="bg-card"
                  :class="{ 'is-active': cfg.bgMode === opt.value }" :aria-pressed="cfg.bgMode === opt.value"
                  @click="onBgModeChange(opt.value)">
            <span class="bg-swatch" :class="'bg-swatch-' + opt.value">
              <img v-if="opt.value === 'custom' && selectedBgMedia?.thumb" :src="selectedBgMedia.thumb" alt="" />
              <span v-else-if="opt.value === 'custom'" class="bg-swatch-plus">＋</span>
              <span v-else-if="opt.value === 'video'" class="bg-swatch-play">▶</span>
            </span>
            <span class="bg-card-name">{{ opt.label }}</span>
            <span class="bg-card-note">{{ bgOptionNote(opt.value) }}</span>
          </button>
        </div>
      </div>
      <p class="hint">纯 CSS 背景零素材；视频壁纸需单独下载、自定义媒体在「资源」页导入，都只在设置页播放，不进挂件。画面随界面深浅色适配。</p>

      <div v-if="cfg.bgMode === 'video'" class="bg-video-box">
        <template v-if="bgVideo.installed">
          <p class="hint">已下载 {{ assetSize({ size: bgVideo.bytes }) }}，可随时删除本地文件。</p>
          <div class="bg-video-actions">
            <button class="link-btn utils-btn utils-secondary" type="button" :disabled="bgVideo.busy"
                    @click="onBgVideoDownload">{{ bgVideo.busy ? '正在下载…' : '重新下载' }}</button>
            <button class="link-btn utils-btn utils-secondary" type="button" :disabled="bgVideo.busy"
                    @click="onBgVideoRemove">删除本地文件</button>
          </div>
        </template>
        <template v-else>
          <p class="hint">{{ bgVideo.legacy
            ? '已下载旧版 1.3 MB 短片。完整版约 6.3 MB，下载后会覆盖并清理旧文件。'
            : '尚未下载（约 6.3 MB）。素材不随插件包分发，下载后可随时关闭或删除。' }}</p>
          <button class="link-btn utils-btn utils-secondary" type="button" :disabled="bgVideo.busy"
                  @click="onBgVideoDownload">{{ bgVideo.busy ? '正在下载…' : (bgVideo.legacy ? '更新为完整版（6.3 MB）' : '下载视频壁纸（6.3 MB）') }}</button>
        </template>
        <p v-if="bgHosts.length" class="hint">
          下载会访问这些域名：<strong>{{ bgHosts.join('、') }}</strong>；内容按 sha256 校验，不符会被丢弃。
        </p>
        <DownloadBox v-if="bgDl" :progress="bgDl" :percent="bgDlPercent" :amount="bgDlAmount"
                     @cancel="onCancelBgDownload" />
        <p v-if="bgVideo.flash && bgVideo.flash.msg" class="msg" :class="msgCls(bgVideo.flash)">{{ bgVideo.flash.msg }}</p>
        <p class="hint bg-video-credit">
          素材：<a href="https://github.com/zhu1090093659/dsh-web" target="_blank" rel="noreferrer">stushansusu</a>
          · <a href="https://creativecommons.org/licenses/by-nc-sa/4.0/" target="_blank" rel="noreferrer">CC BY-NC-SA 4.0</a>
          · 仅限非商业使用，二次分发须保留署名与同许可证。
        </p>
      </div>

      <div v-if="cfg.bgMode === 'custom'" class="bg-video-box">
        <label class="field row">
          <span class="label">背景媒体</span>
          <select :value="cfg.bgMediaId" @change="emit('patch', { bgMediaId: ($event.target as HTMLSelectElement).value })">
            <option value="">（未选择）</option>
            <option v-for="m in mediaItems" :key="m.id" :value="m.id">{{ m.name }}（{{ m.type === 'video' ? '视频' : '图片' }}）</option>
          </select>
        </label>
        <p v-if="!mediaItems.length" class="hint">还没有导入背景媒体。</p>
        <button v-if="!mediaItems.length" class="link-btn utils-btn utils-secondary" type="button"
                @click="emit('go-assets')">去资源页导入</button>
        <p v-else-if="!cfg.bgMediaId" class="hint">从上面的下拉选一项；图片 / 视频都按 cover 铺满。</p>
        <p v-else-if="!mediaNameOf(cfg.bgMediaId)" class="hint">选中的媒体已丢失或已删除，背景会回退为深海底色。</p>
        <div v-else-if="selectedBgMedia" class="bg-media-preview">
          <img v-if="selectedBgMedia.thumb" :src="selectedBgMedia.thumb" alt="" />
          <span v-else class="bg-media-preview-kind">视频</span>
          <span class="bg-media-preview-meta">
            {{ selectedBgMedia.type === 'video' ? '视频' : '图片' }} · {{ assetSize(selectedBgMedia) }}
          </span>
          <button class="link-btn utils-btn utils-secondary" type="button"
                  @click="emit('go-assets')">管理媒体</button>
        </div>
        <label class="field row">
          <span class="label">适配</span>
          <select :value="cfg.bgFit" @change="emit('bg-tune', { bgFit: ($event.target as HTMLSelectElement).value as 'cover' | 'contain' })">
            <option value="cover">铺满裁切</option>
            <option value="contain">完整显示</option>
          </select>
        </label>
        <label class="field row">
          <span class="label">焦点 X</span>
          <input class="range" type="range" min="0" max="100" step="5" :value="cfg.bgFocusX"
                 @input="emit('bg-tune', { bgFocusX: Number(($event.target as HTMLInputElement).value) })" />
          <span class="num-text">{{ cfg.bgFocusX }}%</span>
        </label>
        <label class="field row">
          <span class="label">焦点 Y</span>
          <input class="range" type="range" min="0" max="100" step="5" :value="cfg.bgFocusY"
                 @input="emit('bg-tune', { bgFocusY: Number(($event.target as HTMLInputElement).value) })" />
          <span class="num-text">{{ cfg.bgFocusY }}%</span>
        </label>
        <label class="field row">
          <span class="label">缩放</span>
          <input class="range" type="range" min="100" max="130" step="5" :value="cfg.bgZoom"
                 @input="emit('bg-tune', { bgZoom: Number(($event.target as HTMLInputElement).value) })" />
          <span class="num-text">{{ cfg.bgZoom }}%</span>
        </label>
      </div>

      <div v-if="cfg.bgMode === 'video' || cfg.bgMode === 'custom'" class="bg-tune">
        <label class="field row">
          <span class="label">遮罩</span>
          <input class="range" type="range" min="0" max="80" step="5" :value="cfg.bgScrim"
                 @input="emit('bg-tune', { bgScrim: Number(($event.target as HTMLInputElement).value) })" />
          <span class="num-text">{{ cfg.bgScrim }}%</span>
        </label>
        <label class="field row">
          <span class="label">模糊</span>
          <input class="range" type="range" min="0" max="20" step="1" :value="cfg.bgBlur"
                 @input="emit('bg-tune', { bgBlur: Number(($event.target as HTMLInputElement).value) })" />
          <span class="num-text">{{ cfg.bgBlur }}px</span>
        </label>
        <label class="field row">
          <span class="label">亮度</span>
          <input class="range" type="range" min="50" max="120" step="5" :value="cfg.bgBrightness"
                 @input="emit('bg-tune', { bgBrightness: Number(($event.target as HTMLInputElement).value) })" />
          <span class="num-text">{{ cfg.bgBrightness }}%</span>
        </label>
        <label class="field row">
          <span class="label">暗角</span>
          <input class="range" type="range" min="0" max="100" step="5" :value="cfg.bgVignette"
                 @input="emit('bg-tune', { bgVignette: Number(($event.target as HTMLInputElement).value) })" />
          <span class="num-text">{{ cfg.bgVignette }}%</span>
        </label>
        <div class="bg-presets">
          <button class="export-btn utils-btn utils-outline" type="button"
                  @click="emit('bg-tune', { bgScrim: 45, bgBlur: 0, bgBrightness: 100, bgVignette: 100 })">恢复默认</button>
          <button class="export-btn utils-btn utils-outline" type="button"
                  @click="emit('bg-auto-tune')">智能适配</button>
          <button class="export-btn utils-btn utils-outline" type="button"
                  @click="emit('bg-tune', { bgScrim: 25, bgBlur: 0, bgBrightness: 105, bgVignette: 60 })">清晰</button>
          <button class="export-btn utils-btn utils-outline" type="button"
                  @click="emit('bg-tune', { bgScrim: 45, bgBlur: 4, bgBrightness: 100, bgVignette: 100 })">柔和</button>
          <button class="export-btn utils-btn utils-outline" type="button"
                  @click="emit('bg-tune', { bgScrim: 60, bgBlur: 8, bgBrightness: 95, bgVignette: 100 })">沉浸</button>
        </div>
        <!-- 视频背景常驻播放控制：播放中只留紧凑的重播入口，暂停/报错时才展开说明 -->
        <template v-if="bgMediaIsVideo && (cfg.bgMode === 'custom' || bgVideo.installed)">
          <div v-if="bgMediaError" class="bg-video-play-row">
            <span class="hint">视频无法播放：{{ bgMediaError }}</span>
            <button class="link-btn utils-btn utils-secondary" type="button" @click="emit('bg-media-play')">播放视频</button>
          </div>
          <div v-else-if="bgMediaPaused" class="bg-video-play-row">
            <span class="hint">视频已暂停（可能被浏览器拦截自动播放），点右侧继续。</span>
            <button class="link-btn utils-btn utils-secondary" type="button" @click="emit('bg-media-play')">播放视频</button>
          </div>
          <div v-else class="bg-video-replay-row">
            <span class="hint">视频播放中</span>
            <button class="link-btn utils-btn utils-secondary" type="button" @click="emit('bg-media-pause')">暂停</button>
            <button class="link-btn utils-btn utils-secondary" type="button" @click="emit('bg-media-play')">重播</button>
          </div>
        </template>
      </div>

      <label class="field row check">
        <span class="label">启动片头 <em>（每次插件启动后首次打开设置页播一次）</em></span>
        <input type="checkbox" :checked="cfg.bootIntroOn"
               @change="emit('patch', { bootIntroOn: ($event.target as HTMLInputElement).checked })" />
      </label>
      <template v-if="cfg.bootIntroOn">
        <label class="field row">
          <span class="label">片头来源</span>
          <select :value="cfg.bootIntroSource" @change="emit('patch', { bootIntroSource: ($event.target as HTMLSelectElement).value })">
            <option value="auto">跟随背景（有视频就用）</option>
            <option value="media">指定片头视频</option>
            <option value="css">纯 HUD 片头</option>
          </select>
        </label>
        <label v-if="cfg.bootIntroSource === 'media'" class="field row">
          <span class="label">片头视频</span>
          <select :value="cfg.bootIntroMediaId" @change="emit('patch', { bootIntroMediaId: ($event.target as HTMLSelectElement).value })">
            <option value="">（未选择）</option>
            <option v-for="m in mediaVideos" :key="m.id" :value="m.id">{{ m.name }}</option>
          </select>
        </label>
        <p v-if="cfg.bootIntroSource === 'media' && !mediaVideos.length" class="hint">
          还没有视频：去「资源」页「背景与片头」导入；未选择 / 媒体丢失时回退纯 HUD 片头。
        </p>
        <button v-if="cfg.bootIntroSource === 'media' && !mediaVideos.length"
                class="link-btn utils-btn utils-secondary" type="button"
                @click="emit('go-assets')">去资源页导入</button>
        <p v-else-if="cfg.bootIntroSource === 'media' && !cfg.bootIntroMediaId" class="hint">
          选一个视频；未选择时回退纯 HUD 片头。
        </p>
        <label class="field row check">
          <span class="label">纯净播放 <em>（片头期间隐藏所有 Tab 与卡片）</em></span>
          <input type="checkbox" :checked="cfg.bootIntroClean"
                 @change="emit('boot-intro-clean-change', ($event.target as HTMLInputElement).checked)" />
        </label>
        <p class="hint">开启后片头播放时设置页完全隐藏，只显示启动动画；跳过 / 播完后自动恢复。</p>
      </template>
      <div class="boot-intro-row">
        <p class="hint">
          <template v-if="bootIntroAutoPlayed">本次插件启动已自动播放过；想重看请点「预览片头」。</template>
          <template v-else>每次插件启动后首次打开设置页自动播一次；想重看随时点「预览片头」。</template>
          播放时点击 / 任意键跳过；系统减少动态效果时只关闭转场/扫描动画，视频仍播放。
        </p>
        <span class="boot-intro-actions">
          <button class="link-btn utils-btn utils-secondary" type="button"
                  @click="emit('open-system-animation-settings')">系统动画设置</button>
          <button class="link-btn utils-btn utils-secondary" type="button"
                  @click="emit('preview-boot-intro', cfg.bootIntroClean)">预览片头</button>
        </span>
      </div>
  </template>
</template>

<style scoped>
/* 设计令牌（--fg / --accent / --card-border / --track / --line / --fg-dim / --fg-faint 等）
   全部来自 main.css 的 :root；.field / .hint / .label / .num-text / utils 档位按钮 / .link-btn
   的样式也都在那里。本组件只留背景画廊、视频壁纸状态区、媒体预览与片头行自己的布局。 */

/* 背景画廊：九张卡片直接看效果，替代单个下拉 */
.bg-gallery {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(92px, 1fr));
  gap: 8px;
  margin-top: 6px;
}
.bg-card {
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: 6px;
  overflow: hidden;
  border: 1px solid var(--card-border);
  border-radius: 8px;
  background: var(--track);
  color: var(--fg);
  text-align: left;
  line-height: 1.2;
  cursor: pointer;
}
.bg-card:hover { border-color: var(--accent); }
.bg-card.is-active { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent) }
.bg-swatch {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 52px;
  overflow: hidden;
  border-radius: 5px;
  background-color: #0A1020;
}
.bg-swatch img { width: 100%; height: 100%; object-fit: cover; }
.bg-swatch-off { background: linear-gradient(135deg, #0A1020, #05070D); }
.bg-swatch-deep {
  background:
    radial-gradient(80% 90% at 18% 12%, rgba(58, 123, 255, 0.5), transparent 62%),
    radial-gradient(80% 90% at 84% 88%, rgba(57, 255, 209, 0.18), transparent 60%),
    #05070D;
}
.bg-swatch-aurora {
  background:
    radial-gradient(90% 100% at 82% 0%, rgba(57, 255, 209, 0.4), transparent 60%),
    radial-gradient(90% 100% at 8% 100%, rgba(120, 80, 255, 0.45), transparent 62%),
    #05070D;
}
.bg-swatch-stars {
  background:
    radial-gradient(1px 1px at 18% 24%, #E8F1FF, transparent 55%),
    radial-gradient(1px 1px at 38% 68%, #39FFD1, transparent 55%),
    radial-gradient(1px 1px at 58% 34%, #E8F1FF, transparent 55%),
    radial-gradient(1px 1px at 76% 76%, #8FA8CC, transparent 55%),
    radial-gradient(1px 1px at 88% 28%, #39FFD1, transparent 55%),
    #05070D;
}
.bg-swatch-mist {
  background:
    radial-gradient(90% 80% at 20% 30%, rgba(138, 164, 230, 0.35), transparent 62%),
    radial-gradient(90% 80% at 80% 70%, rgba(57, 255, 209, 0.18), transparent 65%),
    linear-gradient(180deg, #142847, #05070D);
}
.bg-swatch-polar {
  background:
    linear-gradient(118deg, transparent 18%, rgba(57, 255, 209, 0.35) 34%, transparent 52%),
    linear-gradient(242deg, transparent 24%, rgba(120, 80, 255, 0.35) 46%, transparent 62%),
    #05070D;
}
.bg-swatch-warm {
  background:
    radial-gradient(90% 100% at 20% 18%, rgba(255, 170, 90, 0.45), transparent 65%),
    radial-gradient(90% 100% at 82% 82%, rgba(255, 110, 138, 0.32), transparent 62%),
    #05070D;
}
.bg-swatch-video {
  background:
    radial-gradient(80% 90% at 50% 40%, rgba(58, 123, 255, 0.32), transparent 65%),
    #05070D;
}
.bg-swatch-play { color: #B9E8E0; font-size: 14px; }
.bg-swatch-custom {
  border: 1px dashed var(--line);
  background: rgba(5, 7, 13, 0.6);
}
.bg-swatch-plus { color: var(--fg-faint); font-size: 18px; }
/* 浅色下缩略图换成同一氛围的淡彩版：否则「画廊预览是深色、切过去是浅色」，
   用户按缩略图选不到自己以为的效果（配色与 main.css 的浅色 ::before 同源） */
html:not(.dark) .bg-swatch { background-color: #F4F4F4; }
html:not(.dark) .bg-swatch-off { background: linear-gradient(135deg, #F7F8FB, #E9EBF0); }
html:not(.dark) .bg-swatch-deep {
  background:
    radial-gradient(80% 90% at 18% 12%, rgba(83, 107, 169, 0.32), transparent 62%),
    radial-gradient(80% 90% at 84% 88%, rgba(42, 170, 150, 0.22), transparent 60%),
    #F4F4F4;
}
html:not(.dark) .bg-swatch-aurora {
  background:
    radial-gradient(90% 100% at 82% 0%, rgba(42, 190, 170, 0.32), transparent 60%),
    radial-gradient(90% 100% at 8% 100%, rgba(130, 100, 220, 0.3), transparent 62%),
    #F4F4F4;
}
html:not(.dark) .bg-swatch-stars {
  background:
    radial-gradient(2px 2px at 18% 24%, rgba(31, 42, 68, 0.7), transparent 60%),
    radial-gradient(2px 2px at 38% 68%, rgba(28, 130, 112, 0.65), transparent 60%),
    radial-gradient(2px 2px at 58% 34%, rgba(31, 42, 68, 0.6), transparent 60%),
    radial-gradient(2px 2px at 76% 76%, rgba(83, 107, 169, 0.6), transparent 60%),
    radial-gradient(2px 2px at 88% 28%, rgba(28, 130, 112, 0.6), transparent 60%),
    #F4F4F4;
}
html:not(.dark) .bg-swatch-mist {
  background:
    radial-gradient(90% 80% at 20% 30%, rgba(138, 164, 230, 0.38), transparent 62%),
    radial-gradient(90% 80% at 80% 70%, rgba(120, 200, 190, 0.28), transparent 65%),
    linear-gradient(180deg, #EEF3FB, #F4F4F4);
}
html:not(.dark) .bg-swatch-polar {
  background:
    linear-gradient(118deg, transparent 18%, rgba(42, 170, 150, 0.3) 34%, transparent 52%),
    linear-gradient(242deg, transparent 24%, rgba(130, 100, 220, 0.28) 46%, transparent 62%),
    #F4F4F4;
}
html:not(.dark) .bg-swatch-warm {
  background:
    radial-gradient(90% 100% at 20% 18%, rgba(255, 170, 90, 0.4), transparent 65%),
    radial-gradient(90% 100% at 82% 82%, rgba(255, 110, 138, 0.28), transparent 62%),
    #F4F4F4;
}
html:not(.dark) .bg-swatch-video {
  background:
    radial-gradient(80% 90% at 50% 40%, rgba(83, 107, 169, 0.3), transparent 65%),
    #F4F4F4;
}
html:not(.dark) .bg-swatch-play { color: #3A5B8F; }
html:not(.dark) .bg-swatch-custom { background: rgba(244, 244, 244, 0.85); }
.bg-card-name { overflow: hidden; font-size: 12px; white-space: nowrap; text-overflow: ellipsis; }
.bg-card-note { overflow: hidden; font-size: 10px; color: var(--fg-faint); white-space: nowrap; text-overflow: ellipsis; }

/* 视频壁纸的状态区：下载按钮 / 重新下载 / 删除 + 许可署名，跟在「背景氛围」画廊后 */
.bg-video-box {
  margin: 8px 0 4px;
  padding: 10px 12px;
  border: 1px solid var(--card-border);
  border-radius: 8px;
  background: var(--track);
}
.bg-video-box .hint { margin: 0 0 8px }
.bg-video-actions {
  display: flex;
  flex-wrap: wrap;
  gap: 8px;
  margin-bottom: 8px;
}
.bg-video-play-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}
.bg-video-play-row .hint { flex: 1 1 auto; margin: 0 }

/* 背景媒体预览：缩略图 + 类型/体积 + 管理入口 */
.bg-media-preview {
  display: flex;
  align-items: center;
  gap: 10px;
  margin: 8px 0;
  padding: 8px;
  border: 1px solid var(--card-border);
  border-radius: 8px;
  background: var(--track);
}
.bg-media-preview img,
.bg-media-preview-kind {
  display: flex;
  align-items: center;
  justify-content: center;
  flex: 0 0 auto;
  width: 96px;
  height: 54px;
  overflow: hidden;
  border-radius: 6px;
  object-fit: cover;
  background: rgba(0, 0, 0, 0.2);
  color: var(--fg-dim);
  font-size: 11px;
}
.bg-media-preview-meta {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--fg-faint);
  font-size: 11px;
}
/* 背景滑杆预设 */
.bg-presets {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin: 4px 0 8px;
}
.bg-tune {
  margin: 8px 0 12px;
}
/* 视频播放中：只留一行紧凑的重播入口 */
.bg-video-replay-row {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 8px;
  margin: 6px 0 0;
}
.bg-video-replay-row .hint {
  margin: 0;
  font-size: 11px;
}
.bg-video-credit {
  margin: 8px 0 0;
  font-size: 11px;
  opacity: 0.8;
}
.bg-video-credit a {
  color: var(--accent);
}
/* 启动片头：说明文字与「预览片头」按钮同一行，按钮在右侧 */
.boot-intro-row {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 8px;
  margin: 4px 0 12px;
}
.boot-intro-row .hint {
  flex: 1 1 auto;
  margin: 0;
}
.boot-intro-actions {
  display: flex;
  flex: 0 0 auto;
  gap: 8px;
  margin-left: auto;
}
.boot-intro-actions .link-btn {
  white-space: nowrap;
}
</style>

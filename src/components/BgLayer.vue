<script lang="ts" setup>
// 设置页背景层：内置「未至之境」视频 + 用户导入的媒体（图片 / 视频）。
// 抽成组件是为了不让 App.vue 继续膨胀（体积棘轮），DOM 结构与抽离前一致：
// 两个绝对定位层是 .page 的直接子元素，层叠顺序与命中禁用都由 app.css 里原有类名保证。
// 父级只通过 expose 拿三样东西：当前背景 URL（给启动片头复用）、播放态/类型/错误（给外观卡），
// 以及播放 / 暂停 / 自动调遮罩 / 资产变化后的重读方法。
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { CSSProperties } from 'vue'
import type { WhaleServices } from '../types/services'

const props = defineProps<{
  // 背景配置只在父级 cfg 里，这里按需取用，避免把整份配置下发
  cfg: Record<string, any>
  services: Partial<WhaleServices>
}>()

const bgVideoEl = ref<HTMLVideoElement | null>(null)
const bgVideoUrl = ref('')
const bgReduceMotion = typeof window !== 'undefined' && window.matchMedia
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : null
const bgVideoPaused = ref(true)
const bgVideoReduced = ref(bgReduceMotion ? bgReduceMotion.matches === true : false)
const bgVideoError = ref('')
let bgVideoLoading = false
let bgVideoSeq = 0
// 选中视频背景即视为用户明确要动态；减少动态效果只影响启动片头
let bgVideoWantPlay = false
// 自定义背景（media 库）：图片 / 视频；与内置视频共用遮罩/模糊/亮度与播放兜底
const bgCustomEl = ref<HTMLVideoElement | null>(null)
const bgCustomImgEl = ref<HTMLImageElement | null>(null)
const bgCustomUrl = ref('')
const bgCustomKind = ref<'image' | 'video'>('image')
const bgCustomPaused = ref(false)
const bgCustomError = ref('')
let bgCustomLoading = false
let bgCustomSeq = 0
let bgCustomWantPlay = false
// 当前已挂载的媒体 id：切换「用作背景」时 url 还在，不能靠 url 是否为空判断要不要重载
let bgCustomId = ''
// 只有媒体真的挂上后才让 body 透明、露出画面；未下载 / 读取失败时保留深海底色与淡光晕
watch([bgVideoUrl, bgCustomUrl], ([v, c]) => {
  document.documentElement.classList.toggle('bg-media-on', !!v || !!c)
})

function bgVideoWanted() {
  return props.cfg.bgMode === 'video'
}
function bgCustomWanted() {
  return props.cfg.bgMode === 'custom' && !!props.cfg.bgMediaId
}
function releaseBgVideo() {
  bgVideoSeq++
  bgVideoLoading = false
  bgVideoWantPlay = false
  bgVideoPaused.value = true
  bgVideoError.value = ''
  if (bgVideoUrl.value) {
    try { URL.revokeObjectURL(bgVideoUrl.value) } catch (err) {}
    bgVideoUrl.value = ''
  }
}
// 宿主回的是 base64 data URL（见 lib/bg-video.js#readData、lib/media.js#data）。
// 直接解码成 Blob，不走 fetch(data:)：设置页没有 CSP，但少一条异步链路、
// 也少一次字符串驻留。MIME 从 data URL 里取，图片/视频共用。
function dataUrlToBlob(dataUrl: string): Blob {
  const comma = dataUrl.indexOf(',')
  const meta = comma >= 0 ? dataUrl.slice(0, comma) : ''
  const m = /^data:([^;,]+);base64$/i.exec(meta)
  if (comma < 0 || !m) throw new Error('媒体数据格式不对')
  const bin = atob(dataUrl.slice(comma + 1))
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  return new Blob([bytes], { type: m[1] })
}
function bgVideoErrorText(err: any) {
  const name = String((err && err.name) || '')
  if (name === 'NotSupportedError') return '浏览器不支持这个视频编码'
  if (name === 'NotAllowedError') return '浏览器拦截了自动播放，点按钮重试'
  return '视频播放失败' + (err && err.message ? '：' + err.message : '')
}
function syncBgVideo() {
  if (!bgVideoWanted()) { releaseBgVideo(); return }
  if (bgVideoUrl.value || bgVideoLoading) return
  const seq = ++bgVideoSeq
  bgVideoLoading = true
  bgVideoError.value = ''
  try {
    const r = props.services.bgVideoData?.()
    if (!r || !r.ok || !r.dataUrl) return
    const url = URL.createObjectURL(dataUrlToBlob(r.dataUrl))
    // 读盘 / 解码期间用户可能已切走：序号变了就不再挂 blob，避免留下永远不会被释放的 URL
    if (seq !== bgVideoSeq || !bgVideoWanted()) {
      try { URL.revokeObjectURL(url) } catch (err) {}
      return
    }
    bgVideoUrl.value = url
    // 用户选了视频背景 = 明确要动态：打开即尝试播放，减少动态效果只影响片头
    bgVideoWantPlay = true
  } catch (err) {
    // 读不到视频不阻断设置页：CSS 的深海底色仍是完整可用的回退
  } finally {
    if (seq === bgVideoSeq) bgVideoLoading = false
  }
}
function syncBgVideoSoon() {
  window.requestAnimationFrame(() => { syncBgVideo() })
}
function playBgVideo() {
  const v = bgVideoEl.value
  bgVideoWantPlay = true
  bgVideoError.value = ''
  if (!v) return
  try {
    v.muted = true
    v.defaultMuted = true
    // 已在播放时再点「重新播放」从头开始，避免用户以为按钮没反应
    if (!v.paused) v.currentTime = 0
    const p = v.play?.()
    if (p && typeof p.catch === 'function') p.catch((err) => { bgVideoError.value = bgVideoErrorText(err) })
  } catch (err: any) {
    bgVideoError.value = bgVideoErrorText(err)
  }
}
function applyBgVideoMotion() {
  const v = bgVideoEl.value
  if (!v) return
  v.muted = true
  v.defaultMuted = true
  if (bgReduceMotion?.matches && !bgVideoWantPlay) {
    try { v.pause() } catch (err) {}
    return
  }
  try {
    const p = v.play?.()
    if (p && typeof p.catch === 'function') p.catch((err) => { bgVideoError.value = bgVideoErrorText(err) })
  } catch (err: any) {
    bgVideoError.value = bgVideoErrorText(err)
  }
}
function onBgVideoMotionChange() {
  bgVideoReduced.value = bgReduceMotion ? bgReduceMotion.matches === true : false
  applyBgVideoMotion()
  applyBgCustomMotion()
}
// 自动播放被浏览器策略拦下时，用户在页面上的第一次点击/按键就是一次合法交互：
// 顺势把当前背景视频接上（暂停或报错时才补一次，避免每次点击都从头重播）。
function onBgMediaGesture() {
  if (props.cfg.bgMode === 'custom') {
    const v = bgCustomEl.value
    if (bgCustomKind.value === 'video' && v && (v.paused || bgCustomError.value)) playBgCustom()
    return
  }
  const v = bgVideoEl.value
  if (v && (v.paused || bgVideoError.value)) playBgVideo()
}
// 配置里的 bgMode / uiMode 变化后同步视频层：切走要立刻释放，切进来等首帧后再读盘。
// 首次 applyConfig 也走这里，避免把 1.8MB 读取挤进设置页首帧。
// 下载 / 删除完成后由外观卡通知：重新读一次宿主缓存（删除时 release 掉旧 blob）
function onBgVideoUpdated() {
  releaseBgVideo()
  if (bgVideoWanted()) syncBgVideo()
}

// —— 自定义背景（media 库） ——
// 图片/视频共用同一个 blob 层；视频沿用内置视频的自动播放与显式播放兜底。
function releaseBgCustom() {
  bgCustomSeq++
  bgCustomLoading = false
  bgCustomWantPlay = false
  bgCustomPaused.value = false
  bgCustomError.value = ''
  bgCustomId = ''
  // 媒体已卸载，类型回到图片：否则清空 bgMediaId 后设置页还残留「播放 / 暂停视频」一行
  bgCustomKind.value = 'image'
  if (bgCustomUrl.value) {
    try { URL.revokeObjectURL(bgCustomUrl.value) } catch (err) {}
    bgCustomUrl.value = ''
  }
}
function syncBgCustom() {
  if (!bgCustomWanted()) { releaseBgCustom(); return }
  if (bgCustomUrl.value || bgCustomLoading) return
  const seq = ++bgCustomSeq
  bgCustomLoading = true
  bgCustomError.value = ''
  try {
    const r = props.services.mediaData?.(props.cfg.bgMediaId)
    if (!r || !r.ok || !r.dataUrl) return
    const url = URL.createObjectURL(dataUrlToBlob(r.dataUrl))
    if (seq !== bgCustomSeq || !bgCustomWanted()) {
      try { URL.revokeObjectURL(url) } catch (err) {}
      return
    }
    // 以 data URL 的 MIME 兜底判断类型：宿主元信息缺失时也不会把视频当图片
    const isVideo = r.type === 'video' || /^data:video\//i.test(r.dataUrl)
    bgCustomKind.value = isVideo ? 'video' : 'image'
    bgCustomPaused.value = isVideo
    bgCustomUrl.value = url
    bgCustomId = props.cfg.bgMediaId
    bgCustomWantPlay = isVideo
  } catch (err) {
    // 读不到媒体不阻断设置页：深海底色回退
  } finally {
    if (seq === bgCustomSeq) bgCustomLoading = false
  }
}
function syncBgCustomSoon() {
  window.requestAnimationFrame(() => { syncBgCustom() })
}
function playBgCustom() {
  const v = bgCustomEl.value
  bgCustomWantPlay = true
  bgCustomError.value = ''
  if (!v) return
  try {
    v.muted = true
    v.defaultMuted = true
    if (!v.paused) v.currentTime = 0
    const p = v.play?.()
    if (p && typeof p.catch === 'function') p.catch((err) => { bgCustomError.value = bgVideoErrorText(err) })
  } catch (err: any) {
    bgCustomError.value = bgVideoErrorText(err)
  }
}
function applyBgCustomMotion() {
  const v = bgCustomEl.value
  if (!v) return
  v.muted = true
  v.defaultMuted = true
  if (bgReduceMotion?.matches && !bgCustomWantPlay) {
    try { v.pause() } catch (err) {}
    return
  }
  try {
    const p = v.play?.()
    if (p && typeof p.catch === 'function') p.catch((err) => { bgCustomError.value = bgVideoErrorText(err) })
  } catch (err: any) {
    bgCustomError.value = bgVideoErrorText(err)
  }
}
// 片头/背景共用的当前播放目标：给外观卡的「播放视频」按钮用
function playCurrentBgMedia() {
  if (props.cfg.bgMode === 'custom') playBgCustom()
  else playBgVideo()
}
function pauseCurrentBgMedia() {
  try {
    if (props.cfg.bgMode === 'custom') bgCustomEl.value?.pause()
    else bgVideoEl.value?.pause()
  } catch (err) {}
}
// 资产删除/媒体变化后由资源页通知：重新读一次宿主缓存（当前媒体被删时配置已由宿主回退）
function onMediaChanged() {
  if (props.cfg.bgMode === 'custom') {
    releaseBgCustom()
    if (bgCustomWanted()) syncBgCustom()
  }
}
// 智能适配：读当前背景首帧的平均亮度，给一个更稳的遮罩值（用户在滑杆上仍可微调）
function sampleBgLuminance(el: HTMLImageElement | HTMLVideoElement | null): number | null {
  if (!el) return null
  try {
    const w = 32
    const h = 18
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const ctx = c.getContext('2d')
    if (!ctx) return null
    const sw = el instanceof HTMLVideoElement ? el.videoWidth : el.naturalWidth
    const sh = el instanceof HTMLVideoElement ? el.videoHeight : el.naturalHeight
    if (!sw || !sh) return null
    ctx.drawImage(el, 0, 0, w, h)
    const data = ctx.getImageData(0, 0, w, h).data
    let sum = 0
    for (let i = 0; i < data.length; i += 4) {
      sum += 0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]
    }
    return sum / (data.length / 4) / 255
  } catch (err) { return null }
}
// 父级据此把调好的遮罩值写进配置
const emit = defineEmits<{ (e: 'tune', v: number): void }>()
function autoTuneBgMedia() {
  const el = props.cfg.bgMode === 'custom'
    ? (bgCustomKind.value === 'video' ? bgCustomEl.value : bgCustomImgEl.value)
    : bgVideoEl.value
  const lum = sampleBgLuminance(el)
  // 亮度越高越需要压暗；限制在 20%–65%，避免一键调成纯黑/纯透
  const scrim = lum === null ? 45 : Math.max(20, Math.min(65, Math.round((0.25 + lum * 0.4) * 100)))
  emit('tune', scrim)
}

// 配置变化后同步两层媒体：切走立刻释放，换了一张也要先释放旧的
watch([() => props.cfg.bgMode, () => props.cfg.uiMode], () => {
  if (!bgVideoWanted()) { releaseBgVideo(); return }
  if (!bgVideoUrl.value && !bgVideoLoading) syncBgVideoSoon()
})
watch([() => props.cfg.bgMode, () => props.cfg.bgMediaId, () => props.cfg.uiMode], () => {
  if (!bgCustomWanted()) { releaseBgCustom(); return }
  if (bgCustomId !== props.cfg.bgMediaId) { releaseBgCustom(); syncBgCustomSoon(); return }
  if (!bgCustomUrl.value && !bgCustomLoading) syncBgCustomSoon()
})

// 背景遮罩/模糊/亮度统一走 CSS 变量，图片与视频共用
const bgMediaStyle = () => ({
  '--bg-scrim': String((Number(props.cfg.bgScrim) || 45) / 100),
  '--bg-blur': `${Number(props.cfg.bgBlur) || 0}px`,
  '--bg-brightness': String((Number(props.cfg.bgBrightness) || 100) / 100),
  '--bg-vignette': String((Number(props.cfg.bgVignette) || 100) / 100),
})
// 自定义媒体的构图：cover/contain、焦点、缩放（内置视频保持自己的固定构图）
const bgCustomFrameStyle = (): CSSProperties => ({
  objectFit: props.cfg.bgFit === 'contain' ? 'contain' : 'cover',
  objectPosition: `${Math.max(0, Math.min(100, Number(props.cfg.bgFocusX) || 50))}% ${Math.max(0, Math.min(100, Number(props.cfg.bgFocusY) || 50))}%`,
})
const bgCustomZoomStyle = () => ({
  '--bg-zoom': String(1.02 * (Math.max(100, Math.min(130, Number(props.cfg.bgZoom) || 100)) / 100)),
})

onMounted(() => {
  bgReduceMotion?.addEventListener?.('change', onBgVideoMotionChange)
  document.addEventListener('pointerdown', onBgMediaGesture, { passive: true })
  document.addEventListener('keydown', onBgMediaGesture)
  // 首次挂载后读一次：applyConfig 到达前配置可能已经是视频背景
  syncBgVideoSoon()
  syncBgCustomSoon()
})
onBeforeUnmount(() => {
  releaseBgVideo()
  releaseBgCustom()
  document.documentElement.classList.remove('bg-media-on')
  bgReduceMotion?.removeEventListener?.('change', onBgVideoMotionChange)
  document.removeEventListener('pointerdown', onBgMediaGesture)
  document.removeEventListener('keydown', onBgMediaGesture)
})

defineExpose({
  // 片头复用的当前背景
  videoUrl: bgVideoUrl,
  customUrl: bgCustomUrl,
  customKind: bgCustomKind,
  // 外观卡要的播放态
  paused: bgVideoPaused,
  customPaused: bgCustomPaused,
  error: bgVideoError,
  customError: bgCustomError,
  reduced: bgVideoReduced,
  onBgVideoUpdated,
  onMediaChanged,
  playCurrentBgMedia,
  pauseCurrentBgMedia,
  autoTuneBgMedia,
})
</script>

<template>
  <!-- 内置视频壁纸：仅设置页，深浅色 / 未至之境都可用；层在内容之下并禁用命中。
       素材 CC BY-NC-SA 4.0（stushansusu），由设置页按需下载，不随包分发。 -->
  <div v-if="bgVideoUrl" class="bg-video-layer" :style="bgMediaStyle()" aria-hidden="true">
    <video ref="bgVideoEl" class="bg-video-el" :src="bgVideoUrl" muted loop autoplay playsinline
           preload="auto" disablepictureinpicture @loadeddata="applyBgVideoMotion"
           @error="bgVideoError = '视频文件无法解码'"
           @play="bgVideoPaused = false" @playing="bgVideoPaused = false" @pause="bgVideoPaused = true"></video>
    <div class="bg-video-veil"></div>
    <div class="bg-video-scrim"></div>
  </div>
  <!-- 用户导入的背景媒体（图片 / 视频），与内置视频共用遮罩、模糊、亮度 -->
  <div v-if="bgCustomUrl" class="bg-custom-layer" :style="[bgMediaStyle(), bgCustomZoomStyle()]" aria-hidden="true">
    <video v-if="bgCustomKind === 'video'" ref="bgCustomEl" class="bg-custom-el" :src="bgCustomUrl"
           :style="bgCustomFrameStyle()"
           muted loop autoplay playsinline preload="auto" disablepictureinpicture
           @loadeddata="applyBgCustomMotion" @error="bgCustomError = '视频文件无法解码'"
           @play="bgCustomPaused = false"
           @playing="bgCustomPaused = false" @pause="bgCustomPaused = true"></video>
    <img v-else ref="bgCustomImgEl" class="bg-custom-el" :src="bgCustomUrl" :style="bgCustomFrameStyle()" alt="" />
    <div class="bg-custom-veil"></div>
    <div class="bg-custom-scrim"></div>
  </div>
</template>

// 设置页启动片头（可选，默认关闭）：状态与「取素材 → 挂载 → 退场 → 收尾」闭环。
// 从 App.vue 抽出（P2 设置页去枢纽化）：这一域自带完整的生命周期，
// 与音效 / 形象 / 气泡图等素材状态互不相交，唯一外部触点是「背景层实例」（跟随当前背景取视频 URL）
// 与「宿主服务」（进程内消费标记 / 取内置视频 / 取自定义媒体），两者都由调用方注入。
//
// 触发：每次插件进程启动后首次打开设置页；由宿主 bootIntroConsume 做进程内消费，
// 设置窗关闭重开不会重播，插件重启才会。素材优先复用未至之境视频，没有则播轻量 CSS HUD。
import { ref } from 'vue'
import type { WhaleServices } from '../types/services'

// 宿主回的是 base64 data URL（见 lib/bg-video.js#readData、lib/media.js#data）。
// 直接解码成 Blob，不走 fetch(data:)：少一条异步链路，也少一次字符串驻留。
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

// 背景层实例只用到这三样（BgLayer.vue 经 defineExpose 暴露），单独声明以避开与组件文件的循环引用
export type BgLayerLike = {
  videoUrl?: string
  customKind?: string
  customUrl?: string
} | null

export function useBootIntro(opts: {
  // cfg 在父级声明得比本域晚（下方才 `const cfg = ref(...)`），直接传对象会撞 TDZ，
  // 故与 services / bgLayerRef 一样走 getter：只在函数体里取值，setup 期不碰
  cfg: () => any
  services: () => Partial<WhaleServices>
  bgLayerRef: () => BgLayerLike
  // 纯净片头开关要本地立即生效再落库（否则点「预览片头」时 cfg 还没回填，页面不会隐藏）
  patchCfg: (p: Record<string, unknown>) => void
}) {
  const bootIntroOpen = ref(false)
  const bootIntroAutoPlayed = ref(false)
  const bootIntroVideoUrl = ref('')
  // 视频 URL 是不是本域自己 createObjectURL 出来的：只有自己造的要 revoke，
  // 复用背景层的 URL 去 revoke 会把背景层正在放的视频一起弄死
  let bootIntroOwnsUrl = false

  function loadBootIntroVideo() {
    const source = opts.cfg().bootIntroSource === 'media' || opts.cfg().bootIntroSource === 'css' ? opts.cfg().bootIntroSource : 'auto'
    if (source === 'css') return
    if (source === 'media') { loadBootIntroMedia(opts.cfg().bootIntroMediaId); return }
    // auto：跟随当前背景；背景不是视频就退回 CSS HUD
    if (opts.cfg().bgMode === 'video') {
      const url = opts.bgLayerRef()?.videoUrl
      if (url) { bootIntroVideoUrl.value = url; bootIntroOwnsUrl = false; return }
      loadBootIntroBuiltin()
      return
    }
    if (opts.cfg().bgMode === 'custom') {
      const bg = opts.bgLayerRef()
      if (bg?.customKind === 'video' && bg.customUrl) {
        bootIntroVideoUrl.value = bg.customUrl
        bootIntroOwnsUrl = false
        return
      }
      loadBootIntroMedia(opts.cfg().bgMediaId)
    }
  }
  function loadBootIntroBuiltin() {
    try {
      const r = opts.services().bgVideoData?.()
      if (r && r.ok && r.dataUrl) {
        bootIntroVideoUrl.value = URL.createObjectURL(dataUrlToBlob(r.dataUrl))
        bootIntroOwnsUrl = true
      }
    } catch (err) { /* 没视频就走 CSS 片头 */ }
  }
  function loadBootIntroMedia(id: string) {
    if (!id) return
    try {
      const r = opts.services().mediaData?.(id)
      if (r && r.ok && r.type === 'video' && r.dataUrl) {
        bootIntroVideoUrl.value = URL.createObjectURL(dataUrlToBlob(r.dataUrl))
        bootIntroOwnsUrl = true
      }
    } catch (err) { /* 没视频就走 CSS 片头 */ }
  }
  // 片头期间是否隐藏设置页：index.html 首帧会先加 boot-intro-pending，
  // App 确认这次真的播后才切到 boot-intro-clean；不播 / 播完 / 跳过时两处都清掉。
  function bootIntroRevealPage() {
    document.documentElement.classList.remove('boot-intro-pending', 'boot-intro-clean')
  }
  function bootIntroCleanPage(clean: boolean = opts.cfg().bootIntroClean) {
    if (clean) document.documentElement.classList.add('boot-intro-clean')
    document.documentElement.classList.remove('boot-intro-pending')
  }
  function maybePlayBootIntro() {
    if (bootIntroOpen.value || !opts.cfg().bootIntroOn) { bootIntroRevealPage(); return }
    // 片头是用户显式开启的功能：减少动态效果只关闭转场/CSS 扫描动画，不再把整个片头跳过
    let ok = false
    try { ok = opts.services().bootIntroConsume?.() === true } catch (err) { ok = false }
    if (!ok) { bootIntroRevealPage(); return }
    bootIntroAutoPlayed.value = true
    bootIntroCleanPage()
    loadBootIntroVideo()
    bootIntroOpen.value = true
  }
  function playBootIntroPreview(clean: boolean = opts.cfg().bootIntroClean) {
    if (bootIntroOpen.value) return
    bootIntroCleanPage(clean)
    loadBootIntroVideo()
    bootIntroOpen.value = true
  }
  // 片头开始退场时先让设置页回来，避免退场那 200–460ms 露出纯黑底
  function onBootIntroClosing() {
    bootIntroRevealPage()
  }
  function finishBootIntro() {
    bootIntroOpen.value = false
    bootIntroRevealPage()
    if (bootIntroOwnsUrl && bootIntroVideoUrl.value) {
      try { URL.revokeObjectURL(bootIntroVideoUrl.value) } catch (err) {}
    }
    bootIntroVideoUrl.value = ''
    bootIntroOwnsUrl = false
  }
  // 纯净片头开关：本地立即生效再落库，否则点「预览片头」时 cfg 还没回填，页面不会隐藏
  function onBootIntroCleanChange(on: boolean) {
    opts.cfg().bootIntroClean = on === true
    opts.patchCfg({ bootIntroClean: opts.cfg().bootIntroClean })
  }

  return {
    bootIntroOpen, bootIntroAutoPlayed, bootIntroVideoUrl,
    maybePlayBootIntro, playBootIntroPreview, onBootIntroClosing, finishBootIntro,
    onBootIntroCleanChange,
    // 首次运行引导要抢先：引导层优先时不播片头，但首帧挂上的 boot-intro-pending 仍得清掉，
    // 否则设置页一直藏着、只看见引导弹层。父级只剩这一个用途，故单独开个语义明确的名字
    revealBootIntroPendingPage: bootIntroRevealPage,
  }
}

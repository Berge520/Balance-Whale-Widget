/*
 * 设置页的「视觉主题」域：深浅色合成、背景氛围类、以及两者的本地即时应用。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这里的东西只碰 DOM 根节点（html.dark / html.fantasy / html.bg-*）与 cfg 的几个字段，
 * 与「挂件外观」卡的 UI 无关 —— 卡里只管改值，真正生效靠本域。
 *
 * 外部触点全部注入：域内不反向引用 App.vue；uTools 全局对象直接用（渲染进程可用）。
 * ⚠️ 构造点必须在 cfg 声明之后：applyUtoolsDark 读 cfg.uiMode，提前调用会撞 TDZ，
 *    整个 <script setup> 崩掉、设置页白屏（2026-10-03 踩过）。
 */
import { onUnmounted } from 'vue'

export function usePageTheme(opts: {
  cfg: any
  patchCfg: (p: Record<string, any>) => unknown
}) {
  const cfg = opts.cfg

  // 平台判定：仅用于 dev Tab 里那几处 Windows 专属文案（Hyper-V 端口段 / UAC 提权）。
  // 宿主 preload 不往页面透传平台，uTools 在渲染进程直接可用（本文件已有 utools.dbStorage 用法）。
  // 取不到时按非 Windows 处理：这些文案只在 Windows 才成立，宁可不显示也不误导。
  const IS_WIN = (() => { try { return utools.isWindows() } catch (err) { return false } })()

  // 深浅色判定：生效值 = uiMode 合成（auto 取 uTools 实际值，手动 light/dark 直接用偏好；
  // fantasy「未至之境」恒为暗色，另挂 fantasy 类供主题令牌覆写）。
  // uTools 实际值来自 utools.isDarkColors()，不跟系统 —— main.css 的 html.dark 系列规则是消费端。
  // uTools 没有主题变更事件/API，只能轮询；isDarkColors 是同步布尔读，开销可忽略。
  // 轮询间隔取 1s：auto 模式下 uTools 主题切换后最迟 1s 跟上，体感即时。
  function applyUtoolsDark() {
    let utoolsDark = false
    try { utoolsDark = !!utools.isDarkColors() } catch (err) { /* 非 uTools 环境按浅色 */ }
    const fantasy = cfg.uiMode === 'fantasy'
    const dark = fantasy || (cfg.uiMode === 'auto' ? utoolsDark : cfg.uiMode === 'dark')
    document.documentElement.classList.toggle('dark', dark)
    document.documentElement.classList.toggle('fantasy', fantasy)
  }
  // 背景氛围：deep / aurora 是纯 CSS，video 是内置视频，custom 是用户导入的图片/视频；
  // 都只加类，实际显示条件与配色在 main.css 的 html.dark.bg-* / html:not(.dark).bg-* 里。
  function applyBg() {
    const modes = ['deep', 'aurora', 'stars', 'mist', 'polar', 'warm', 'video', 'custom']
    const mode = modes.includes(cfg.bgMode) ? cfg.bgMode : 'off'
    for (const m of modes) document.documentElement.classList.toggle('bg-' + m, mode === m)
  }
  // 下拉改动：本地立即应用一次再落库 —— 等下一轮轮询或配置回推才变化，会让人以为没生效
  function onUiModeChange(mode: string) {
    cfg.uiMode = mode === 'light' || mode === 'dark' || mode === 'fantasy' ? mode : 'auto'
    applyUtoolsDark()
    opts.patchCfg({ uiMode: cfg.uiMode })
  }
  // 背景调节滑杆：本地先应用再落库，拖动时画面立即跟手（不等宿主配置回推）
  function onBgTune(p: {
    bgScrim?: number; bgBlur?: number; bgBrightness?: number; bgVignette?: number
    bgFit?: 'cover' | 'contain'; bgFocusX?: number; bgFocusY?: number; bgZoom?: number
  }) {
    if (p.bgScrim !== undefined) cfg.bgScrim = Math.max(0, Math.min(80, Math.round(Number(p.bgScrim) || 0)))
    if (p.bgBlur !== undefined) cfg.bgBlur = Math.max(0, Math.min(20, Math.round(Number(p.bgBlur) || 0)))
    if (p.bgBrightness !== undefined) {
      cfg.bgBrightness = Math.max(50, Math.min(120, Math.round(Number(p.bgBrightness) || 100)))
    }
    if (p.bgVignette !== undefined) cfg.bgVignette = Math.max(0, Math.min(100, Math.round(Number(p.bgVignette) || 0)))
    if (p.bgFit !== undefined) cfg.bgFit = p.bgFit === 'contain' ? 'contain' : 'cover'
    if (p.bgFocusX !== undefined) cfg.bgFocusX = Math.max(0, Math.min(100, Math.round(Number(p.bgFocusX) || 0)))
    if (p.bgFocusY !== undefined) cfg.bgFocusY = Math.max(0, Math.min(100, Math.round(Number(p.bgFocusY) || 0)))
    if (p.bgZoom !== undefined) cfg.bgZoom = Math.max(100, Math.min(130, Math.round(Number(p.bgZoom) || 100)))
    opts.patchCfg(p)
  }

  // 隐藏时跳过这拍：看不到主题变化，而「切类 → 整页重算样式」有真实重排成本；恢复可见那拍立刻补上
  const darkPollTimer = window.setInterval(() => { if (document.visibilityState !== 'hidden') applyUtoolsDark() }, 1000)
  onUnmounted(() => { window.clearInterval(darkPollTimer) })

  return { IS_WIN, applyUtoolsDark, applyBg, onUiModeChange, onBgTune }
}

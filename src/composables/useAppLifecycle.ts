/*
 * 设置页的生命周期：挂载时的启动顺序（首帧只做轻量同步读，重活挪到 rAF 之后）与卸载清理。
 *
 * 为什么单独成文件：App.vue 有行数棘轮，这段七十余行且与模板无关，只依赖一批已就绪的函数 / ref。
 * 依赖全部由调用方注入（不反向 import App.vue，避免成环）。
 *
 * ⚠️ 顺序是刻意的，别随手重排：
 *   1. 首帧同步：applyConfig → 订阅 config/navigate → 校正挂件可见性 → 版本号 → 任务栏轮询；
 *   2. rAF 之后：账本 / 模型 / 素材 / 音效 / 形象（读盘 + base64 过 IPC，放首帧会白屏 2~3 秒）；
 *   3. 更新检查与首次引导最后（涉及网络 / 弹窗），引导优先于启动片头（两层全屏遮罩会抢焦点）。
 */
import { onMounted, onUnmounted } from 'vue'
import type { Ref } from 'vue'

export function useAppLifecycle(deps: {
  services: any
  applyConfig: (c: any) => void
  bootIntroAutoPlayed: Ref<boolean>
  // 卡片导航的统一入口（挂件菜单深链 + 设置页内跨卡链接）
  onBubbleNavigate: (target: string) => void
  widgetVisibleSync: () => void
  checkWidgetError: (silent?: boolean) => void
  loadVersion: () => void
  taskbarPolling: { start: () => void; stop: () => void }
  onWindowActive: () => void
  onSettingsKeydown: (e: KeyboardEvent) => void
  refreshHistory: () => void
  refreshTodayModels: () => void
  loadModelTemplates: () => void
  reloadModels: () => void
  cfg: any
  refreshSounds: () => void
  refreshBubbles: () => void
  refreshSkin: () => void
  doCheckUpdate: (manual: boolean) => void
  revealBootIntroPendingPage: () => void
  guideReopen: Ref<boolean>
  guideSaved: Ref<boolean>
  showGuide: Ref<boolean>
  maybePlayBootIntro: () => void
  stopCodexTick: () => void
  finishBootIntro: () => void
  // 宿主 API 缺失时的可见提示文案（空串 = 正常）。判据与文案在 utils/host-services.ts
  hostMissingTip: string
  // 提示写进「挂件窗口」卡的共用消息槽
  widgetFlash: { msg: string; err: boolean }
}) {
  // 宿主推送的配置变更订阅（挂件菜单改设置时，让本页开关同步）
  let unsubConfig: (() => void) | undefined
  // 卡片导航的订阅（见 onBubbleNavigate 的注释：订阅必须留在常驻层，卡片是 v-if 的）
  let unsubNavigate: (() => void) | undefined

  onMounted(() => {
    try {
      // ── 首帧关键路径：只做「轻量、必现」的同步读取 ──
      // 这些要么是纯内存读（配置/凭据/版本），要么决定首屏骨架（开关状态），必须同步拿。
      deps.applyConfig(deps.services.getConfig?.())
      try { deps.bootIntroAutoPlayed.value = deps.services.bootIntroHasPlayed?.() === true } catch (err) {}
      // 挂件菜单勾选/取消 → 宿主广播 → 刷新本页开关
      unsubConfig = deps.services.onConfigChange?.(deps.applyConfig)
      // 挂件菜单「气泡设置」→ 切到「外观」Tab 的按压气泡卡（宿主 emitNavigate，见 onBubbleNavigate）
      unsubNavigate = deps.services.onNavigate?.(deps.onBubbleNavigate)
      // 凭据只读脱敏视图（存过没 / 末四位）不在这里读：它随凭据卡迁进 CredentialsView.vue，
      // 由组件挂载时自己问宿主（挂载即读，切回「数据」Tab 重新挂载时会再读一次）
      // SMTP 凭据不在这里读：它已下沉到 NotifyView 内的 MailSettings.vue 自己 onMounted 读
      deps.widgetVisibleSync() // 此刻挂件窗口可能还没被宿主创建，靠轮询校正
      deps.checkWidgetError(true)
      deps.loadVersion()
      // dsh 状态不在挂载时轮询：等切到「开发者」Tab 再启（见 App 里 watch(activeTab)）；
      // 任务栏状态所有 Tab 都可能看，保持常轮
      deps.taskbarPolling.start()
      // GitHub 加速（hosts 实际状态）不在这里预读：它已抽到 AccelView，
      // 由该组件在切到帮助 Tab 时自行刷新，父级无需代劳
    } catch (err) {}
    window.addEventListener('focus', deps.onWindowActive)
    document.addEventListener('visibilitychange', deps.onWindowActive)
    // 设置页导航快捷键（Ctrl+1..7 / Ctrl+K / Alt+←→），弹层打开时自动让位
    window.addEventListener('keydown', deps.onSettingsKeydown)
    // ── 非关键路径：延后到首帧之后 ──
    // 原先 refreshSkin/refreshBubbles/refreshSounds/refreshHistory 等直接在 onMounted 里同步跑，
    // 但它们是同步 IPC，且 refreshSkin → getSkinData/listSkins、refreshBubbles → listBubbles
    // 会把每张形象/气泡图**读成 base64 data URL**（单张几百 KB、base64 再涨 33%，多张即数 MB）。
    // onMounted 处于首帧渲染路径上，于是「读图 + base64 + IPC 往返」的总耗时直接变成白屏
    // 2~3 秒（冷启动最慢）。这里把重活挪到 rAF 之后：Vue 先把界面渲出来，再在空档里补数据 ——
    // 只改执行时机，不改任何数据逻辑与渲染结果。
    requestAnimationFrame(() => {
      try {
        deps.refreshHistory()
        deps.refreshTodayModels()
        deps.loadModelTemplates()
        deps.reloadModels()
        // 极简：气泡 / 音效卡片都已隐藏、开关被宿主强制关，这两轮预读（读盘 + base64 过 IPC）纯白耗
        if (deps.cfg.liteMode !== true) { deps.refreshSounds(); deps.refreshBubbles() }
        deps.refreshSkin()
      } catch (err) {}
      // 更新检查与首次引导也一并后置：它们都涉及网络/弹窗，不能挡住首屏
      try { if (deps.cfg.updateCheckOn) deps.doCheckUpdate(false) } catch (err) {}
      // 首次运行引导：放在最后弹，避免与前面的初始化抢渲染。
      // 判据在宿主侧（guideDone 未置位 + 没填 API Key），老用户升级上来不会被打扰。
      // 引导弹层优先：首启不叠启动片头，避免两层全屏遮罩互相抢焦点。
      let firstRun = false
      try { firstRun = deps.services.needFirstRunGuide?.() === true } catch (err) {}
      if (firstRun) {
        // 首次引导优先：首帧可能已按「纯净片头」把设置页藏了，先放出来再弹引导
        // （片头域没开播时也要清掉首帧的 boot-intro-pending，故走它的公开入口）
        deps.revealBootIntroPendingPage()
        deps.guideReopen.value = false
        deps.guideSaved.value = false
        deps.showGuide.value = true
      } else {
        deps.maybePlayBootIntro()
      }
      if (deps.hostMissingTip) {
        deps.widgetFlash.err = true
        deps.widgetFlash.msg = deps.hostMissingTip
      }
    })
  })

  onUnmounted(() => {
    try { unsubConfig?.() } catch (err) {}
    try { unsubNavigate?.() } catch (err) {}
    deps.stopCodexTick()
    deps.taskbarPolling.stop()
    window.removeEventListener('focus', deps.onWindowActive)
    document.removeEventListener('visibilitychange', deps.onWindowActive)
    window.removeEventListener('keydown', deps.onSettingsKeydown)
    deps.finishBootIntro()
  })
}

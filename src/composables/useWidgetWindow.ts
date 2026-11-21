/*
 * 设置页「挂件窗口」域的父级状态与动作。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 卡片本体在 views/WindowView.vue，但显隐 / 复位 / 错误查看都要调宿主，且
 * 显隐与计时运行态要和任务栏一起 2s 轮询（见 widgetVisibleSync 的注释），
 * 「使用帮助」卡的快捷键动作也写同一个 widgetFlash，故这一层留成一个域。
 *
 * 外部触点全部注入：域内不反向引用 App.vue。
 */
import { ref } from 'vue'
import { useFlash, type Flash } from './useFlash'

export function useWidgetWindow(opts: { services: () => any }) {
  const svc = opts.services

  const widgetVisible = ref(true)
  // 挂件页计时运行态（落库态 ∪ 页面回推），随 visible 一起 2s 轮询：试播时挂件页 timerActive() 会静默丢弃
  const widgetTimer = ref({ running: false, paused: false, finished: false })
  const widgetFlash: Flash = useFlash()
  // 挂件错误查看：errDetail 为宿主记录的最后一条创建/加载错误，空串表示无错误
  const errDetail = ref('')
  const errFlash: Flash = useFlash()

  function showWidget() {
    const r = svc().showWidget?.() || { ok: true }
    widgetVisible.value = true
    if (r && r.ok && !r.error) {
      widgetFlash.err = false
      // 打包版与开发版一致：均给出调试提示（日志两版都落盘）
      widgetFlash.msg = '挂件窗口已创建。若桌面看不到鲸鱼，请打开开发者工具（主窗右键→检查）查看 [whale][widget] 日志。'
    } else {
      widgetFlash.err = true
      widgetFlash.msg = '挂件创建失败：' + ((r && r.error) || '未知错误')
        + '（详见开发者工具控制台 [whale][widget] 日志）'
    }
    checkWidgetError(true)
  }
  function hideWidget() {
    svc().hideWidget?.()
    widgetVisible.value = false
    widgetFlash.msg = ''
  }
  // 复位挂件位置：宿主把锚点写回默认值（右下角）并立即重摆，用于换显示器/改分辨率后找回挂件
  function resetWidgetPos() {
    const r = svc().resetWidgetPosition?.()
    const ok = !!(r && r.ok)
    widgetFlash.err = !ok
    widgetFlash.msg = ok ? '挂件已回到默认位置（右下角）。' : ((r && r.error) || '复位失败：宿主接口不可用')
  }
  // 读取宿主记录的最后一条挂件创建失败原因；silent=true 时不显示「无错误」提示（用于自动检查）
  function checkWidgetError(silent = false) {
    if (!silent) {
      errFlash.msg = ''
      errFlash.err = false
    }
    try {
      const e = svc().getWidgetError?.()
      errDetail.value = e || ''
      if (!silent && !e) errFlash.msg = '当前没有记录到挂件错误。'
    } catch (err: any) {
      errDetail.value = ''
      if (!silent) {
        errFlash.err = true
        errFlash.msg = '读取失败：' + String(err?.message || err)
      }
    }
  }
  function copyWidgetError() {
    const ok = svc().copyText?.(errDetail.value)
    errFlash.err = !ok
    errFlash.msg = ok ? '错误信息已复制到剪贴板。' : '复制失败，请手动选中上方文本复制。'
  }
  // 显隐 / 计时运行态的轮询同步：
  //   挂件窗口由宿主 createBrowserWindow 创建，挂载那一刻往往还没建出来 —— 一次性读取会永久停在 false，
  //   按压气泡卡就会一直显示「挂件还没显示」、试播按钮永久灰掉（真机复现）。挂件也可能被
  //   全局快捷键 / 挂件菜单 / uTools 主窗隐藏等方式改变显隐，本页收不到任何通知。
  //   故与任务栏状态同频（2s）轮询，并在一键显示/隐藏时先乐观置位、由下一轮轮询校正。
  function widgetVisibleSync() {
    widgetVisible.value = svc().isWidgetVisible?.() !== false
    const ts = svc().getWidgetTimerState?.()
    widgetTimer.value = { running: ts?.running === true, paused: ts?.paused === true, finished: ts?.finished === true }
  }

  return {
    widgetVisible, widgetTimer, widgetFlash, errDetail, errFlash,
    showWidget, hideWidget, resetWidgetPos, checkWidgetError, copyWidgetError, widgetVisibleSync,
  }
}

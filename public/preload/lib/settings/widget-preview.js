/*
 * settings 域模块：挂件试播与全局快捷键（设置页「外观与形象」卡的外圈 / 配色试播、
 * 「按压气泡」试播，以及「使用帮助」里跳 uTools 全局功能绑快捷键）。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改。
 * 依赖只向上（constants / store / widget / widget-timer-state 叶子），域内顶层 require，无需注入。
 *
 * 七个方法：redirectHotKeySetting / getCmdHotKey / isWidgetVisible / bubblePreview /
 * ringPreview / themePreview / cmdPreview（`getWidgetTimerState` 是试播闸门的同源读口，
 * 依赖同一份读法，随本域一起搬）。
 *
 * 三条硬约定，搬文件时别丢：
 *   ① 「窗口存在 ≠ 可见」：hide() 之后 sendToWidget 仍回 true，不看 isVisible 就会「已发送」却没反应；
 *   ② 方法体内保留 `this.isWidgetVisible` / `this.cmdPreview` 的原样调用 —— 这几个字面量被
 *      test/offwork-render.test.mjs 当作契约钉住（口径与拆分前一致）。
 *   ③ 快捷键两个方法必须吞掉 utools 的异常（7.x 没有 getCmdHotKey），返回归一值，渲染层不用判 null。
 */
const { readTimer, normBubble } = require('../store')
const { getWindow, winAlive, sendToWidget } = require('../widget')
const { widgetTimerState } = require('../widget-timer-state') // 计时运行态（落库态 ∪ 页面回推）

module.exports = {
  // 跳转 uTools「全局功能」并为指令新增一条待绑定项（快捷键被删除后可用它重新添加）
  // 注意：每次调用都会新增一条待绑定项，uTools 无「只跳转不新增」的接口
  redirectHotKeySetting(cmdLabel) {
    try {
      utools.redirectHotKeySetting(String(cmdLabel || '显示/隐藏挂件'))
      return true
    } catch (err) {
      return false
    }
  },
  // 读取指令当前绑定的全局快捷键（uTools 8.0 新增 API；7.x 上不存在，一律回空串）。
  // 用途：设置页把「去 uTools 设置里绑一下」的说明升级成「当前绑定 Ctrl+Shift+A / 未检测到」，用户不必自己翻设置确认。
  // 返回值归一成字符串（'' = 取不到，渲染层不用判 null；**不等于没绑**）。
  getCmdHotKey(cmdLabel) {
    try {
      if (typeof utools.getCmdHotKey !== 'function') return ''
      const v = utools.getCmdHotKey(String(cmdLabel || '显示/隐藏挂件'))
      return typeof v === 'string' ? v : ''
    } catch (err) {
      return ''
    }
  },
  // 挂件此刻是否真的显示在屏幕上（供设置页判断「试播」等操作能否发出去）：窗口不存在 → 一定没显示；
  // 窗口存活但被 uTools 连带 hide() → 存在 ≠ 可见；探不到可见性时按「可见」处理
  isWidgetVisible() {
    if (!winAlive()) return false
    const w = getWindow()
    return w && typeof w.isVisible === 'function' ? !!w.isVisible() : true
  },
  getWidgetTimerState() { return widgetTimerState(readTimer()) }, // 落库态 ∪ 页面回推：设置页据此置灰试播
  // 按压气泡试播：把设置页当前编辑的队列整份发去真弹一次（载荷走 normBubble 归一化，与落库同口径）。
  // 未显示挂件 / 计时中 / 到点未处理一律 ok:false（挂件页会静默丢弃）；其余页面侧的拒绝（总开关关 / 气泡收起 /
  // 提醒占位）由页面经 whale:bubble-preview-reject 回执
  bubblePreview(payload) {
    const p = payload && typeof payload === 'object' ? payload : {}
    const items = normBubble({ items: p.items }).items // 空数组 / null 会被回填出厂默认，恒非空
    // 「存在 ≠ 可见」：hide 之后 sendToWidget 仍返回 true，用户会看到「已发送」却什么都没发生
    if (!this.isWidgetVisible()) return { ok: false, error: '挂件未显示，先在设置页显示挂件再试播' }
    const ts = widgetTimerState(readTimer())
    if (ts.finished) return { ok: false, error: '计时刚到点还没处理，先关掉到点气泡再试播' }
    if (ts.running || ts.paused) return { ok: false, error: '正在计时，先停掉计时再试播' }
    // 计时气泡不能顶（hideBubble 会 clearTimerDone，丢掉到点结论与休息动作条）；提醒 / 拖拽 / 旧试播一律让路
    if (ts.occupy === 'timer') return { ok: false, error: '计时气泡正显示着，先关掉再到回「按压气泡」试播' }
    const sent = sendToWidget('whale:bubble-preview', { items: items })
    return sent ? { ok: true } : { ok: false, error: '发送失败，挂件窗口可能正在重建或换画面，稍等再点' }
  },
  // theme-preview：在 ring-preview 基础上多带一个 theme（气泡配色 id），其余同口径
  ringPreview(p) { return this.cmdPreview({ cmd: 'ring-preview', ms: Math.round(Number(p && p.ms)) }) },
  themePreview(p) { return this.cmdPreview({ cmd: 'theme-preview', theme: String((p && p.theme) || ''), ms: Math.round(Number(p && p.ms)) }) },
  cmdPreview(p) {
    let visible = true
    try { visible = !!getWindow().isVisible() } catch (err) {} // 探不到按可见处理
    if (!visible) return { ok: false, error: '挂件未显示，先在设置页显示挂件再试' }
    return sendToWidget('whale:cmd', { cmd: p.cmd, payload: p }) ? { ok: true } : { ok: false, error: '发送失败' }
  },
}

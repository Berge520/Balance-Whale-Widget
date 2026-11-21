/*
 * settings 域模块：宿主信息与挂件窗口控制（设置页外壳 / 「挂件窗口」卡）。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改。
 * 依赖只向上（constants / store / widget 叶子），域内顶层 require，无需注入。
 *
 * 七键 + 一个只读状态：
 *   · 宿主信息：getVersion / isDev / getTaskbarState
 *   · 窗口控制：ensureWidget / showWidget / hideWidget / getWidgetError / resetWidgetPosition
 *
 * 三条硬约定：
 *   ① `isDev` 与 `log.js` 里恒为 true 的 `DEV` 是**两个口径**，别合一：
 *      这边问的是「uTools 是否开发模式」（决定设置页「调试工具」卡渲不渲染），
 *      那边问的是「要不要落盘日志」（v1.6.1 起打包版也落，便于用户取证）。
 *   ② 三个取数口一律吞异常回默认值：设置页首屏会无条件调 getTaskbarState，
 *      抛出去会让整张外壳白屏，比「状态未识别」严重得多。
 *   ③ `resetWidgetPosition` 必须看 `writeAnchor` 的返回值：写盘失败时位置只在本次会话有效，
 *      照样报「已复位」会让用户下次看到挂件飘回角落却不知为何。
 */
const { PLUGIN_VERSION } = require('../constants')
const { defaultAnchor, writeAnchor } = require('../store')
const {
  ensureWidget, destroyWidget, winAlive, getWidgetError,
  repositionFromAnchor, taskbarState,
} = require('../widget')

module.exports = {
  // 任务栏「当前」状态（设置页显示）：visible = 正在占位 / hidden = 已自动收起 / none = 未识别到
  getTaskbarState() {
    try { return taskbarState() } catch (err) { return { state: 'none', edge: '', thickness: 0 } }
  },
  // isDev：是否 uTools 开发模式（设置页据此决定「调试工具」卡是否渲染）。与 log.js 恒 true 的 DEV 是两个口径
  getVersion() { return PLUGIN_VERSION },
  isDev() { try { return !!utools.isDev() } catch (err) { return false } },
  ensureWidget() {
    ensureWidget()
    return { ok: winAlive(), error: getWidgetError() }
  },
  showWidget() {
    ensureWidget()
    return { ok: winAlive(), error: getWidgetError() }
  },
  // 把挂件位置复位到默认锚点（右下角、紧贴边缘）并立即重摆。
  // 换显示器 / 改分辨率 / 误拖到角落之后，靠它一键找回，不必手动拖拽。
  resetWidgetPosition() {
    // 锚点没写进去 = 这次复位只在本次会话有效，重建挂件或重启后又回到旧位置。
    // 以前不判返回值，界面照样报「已复位」，用户下次再看到挂件飘回角落就懵了
    const saved = writeAnchor(defaultAnchor())
    const ok = repositionFromAnchor()
    if (!ok) return { ok: false, error: '挂件窗口未显示，请先唤出挂件' }
    return { ok: true, error: saved ? '' : '位置已复位，但本地存储写入失败，重启后可能回到旧位置' }
  },
  getWidgetError() {
    return getWidgetError()
  },
  hideWidget() {
    destroyWidget()
    return true
  },
}

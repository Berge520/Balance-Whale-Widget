/**
 * IPC 路由 · 计时域（悬浮窗 → 宿主）。
 *
 * 从 ipc.js 拆出的第二块：计时状态落库、计时运行态回推、试播拒绝回执、到点通知。
 * 拆的理由是 ipc.js 撞了 700 行棘轮，而这一域的读写面很窄（store 的计时键 + notify + 运行态缓存）。
 *
 * 依赖方向：只向下 require，不反向 require ipc.js。
 */
const { ipcRenderer } = require('electron')
const { logErr } = require('./log')
const { readConfig, writeTimer, clearTimer } = require('./store')
const { notifyTimer } = require('./notify')
const { setWidgetTimerState } = require('./widget-timer-state')

function registerTimerIpc() {
  // 计时状态落库（页面在开始/停止/到点时上报；state 为 null 表示清除）
  ipcRenderer.on('whale:timer', (event, state) => {
    if (!state || typeof state !== 'object') { clearTimer(); return }
    writeTimer({
      mode: state.mode === 'up' || state.mode === 'down' || state.mode === 'at' ? state.mode : 'off',
      running: state.running === true,
      paused: state.paused === true,
      startAt: Number(state.startAt) || 0,
      endAt: Number(state.endAt) || 0,
      elapsed: Math.max(0, Number(state.elapsed) || 0),
      remain: Math.max(0, Number(state.remain) || 0),
      arg: typeof state.arg === 'string' ? state.arg : '',
      // 休息轮与番茄循环状态：必须一起存，否则重载后专注/休息判断会错乱
      isBreak: state.isBreak === true,
      back: isFinite(Number(state.back)) ? Math.max(0, Number(state.back)) : 0,
      cycle: isFinite(Number(state.cycle)) ? Math.max(0, Math.round(Number(state.cycle))) : 0,
      cycleDate: typeof state.cycleDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(state.cycleDate) ? state.cycleDate : '',
      // 「定时」模式的总跨度（毫秒）：环形进度条算比例要用，暂停/恢复后也不能丢
      span: isFinite(Number(state.span)) ? Math.max(0, Math.round(Number(state.span))) : 0,
      // 已记账 / 已通知两个幂等位必须落库：挂件隐藏期间由宿主看门狗（timer-watch）代发通知，
      // 它会写回 notified=true；不存这两个字段，重开挂件就会重复通知、重复记专注
      reported: state.reported === true,
      notified: state.notified === true,
    })
  })

  // 挂件计时运行态（仅内存，不落库）：页面每次状态变更回推一次，供设置页试播闸门使用。
  // 不能并进 whale:timer —— 那条在 timerPersistOn 关闭时根本不会发。
  ipcRenderer.on('whale:timer-state', (event, state) => { setWidgetTimerState(state) })

  // 试播拒绝回执：页面放不出时把原因转交设置页（设置窗没开就没订阅者，emit 内部会直接返回）
  ipcRenderer.on('whale:bubble-preview-reject', (event, msg) => {
    try { require('./settings').emitBubblePreviewReject(typeof msg === 'string' ? msg : '') } catch (e) { logErr('转交试播拒绝回执失败', e && e.message) }
  })

  // 计时到点通知：页面把这一轮的 timerNotifyOn / timerMailOn 一起带上来，
  // 宿主再叠渠道总开关（notifySystemOn / notifyMailOn）—— 漏判任一层都会让
  // 「计时到点系统通知」这个开关形同虚设。
  ipcRenderer.on('whale:timer-done', (event, data) => {
    const text = String((data && data.text) || '').slice(0, 200)
    if (!text) return
    notifyTimer(text, readConfig(), data && data.channels)
  })
}

module.exports = { registerTimerIpc }

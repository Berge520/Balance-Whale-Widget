/**
 * IPC 路由 · 待办与专注域（悬浮窗 → 宿主）。
 *
 * 从 ipc.js 拆出的第三块：待办轻操作、到点气泡回执、专注会话上报与记账。
 * 拆的理由是 ipc.js 撞了 700 行棘轮，而这一域是整份文件里最长的一段（含关键业务说明）。
 *
 * 依赖方向：只向下 require（store / focus / constants / api / widget），不反向 require ipc.js。
 * emitTodoChange / emitFocusChange 由 ipc.js 注入 —— 它们是「回推设置页」的广播口，
 * 在 ipc.js 里带着惰性 require settings 的逻辑，搬两份会分叉。
 */
const { ipcRenderer } = require('electron')
const { logErr } = require('./log')
const { notifyDaily } = require('./api')
const { readConfig, readTodo, writeTodo, readFocus, writeFocus, syncTodoRounds, todayKey } = require('./store')
const { appendSession, pruneFocus } = require('./focus')
const { FOCUS_KEEP_DAYS, TODO_MAX, TODO_TEXT_MAX } = require('./constants')
const { pushTodo, pushFocusStats, sendToWidget } = require('./widget')

/**
 * @param {{emitTodoChange?: Function, emitFocusChange?: Function}} deps
 *   emitTodoChange —— 待办变化回推设置页（挂件改完后设置页那份要跟着刷新）
 *   emitFocusChange —— 专注统计变化回推设置页
 */
function registerTodoIpc(deps) {
  const dep = deps || {}
  const emitTodoChange = dep.emitTodoChange || function () {}
  const emitFocusChange = dep.emitFocusChange || function () {}

  // 待办轻操作：挂件页能做的操作分两档 ——
  // 轻操作（勾选 / 设为专注 / 取消专注 / 新增 / 清已完成）在这里就地改；
  // 编辑类（改名 / 删除 / 到点提醒）转交 services 的同名方法，与设置页走同一条实现：
  // 删除要留 undo 快照、改提醒要重置两套幂等位，这些语义只该有一份，路由层不复制。
  // 与 whale:todo 的下行推送同名不同向：这里是子→父，父处理完再 pushTodo 回推权威状态。
  // 操作被拒（条目已不存在 / 清单已满 / 写失败）时也要回推一次：挂件已经按乐观状态重画，
  // 静默 return 会让它停在错误状态上，直到下一次无关操作把它顶掉。
  const TODO_OPS = ['add', 'clearDone', 'toggle', 'focus', 'unfocus', 'rename', 'remove', 'due', 'est', 'move']
  // 走 services 的编辑类操作：返回值由 services 自己写库并 pushTodo / emitTodoChange，
  // 这里只把成败回给页面（页面用它决定是否弹回编辑态）
  const TODO_VIA_SERVICES = { rename: 'todoRename', remove: 'todoRemove', due: 'todoSetDue', est: 'todoSetEst', move: 'todoMove' }
  // 编辑类操作在函数体内惰性 require（与 ipc.js 的 emitConfigChange 同款理由）：
  // 只有用户真的在挂件里改名 / 删除 / 设提醒时才把 services 拉进来
  function todoService() { return require('./settings') }

  ipcRenderer.on('whale:todo', (event, data) => {
    const op = String((data && data.op) || '')
    const id = String((data && data.id) || '')
    const resync = () => { pushTodo(); emitTodoChange() }
    if (TODO_OPS.indexOf(op) < 0) return
    // add / clearDone 不需要 id，其余操作必须有
    if (op !== 'add' && op !== 'clearDone' && !id) { resync(); return }
    if (TODO_VIA_SERVICES[op]) {
      let res = { ok: false }
      try {
        if (op === 'rename') res = todoService().todoRename(id, data && data.text)
        else if (op === 'remove') res = todoService().todoRemove(id)
        else if (op === 'est') res = todoService().todoSetEst(id, data && data.est)
        else if (op === 'move') res = todoService().todoMove(id, data && data.beforeId)
        else res = todoService().todoSetDue(id, data && data.remind)
      } catch (err) {
        logErr('[whale][todo] 挂件编辑待办失败', op, err && err.message)
      }
      if (!res || !res.ok) resync()
      return
    }
    const st = readTodo()
    if (op === 'add') {
      const text = String((data && data.text) || '').replace(/\s+/g, ' ').trim().slice(0, TODO_TEXT_MAX)
      if (!text || st.items.length >= TODO_MAX) { resync(); return }
      const seen = new Set(st.items.map((x) => x.id))
      let newId
      do { newId = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8) } while (seen.has(newId))
      st.items.unshift({ id: newId, text: text, done: false, at: Date.now(), doneAt: 0 })
    } else if (op === 'clearDone') {
      // 清除所有已完成的待办项
      st.items = st.items.filter((x) => !x.done)
      // 如果当前专注目标已被清除，清空专注目标
      if (st.focusId && !st.items.find((x) => x.id === st.focusId)) {
        st.focusId = ''
      }
    } else {
      const it = st.items.find((x) => x.id === id)
      if (!it) { resync(); return }
      if (op === 'toggle') {
        it.done = !it.done
        it.doneAt = it.done ? Date.now() : 0
        // 勾完当前专注的那条：专注目标跟着清空，免得挂件一直显示「已完成的任务」
        if (it.done && st.focusId === id) st.focusId = ''
      } else if (op === 'focus') {
        if (it.done) { resync(); return } // 已完成的不给设为专注目标
        // 明确「设为」，不是开关：取消有独立的 unfocus，重复点击不该把目标点没
        st.focusId = id
      } else if (st.focusId === id) {
        st.focusId = ''
      }
    }
    if (!writeTodo(st)) { resync(); return }
    resync()
  })

  // 到点气泡回执：页面把气泡真正挂出来之后才回这条。
  // 两套幂等位里，notifiedFor（系统通知/邮件）由扫描侧按送达情况自己写；这里只写
  // remindedFor（气泡已展示）。气泡被计时气泡占位 / 被拦时页面回 shown=false，宿主不记账，
  // 下一个 tick 会继续补弹 —— 这就是「通知发过了不重发、气泡没弹出来继续补」的实现。
  // 气泡一旦展示，本轮就算完成：通知位也一并前进，避免免打扰结束后再补发一条迟到通知。
  // debug=true 是设置页调试入口触发的，纯投递演练，不许污染真实幂等位。
  ipcRenderer.on('whale:todo-due-ack', (event, data) => {
    const d = data && typeof data === 'object' ? data : {}
    if (d.shown !== true) return
    if (d.debug === true) return
    const id = String(d.id || '')
    const dueAt = Math.round(Number(d.dueAt)) || 0
    if (!id || !dueAt) return
    try {
      const st = readTodo()
      const it = st.items.find((x) => x.id === id)
      if (!it) return
      // 只前进不后退：这一轮可能已被系统通知写掉，或回执迟到（对应上一轮），都不能把幂等位往回拨
      if (dueAt <= (Math.round(Number(it.remindedFor)) || 0)) return
      it.remindedFor = dueAt
      if (dueAt > (Math.round(Number(it.notifiedFor)) || 0)) it.notifiedFor = dueAt
      writeTodo(st)
    } catch (err) { logErr('[whale][remind] 气泡回执写幂等位失败', err && err.message) }
  })

  // 专注会话上报（页面在计时到点 / 正计时结束 / 中途放弃时调用；不搭 whale:timer-done 的车 ——
  // 那条被通知开关门控，用户关了通知就统计不到，而统计与提醒是两件独立的事）
  // payload = { mode, startAt, endAt, minutes, isBreak, abandoned }
  // 页面只报「这段投入是多长、怎么计的、走完还是放弃」；什么算一轮由 focus.isRound 判，
  // 天表由会话派生 —— 这样挂件、设置页、待办上的轮数迟早都只会有一本账。
  ipcRenderer.on('whale:focus', (event, data) => {
    const input = data && typeof data === 'object' ? data : {}
    const key = todayKey()
    // 先读待办快照再记账：本轮完成时挂的是哪条任务，要与会话明细一起落库。
    // 不能只存 todoId 之后反查 —— 任务改名/删除后，历史记录就只剩一个看不懂的 id
    const todoState = readTodo()
    const focusItem = todoState.focusId
      ? todoState.items.find((x) => x.id === todoState.focusId)
      : null
    const prev = readFocus()
    const appended = appendSession(prev, {
      // 没给结束时刻就按「现在」算：归属日由结束那一刻决定（跨零点的轮次记在结束那天）
      endAt: Number(input.endAt) > 0 ? Number(input.endAt) : Date.now(),
      startAt: Number(input.startAt),
      minutes: Number(input.minutes),
      mode: input.mode,
      isBreak: input.isBreak === true,
      abandoned: input.abandoned === true,
      todoId: focusItem && focusItem.id,
      todoText: focusItem && focusItem.text,
    })
    const next = pruneFocus(appended, key, FOCUS_KEEP_DAYS)
    if (!writeFocus(next)) return
    // 待办的「N 轮」按会话回填（不再自己 +1）：写失败不假报，
    // 不推 Todo / 不通知设置页，用户看到的是「轮次没加」而不是幽灵更新
    if (syncTodoRounds()) { pushTodo(); emitTodoChange() }
    // 每日目标达成提醒：只在「今日轮数首次达到目标」时弹一次（notifyDaily 去重）
    const cfg = readConfig()
    const goal = cfg.focusGoal || 0
    if (goal > 0) {
      const roundsOf = (st) => {
        const e = st.days && st.days[key]
        return e ? Math.max(0, Math.round(Number(e.r) || 0)) : 0
      }
      const todayRounds = roundsOf(next)
      // 从「未达成」跨入「已达成」的那一刻才提醒：避免重复弹窗
      if (roundsOf(prev) < goal && todayRounds >= goal) {
        notifyDaily(`今日专注目标已达成！完成 ${todayRounds} 轮`, cfg, 'goal')
      }
    }
    emitFocusChange()
    pushFocusStats()
    // 回推「刚落的那一条」：挂件菜单里的「最近计时」直接把它插到列表头，
    // 不必为了看刚结束的一段去拉整份历史。只发一条归一后的会话（形状见 focus.normSession），
    // 发送失败不影响记账 —— 统计与明细已经是落库的事实。
    // 取裁剪后的末条：normSessions 已按结束时刻升序排过，末条就是最新的一条
    const kept = next.sessions
    if (kept.length) {
      try { sendToWidget('whale:focus-session', kept[kept.length - 1]) } catch (err) {
        logErr('[whale][ipc] 推送最近计时失败', err && err.message)
      }
    }
  })
}

module.exports = { registerTodoIpc }

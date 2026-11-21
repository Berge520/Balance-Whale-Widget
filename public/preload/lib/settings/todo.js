/*
 * settings 域模块：待办清单写操作（设置页直通）。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改。
 * 依赖只向上（store / constants / reminders），**不得 require settings** —— 否则成环；
 * 同理也不 require 能力层的 widget / ipc：那几个只有「设为专注并开始计时」用到，
 * 用 store 的工厂在函数体内注入，顺带保住这两个模块在设置页求值期不被提前解析。
 *
 * 为什么这一域值得先搬：「读权威状态 → 改 → 写 → 回推挂件 → 通知设置页」这条唯一写法
 * 与 12 个写方法挤在装配层中间（前后夹着调试工具与专注统计），装配层每加一个设置项都得
 * 从这堆业务规则里绕过去。搬走后「待办怎么改」只有这一处答案。
 */
const { TODO_TEXT_MAX, TODO_MAX } = require('../constants')
const { readTodo, writeTodo, normTodoText } = require('../store')
const { logErr } = require('../log')
const { normRemind, initialRemindedFor } = require('../reminders')

// 注入面由装配层传入（都在调用时才取，避免模块求值期触碰能力层）：
//   pushTodo   —— 把最新待办快照推给挂件（widget.pushTodo）
//   emitChange —— 通知设置页重新取数（装配层的 emitTodoChange 闭包）
//   widgetCmd  —— 投递挂件指令（ipc.sendWidgetCmd 的「就绪前排队」通道）
//   ensureWin  —— 确保挂件窗存在（widget.ensureWidget）
module.exports = function createTodoDomain({ pushTodo, emitChange, widgetCmd, ensureWin }) {
  // 所有写操作走同一条路：读权威状态 → 改 → 写 → 回推挂件 → 通知设置页。
  // 返回 { ok, todo, error? }：设置页拿到就能直接渲染，不必再读一次；
  // 失败也带回当前状态，免得界面停留在「乐观更新」后的错误内容。
  function newTodoId(items) {
    const seen = new Set((items || []).map((x) => x.id))
    for (;;) {
      // 't' 前缀：与鲸鱼素材的 id（'k' / 's' 等）区分开，日志与存储里一眼能看出这是待办条目
      const id = 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)
      if (!seen.has(id)) return id
    }
  }
  function todoMutate(fn) {
    const st = readTodo()
    const res = fn(st)
    if (res && res.error) return { ok: false, error: res.error, todo: st }
    if (!writeTodo(st)) return { ok: false, error: '写入失败', todo: readTodo() }
    try { pushTodo() } catch (err) { logErr('[whale][todo] 推送待办失败', err && err.message) }
    emitChange()
    return { ok: true, todo: st }
  }

  // 最近一次删除的完整快照，供设置页「撤回」用。只保留一条（界面上同时只有一个撤回条），
  // 纯内存、不落盘：设置页关掉 / 插件重启后快照自然消失，撤回入口也随之过期。
  // 形状 { item, index, wasFocus } —— index 用于原位放回，wasFocus 用于在不覆盖新专注目标时恢复。
  // 与装配层其它「跨方法记忆的一格状态」一样，随本域走（域内无第二处读它）。
  let lastRemovedTodo = null

  return {
    // 输入框 maxlength 与条数上限：单一来源是 constants.js，设置页不必再存一份副本
    todoLimits() { return { textMax: TODO_TEXT_MAX, max: TODO_MAX } },
    todoAdd(text) {
      const t = normTodoText(text)
      if (!t) return { ok: false, error: '内容为空', todo: readTodo() }
      return todoMutate((st) => {
        if (st.items.length >= TODO_MAX) return { error: '待办条数已达上限（' + TODO_MAX + ' 条）' }
        // 新条目插到最前：刚记下的事最可能需要马上动手
        st.items.unshift({ id: newTodoId(st.items), text: t, done: false, at: Date.now(), doneAt: 0 })
      })
    },
    todoRename(id, text) {
      const key = String(id || '')
      const t = normTodoText(text)
      if (!t) return { ok: false, error: '内容为空', todo: readTodo() }
      return todoMutate((st) => {
        const it = st.items.find((x) => x.id === key)
        if (!it) return { error: '条目不存在' }
        it.text = t
      })
    },
    todoSetDone(id, done) {
      const key = String(id || '')
      const want = done === true
      return todoMutate((st) => {
        const it = st.items.find((x) => x.id === key)
        if (!it) return { error: '条目不存在' }
        it.done = want
        // 重复勾「完成」时保留首次完成时间，别把统计口径刷新成今天
        it.doneAt = want ? (it.doneAt || Date.now()) : 0
        if (want && st.focusId === key) st.focusId = ''
      })
    },
    todoRemove(id) {
      const key = String(id || '')
      let snapshot = null
      const res = todoMutate((st) => {
        const i = st.items.findIndex((x) => x.id === key)
        if (i < 0) return { error: '条目不存在' }
        snapshot = { item: Object.assign({}, st.items[i]), index: i, wasFocus: st.focusId === key }
        st.items.splice(i, 1)
        if (st.focusId === key) st.focusId = ''
      })
      // 只有真删掉才更新快照：删除失败不能把上一条可撤回的记录顶掉
      if (res.ok && snapshot) lastRemovedTodo = snapshot
      return res
    },
    // 撤回最近一次删除（设置页删除 toast 的「撤回」按钮）。宿主只认最近一条快照：
    // 原位插回、保留全部字段（预估 / 计时 / 提醒 / 完成态 / 轮数），并在删除后没有另设
    // 新专注目标时恢复原专注目标 —— 用户已另选了任务就不该被旧目标顶掉。
    todoUndoRemove(id) {
      const key = String(id || '')
      const snap = lastRemovedTodo
      if (!snap || snap.item.id !== key) {
        return { ok: false, error: '撤回入口已失效（只能撤回最近删除的一条）', todo: readTodo() }
      }
      const res = todoMutate((st) => {
        // 已经存在（同 id 被别处恢复过）按成功处理，不重复插入
        if (st.items.some((x) => x.id === key)) return
        if (st.items.length >= TODO_MAX) return { error: '待办条数已达上限（' + TODO_MAX + ' 条），无法撤回' }
        st.items.splice(Math.min(snap.index, st.items.length), 0, Object.assign({}, snap.item))
        if (snap.wasFocus && !st.focusId) st.focusId = key
      })
      if (res.ok) lastRemovedTodo = null
      return res
    },
    todoClearDone() {
      return todoMutate((st) => {
        st.items = st.items.filter((x) => !x.done)
        if (st.focusId && !st.items.some((x) => x.id === st.focusId)) st.focusId = ''
      })
    },
    // 设为 / 取消当前专注目标（id 传空串 = 直接取消）。
    // start=true（设置页待办行点「开始」）：把这条设为专注后，再让挂件按它自己的计时方式
    // （tm / mins）启动计时 —— 计时状态机只在挂件页（floating-page.js），这里不复制一套，
    // 只把 todo-start 指令投进 sendWidgetCmd 的「就绪前排队」通道（窗口没建 / 页面还没 ready
    // 也能补发），由页面的 startTodoTimer 走与挂件菜单「开始」完全相同的一条路径。
    // 已经就是当前专注的那条：不再翻转（否则会取消专注），只在 start 时补投计时指令。
    todoFocus(id, start) {
      const key = String(id || '')
      const res = todoMutate((st) => {
        if (!key) { st.focusId = ''; return }
        const it = st.items.find((x) => x.id === key)
        if (!it) return { error: '条目不存在' }
        if (it.done) return { error: '已完成的条目不能设为专注目标' }
        st.focusId = key
      })
      if (start && res && res.ok && key) {
        try {
          ensureWin()
          widgetCmd()('todo-start', { id: key })
        } catch (err) {
          logErr('[whale][settings] 通知挂件开始计时失败', err && err.message)
        }
      }
      return res
    },
    // 移动待办顺序（挂件里拖拽排序）：把 id 挪到 beforeId 之前；beforeId 为空 = 挪到末尾。
    // 只调数组顺序，不动任何条目字段 —— 「已完成」的条目也保持它在原数组里的位置，
    // 挂件渲染只筛未完成的，所以拖拽对已完成的相对顺序没有可感知影响。
    todoMove(id, beforeId) {
      const key = String(id || '')
      const before = String(beforeId || '')
      if (!key) return { ok: false, error: '条目不存在', todo: readTodo() }
      if (key === before) return { ok: true, todo: readTodo() }
      return todoMutate((st) => {
        const from = st.items.findIndex((x) => x.id === key)
        if (from < 0) return { error: '条目不存在' }
        const [moved] = st.items.splice(from, 1)
        // 摘出后再找目标位置：beforeId 原本在 moved 之后时，下标已经左移一位，
        // 先找再摘会让条目停错一格
        const to = before ? st.items.findIndex((x) => x.id === before) : -1
        st.items.splice(to < 0 ? st.items.length : to, 0, moved)
      })
    },
    // 设置待办条目的预估番茄轮数（est）：0 = 未设置，1–99 有效
    todoSetEst(id, est) {
      const key = String(id || '')
      const n = Math.max(0, Math.min(99, Math.round(Number(est) || 0)))
      return todoMutate((st) => {
        const it = st.items.find((x) => x.id === key)
        if (!it) return { error: '条目不存在' }
        it.est = n
      })
    },
    // 每条待办自己的计时方式（学番茄 todo）：'down' 倒计时 / 'up' 正计时 / '' 不计时。
    // 挂件里点该条的「开始」就按这套参数启动计时；mins 只在倒计时时有意义（1–600）
    todoSetTimer(id, tm, mins) {
      const key = String(id || '')
      const mode = tm === 'up' || tm === '' ? tm : 'down'
      const m = Math.max(1, Math.min(600, Math.round(Number(mins) || 25)))
      return todoMutate((st) => {
        const it = st.items.find((x) => x.id === key)
        if (!it) return { error: '条目不存在' }
        it.tm = mode
        it.mins = m
      })
    },
    // 设置/清除待办到点提醒。改期要重置幂等位，使新的到点时刻能再提醒；
    // 但重复形态把「这一刻已经过去的那一轮」当成已提醒，否则设完立刻被补弹一轮。
    todoSetDue(id, remind) {
      const key = String(id || '')
      const r = normRemind(remind)
      return todoMutate((st) => {
        const it = st.items.find((x) => x.id === key)
        if (!it) return { error: '条目不存在' }
        it.remindOn = r.remindOn
        it.remindKind = r.remindKind
        it.remindAt = r.remindAt
        it.remindDow = r.remindDow
        // 两套幂等位一起设基线：只设 remindedFor 的话，notifiedFor 仍是 0，
        // 首个 tick 会把「已经过去的那一轮」当新到点，补发一条系统通知
        const base = initialRemindedFor(r, Date.now())
        it.remindedFor = base
        it.notifiedFor = base
      })
    },
  }
}

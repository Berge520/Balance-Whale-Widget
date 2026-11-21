/*
 * 宿主 → 设置页的订阅与广播（P1 宿主切面第三十域）。
 *
 * 五组订阅者：配置变更 / 试播拒绝回执 / 待办变更 / 专注统计变更 / 导航请求。
 * 它们都是「设置窗开着才有人听」的回调表，与存储读写无关，故整块独立成域。
 *
 * 依赖注入（都由装配层在调用时取）：
 *   - readTodo：待办变更回推整份清单
 *   - snapshotConfig：配置快照（Node 目录换成固定文案，真实路径不出宿主）
 * 回调异常一律吞掉并留痕，不打断其余订阅者。
 */
const { logErr } = require('../log')

module.exports = function createListeners(deps) {
  // 配置变更订阅（设置页 ← 宿主）。挂件菜单改配置时，宿主 patchConfig 后调用 emitConfigChange，
  // 让已打开的设置窗口同步刷新开关；否则设置页只在 onMounted 读一次，会与挂件菜单不一致。
  const configListeners = []
  function emitConfigChange() {
    if (!configListeners.length) return
    // 与 getConfig 同口径：Node 目录换成固定文案，真实路径不出宿主
    const cfg = deps.snapshotConfig()
    for (const cb of configListeners) {
      try { cb(cfg) } catch (err) { logErr('[whale][config] 订阅回调异常', err && err.message) }
    }
  }

  // 试播拒绝回执订阅（设置页 ← 挂件页）：挂件放不出气泡时回一句原因（见 whale:bubble-preview-reject）
  const previewRejectListeners = []
  // 订阅某组回调并返回退订函数：五个 onXxx 共用，
  // 省掉每个订阅入口重复的 push / indexOf / splice 样板（回调异常一律吞掉并留痕，不打断其余订阅者）
  function subscribe(list, cb) {
    if (typeof cb !== 'function') return function () {}
    list.push(cb)
    return function () {
      const i = list.indexOf(cb)
      if (i >= 0) list.splice(i, 1)
    }
  }
  function emitBubblePreviewReject(msg) {
    if (!previewRejectListeners.length) return
    for (const cb of previewRejectListeners) {
      try { cb(msg) } catch (err) { logErr('[whale][preview] 订阅回调异常', err && err.message) }
    }
  }
  const todoListeners = [] // 待办变更订阅（设置页 ← 宿主）：挂件页勾选完成 / 设为专注后宿主回推整份清单
  function emitTodoChange() {
    if (!todoListeners.length) return
    const st = deps.readTodo()
    for (const cb of todoListeners) {
      try { cb(st) } catch (err) { logErr('[whale][todo] 订阅回调异常', err && err.message) }
    }
  }
  // 专注统计变更订阅（设置页 ← 宿主）：挂件到点记一轮后触发。
  // 刻意不带载荷：统计窗口（7/14/30 天）是设置页自己的展示选择，让它收到信号后按当前窗口重算。
  const focusListeners = []
  function emitFocusChange() {
    if (!focusListeners.length) return
    for (const cb of focusListeners) {
      try { cb() } catch (err) { logErr('[whale][focus] 订阅回调异常', err && err.message) }
    }
  }

  // 导航订阅（设置页 ← 宿主）。挂件菜单的「气泡设置」按钮请求唤出设置页并直达某张卡片时，
  // 宿主先 showMainWindow、再调 emitNavigate 让已打开的设置窗切到对应 Tab 并展开目标卡。
  // 与 configListeners 分开：这里是「一次性动作」，不重复回放给后来订阅者。
  const navListeners = []
  function emitNavigate(target) {
    if (!navListeners.length) return
    for (const cb of navListeners) {
      try { cb(target) } catch (err) { logErr('[whale][nav] 订阅回调异常', err && err.message) }
    }
  }

  return {
    emitConfigChange,
    emitBubblePreviewReject,
    emitTodoChange,
    emitFocusChange,
    emitNavigate,
    onConfigChange: (cb) => subscribe(configListeners, cb),
    onTodoChange: (cb) => subscribe(todoListeners, cb),
    onFocusChange: (cb) => subscribe(focusListeners, cb),
    onBubblePreviewReject: (cb) => subscribe(previewRejectListeners, cb),
    onNavigate: (cb) => subscribe(navListeners, cb),
  }
}

/*
 * IPC 路由：悬浮窗 → 宿主（CommonJS）。
 *
 * 本文件是**装配层**：只留跨域的通用通道（就绪 / 刷新 / 配置 / 模型 / 共享图 / 打开链接 /
 * 页面日志 / dsh）与「页面就绪」指令队列，其余按域拆出去：
 *   lib/ipc-window.js —— 拖拽吸附、可见态、到点补拍、光标探测、穿透、菜单输入焦点、唤设置、隐藏挂件
 *   lib/ipc-timer.js  —— 计时落库、计时运行态、试播拒绝回执、到点通知
 *   lib/ipc-todo.js   —— 待办轻操作、到点气泡回执、专注会话记账
 * 为什么拆：本文件撞了单文件 700 行棘轮（只剩 1 行余量），而这三块边界清楚、依赖只向下，
 * 搬走不产生环。**拆分不改任何通道名**，通道契约仍以 docs/spec/05-ipc.md 为准；
 * test/ipc-parity.test.mjs 的扫描范围已同步扩到这三个文件，漏搬一条会直接红。
 */
const { ipcRenderer } = require('electron')
const { log, logErr } = require('./log')
const { errMsg } = require('./util')
// 外链白名单唯一真源：这里两个通道来自页面，正则判断挡不住 file:/javascript: 等壳协议，
// 统一走 safeWebUrl 后再交给 ubrowser / shellOpenExternal。
const { safeWebUrl } = require('./market-link')
const { getBalance, refreshModels, getModelsPayload } = require('./api')
const {
  readConfig, patchConfig, clearTimer, readFocus, writeFocus, syncTodoRounds, todayKey,
} = require('./store')
const { pruneFocus } = require('./focus')
const { FOCUS_KEEP_DAYS } = require('./constants')
// 内置浏览器打开通用网址（whale:open-builtin）。复用/连点锁与 dsh 那条链共用 ubrowser-win，
// 与 dsh-web.js 的「取认证 Cookie + polyfill」无关，只做 复用/goto+run+失败回落系统浏览器
const { openUrlInBuiltin } = require('./open-web')
// 挂件计时运行态缓存（纯内存叶，零依赖）：本模块与 ipc-timer 写、settings.js 读，避免互相 require
const { resetWidgetTimerState } = require('./widget-timer-state')
const { registerWindowIpc } = require('./ipc-window')
const { registerTimerIpc } = require('./ipc-timer')
const { registerTodoIpc } = require('./ipc-todo')
// dsh 一族（dsh / dsh-market / dsh-export / dsh-backup / dsh-usage / ...）合计 300KB+。
// 顶层 require 会把它压进每次 preload 加载的求值阶段（本模块在启动路径上必加载），
// 而这里对 dsh 的引用全在运行时（菜单操作、状态广播），没有一处是模块求值期。
// 改成惰性：首次访问 dsh.xxx 时才 require，之后复用同一份。
let dshMod = null
function dshOf() {
  if (!dshMod) dshMod = require('./dsh')
  return dshMod
}
const dsh = new Proxy({}, {
  get(_t, key) { return dshOf()[key] },
})
const {
  pushInit, sendToWidget, applyScaleToWindow, applyOnTop, pushConfig, pushTodo,
  winAlive, show, queueLiveScale, syncTaskbarWatch, ensureWindowStyles,
} = require('./widget')
// 共享角色图池的**单张**本体（randimg 段抽到才要，见 whale:randimg）。
// 顶层 require 不额外付代价：widget.js 已经在启动路径上把 skins.js 加载好了。
const { getSharedImage } = require('./skins')
// 挂件菜单改配置后，通知已打开的设置窗口同步刷新开关（详见 settings.js 的 onConfigChange）。
// settings.js(153KB) 连带其依赖树只在「设置窗开着」时才有订阅者；顶层 require 会把这一整片
// 压进启动求值阶段（本模块在启动路径上必加载）—— 这正好绕过了 services.js 里对它的惰性挂载。
// 这里只在真正要广播时才 require（emitConfigChange 只有 3 处调用，全在函数体内）。
function emitConfigChange() {
  try {
    require('./settings').emitConfigChange()
  } catch (err) { logErr('[whale][ipc] 通知设置窗刷新失败', err && err.message) }
}
// 待办 / 专注统计变更回推设置页。与 emitConfigChange 同款惰性 require：
// 设置窗没开时订阅者为空，emit 内部第一行就返回（这里仍会付一次 require 代价，
// 但 settings 若已因打开设置窗加载过则直接复用，且这两个事件只在用户操作时触发）。
function emitTodoChange() {
  try {
    require('./settings').emitTodoChange()
  } catch (err) { logErr('[whale][ipc] 通知设置窗刷新待办失败', err && err.message) }
}
function emitFocusChange() {
  try {
    require('./settings').emitFocusChange()
  } catch (err) { logErr('[whale][ipc] 通知设置窗刷新专注统计失败', err && err.message) }
}

// ──────────────────────────────────────────────
// 挂件快捷指令队列
// ──────────────────────────────────────────────
// feature 快捷指令（计时器切换 / 专注统计 / 刷新余额）必须等页面 `whale:ready` 后才能送达。
// **不能只看 winAlive()**：ensureWidget 刚建窗时窗口对象已存在，但页面 preload 还没就绪，
// 这时发过去没人监听，指令会被静默丢掉（实测：第一次按快捷键经常「没反应」）。
// 故用「页面就绪」标志 + 待发队列，ready 时统一补发。
let widgetPageReady = false
let pendingWidgetCmds = []
function sendWidgetCmd(cmd, payload) {
  const msg = { cmd: cmd, payload: payload }
  if (winAlive() && widgetPageReady) {
    try { sendToWidget('whale:cmd', msg) } catch (err) {
      logErr('[whale][cmd] 发送失败', err && err.message)
    }
    return
  }
  // 页面未就绪：按指令名去重（同一指令连按多次只留最后一次，避免就绪后连播一串历史操作）
  pendingWidgetCmds = pendingWidgetCmds.filter((m) => m.cmd !== cmd)
  pendingWidgetCmds.push(msg)
  if (pendingWidgetCmds.length > 8) pendingWidgetCmds.shift()
}
function flushPendingWidgetCmds() {
  if (!pendingWidgetCmds.length) return
  const list = pendingWidgetCmds
  pendingWidgetCmds = []
  for (const msg of list) {
    try { sendToWidget('whale:cmd', msg) } catch (err) {
      logErr('[whale][cmd] 补发失败', err && err.message)
    }
  }
}

// 「页面已请求显示过」去重标志。声明在模块级而非 registerIpc 闭包内：窗口销毁重建后
// 页面会重新 do-init 并再发一次 whale:show，闭包里的标志无人复位，重复请求会被 if 挡掉，
// 挂件只能等满 WIDGET_AUTOSHOW_MS(3s) 兜底才显示。destroyWidget() 复位它（见 widget.js）。
// 同时复位就绪标志与待发指令：窗口都没了，旧指令补发到新窗口只会造成「意外的自动操作」。
let widgetShown = false
function resetWidgetShown() {
  widgetShown = false
  widgetPageReady = false
  pendingWidgetCmds = []
}

function registerIpc() {
  // 按域注册（参数是各域的闭包依赖，见各模块文件头）
  registerWindowIpc({ sendWidgetCmd: sendWidgetCmd, emitConfigChange: emitConfigChange })
  registerTimerIpc()
  registerTodoIpc({ emitTodoChange: emitTodoChange, emitFocusChange: emitFocusChange })

  // dsh 异步状态变更（3080 就绪 / 进程退出 / 安装或版本查询完成 …）主动推给挂件：
  // 挂件菜单不像设置页那样每 4s 轮询，只在点击操作时收一次回复，没有这路广播就会
  // 一直停在「启动中…（3080 未就绪）」「正在结束…」，要点一下「打开页面」触发快照才刷新
  try {
    dsh.onChange((s) => {
      // sendToWidget 内部已对「窗口不存在」留痕，这里能捕获到的是它的意外异常
      try { sendToWidget('whale:dsh', s) } catch (err) { logErr('[whale][ipc] 推送 dsh 状态失败', err && err.message) }
    })
  } catch (err) { logErr('[whale][ipc] 订阅 dsh 状态失败', err && err.message) }

  ipcRenderer.on('whale:ready', () => {
    log('[whale][widget] 收到 whale:ready（子窗已就绪）')
    widgetPageReady = true
    // 页面重载后旧页面的运行态已失效：先清空，等新页面 init 恢复计时后再回推
    resetWidgetTimerState()
    pushInit()
    getBalance().then((payload) => {
      sendToWidget('whale:balance', payload)
    })
    // 补发 feature 快捷指令（可能在页面就绪前就已入队）
    flushPendingWidgetCmds()
    // 专注记录自动清理：移除超过保留天数的条目，减少存储膨胀。
    // 天表与会话明细都要看：只比天表的话，明细超窗而天表没变时永远不会落盘清理
    try {
      const before = readFocus()
      const after = pruneFocus(before, todayKey(), FOCUS_KEEP_DAYS)
      const beforeKeys = Object.keys(before.days || {}).length
      const afterKeys = Object.keys(after.days || {}).length
      const beforeSessions = (before.sessions || []).length
      const afterSessions = (after.sessions || []).length
      if (afterKeys < beforeKeys || afterSessions < beforeSessions) {
        writeFocus(after)
        log('[whale][focus] 自动清理：' + beforeKeys + ' → ' + afterKeys + ' 天、'
          + beforeSessions + ' → ' + afterSessions + ' 条记录')
      }
      // 待办轮数按明细自愈一次：老版本是「完成一轮 +1」的独立计数器，
      // 裁剪掉明细或上一版写漏时会对不上，开机校正比让用户看到错数字好
      if (syncTodoRounds()) { pushTodo(); emitTodoChange() }
    } catch (err) { logErr('[whale][focus] 开机自愈（裁剪 / 待办轮数）失败', err && err.message) }
  })

  // 页面把配置落地后请求显示窗口（窗口以 show:false 创建，防首帧露出随包内置形象）。
  // 页面 do-init 只会调一次；这里再挡一道重复，避免多开时反复置顶抢焦点
  ipcRenderer.on('whale:show', () => {
    if (widgetShown) return
    widgetShown = true
    try { show() } catch (err) { logErr('[whale][ipc] 显示挂件失败', err && err.message) }
  })

  ipcRenderer.on('whale:refresh', (event, data) => {
    const manual = !!(data && data.manual)
    getBalance(manual).then((payload) => {
      sendToWidget('whale:balance', payload)
    })
  })

  // 多厂商模型：挂件菜单打开时懒加载 / 点「刷新」时强制拉取。
  // 先推一次现有快照，菜单立刻能显示上次结果，不用等网络回来；
  // 刷新流程收尾（成功或失败）再推一次并带 refreshDone —— 挂件菜单「刷新全部」按钮靠它收尾，
  // 用定时器猜网络耗时不是提前解锁（慢了能连点）就是残留「刷新中…」
  ipcRenderer.on('whale:models-refresh', (event, data) => {
    const ids = data && Array.isArray(data.ids) && data.ids.length ? data.ids : null
    const force = !!(data && data.force)
    const push = (done) => {
      try {
        const payload = getModelsPayload()
        if (done) payload.refreshDone = true
        sendToWidget('whale:models', payload)
      } catch (err) { logErr('[whale][ipc] 推送模型快照失败', err && err.message) }
    }
    push(false)
    refreshModels(ids, force).then(() => push(true)).catch((err) => {
      logErr('[whale][ipc] 刷新模型余额失败', err && err.message)
      push(true) // 失败也要收尾，否则挂件按钮会一直停在「刷新中…」
    })
  })

  // 挂件菜单切换主显示模型（id 非法/不存在时 patchConfig 会回退内置 DeepSeek）
  ipcRenderer.on('whale:set-main-model', (event, data) => {
    try {
      patchConfig({ mainModelId: String((data && data.id) || '') })
      sendToWidget('whale:models', getModelsPayload())
      // 反向同步设置页的「主显示」单选，否则两处显示会不一致
      emitConfigChange()
    } catch (err) { logErr('[whale][ipc] 切换主显示模型失败', err && err.message) }
  })

  ipcRenderer.on('whale:config', (event, patch) => {
    if (patch && patch.__live) {
      queueLiveScale(patch.scale)
      // 透明度实时预览：不能用 win.setOpacity（transparent 窗口会整窗消失），
      // 只把数值推给挂件页面走 CSS opacity；不写存储、不回推设置页
      if (patch.opacity !== undefined) sendToWidget('whale:config', { opacity: patch.opacity })
      return
    }
    const prev = readConfig()
    // patchConfig 写失败会抛（见 store.js）—— 这个 handler 里除了赋值还有一串副作用
    // （改窗口尺寸 / 置顶 / 清计时 / 广播），全在 catch 外，所以必须自己兜住：
    // 抛出去会变成 Electron 事件回调里的未捕获异常，挂件侧看不到任何反馈
    let cfg
    try {
      cfg = patchConfig(patch)
    } catch (err) {
      logErr('[whale][ipc] 保存配置失败', err && err.message)
      return
    }
    // 关掉「计时保存」时顺手清掉已落库的计时状态
    if (cfg.timerPersistOn === false && prev.timerPersistOn !== false) clearTimer()
    if (cfg.scale !== prev.scale) applyScaleToWindow(cfg.scale, true)
    if (cfg.onTop !== prev.onTop) applyOnTop(cfg.onTop)
    if (cfg.avoidTaskbar !== prev.avoidTaskbar) syncTaskbarWatch()
    // opacity/passThrough 随 pushConfig 全量广播，由挂件页面以 CSS/命中测试消费
    pushConfig()
    // 反向同步：把新配置广播给主窗（设置页），否则设置窗口的开关仍是旧值
    emitConfigChange()
  })

  // 共享角色图池的单张取图：页面抽到 randimg 段时按 id 来要那一张本体。
  // 池子本体不再整池推给子窗（真机 39MB 原图 / 52MB base64，读盘 + 编码 + 跨进程克隆
  // 全压在「打开挂件」那一下，两个进程还各常驻一份）；init 只推清单，这里按需搬单张。
  // 无论取得到与否都回一条：页面记着「在途」，收不到回包就一直不敢再要同一张。
  // id 的字符集与「是不是官方图」都在 skins.getSharedImage 里判（子窗传来的值一律当外部输入）。
  ipcRenderer.on('whale:randimg', (event, data) => {
    if (!winAlive()) return
    const id = data && typeof data.id === 'string' ? data.id : ''
    let url = ''
    try { url = getSharedImage(id) } catch (err) { logErr('[whale][randimg] 取单张形象失败', err && err.message) }
    try { sendToWidget('whale:randimg-data', { id: id, url: url }) } catch (err) {
      logErr('[whale][randimg] 回包失败', err && err.message)
    }
  })

  // 挂件菜单「打开 DeepSeek 对话页」：优先内置浏览器（uTools ubrowser），
  // 不可用 / 打开失败时回落系统浏览器。只认 http(s) —— file:/javascript: 等一律拒掉
  ipcRenderer.on('whale:open-builtin', (event, data) => {
    const url = safeWebUrl(data && data.url)
    if (!url) { logErr('[whale][ipc] 拒绝打开非 http(s) 链接', String((data && data.url) || '').slice(0, 80)); return }
    openUrlInBuiltin(url)
  })

  // 台词链接段点击：只认 http(s) —— file:/javascript: 等一律拒掉（shellOpenExternal 可执行任意协议 URL）
  ipcRenderer.on('whale:open-external', (event, data) => {
    const url = safeWebUrl(data && data.url)
    if (!url) { logErr('[whale][ipc] 拒绝打开非 http(s) 链接', String((data && data.url) || '').slice(0, 80)); return }
    try { utools.shellOpenExternal(url) } catch (err) { logErr('[whale][ipc] 打开外部链接失败', err && err.message) }
  })

  // 悬浮页把自身错误转交宿主落盘：页面侧的 logErr 只能打 console，
  // 打包版没有 DevTools 时用户无从取证，故经此通道写进插件数据目录的 logs/whale-debug.log
  ipcRenderer.on('whale:page-log', (event, data) => {
    const msg = String((data && data.msg) || '').slice(0, 500)
    if (!msg) return
    const detail = String((data && data.detail) || '').slice(0, 500)
    logErr('[whale][page]', msg, detail || '')
  })

  // DeepSeek Harness（dsh）控制：挂件菜单 → 宿主执行 → 回推状态快照。
  // 每次先探测 3080（识别「别的终端里跑的 dsh」），再执行/回报状态
  ipcRenderer.on('whale:dsh', (event, data) => {
    const action = String((data && data.action) || 'status')
    // 此处失败不必留痕：act() 的 catch 已 logErr「dsh 操作失败」再走 reply 上报，
    // 这里再加一条只会把同一次失败记两遍
    const reply = (payload) => { try { sendToWidget('whale:dsh', payload) } catch (err) {} }
    const act = () => {
      try {
        if (action === 'start') reply(dsh.start())
        else if (action === 'stop') dsh.stop((s) => reply(s || dsh.snapshot()))
        else if (action === 'restart') dsh.restart((s) => reply(s || dsh.snapshot()))
        else if (action === 'update') reply(dsh.update())
        else if (action === 'versions') reply(dsh.listVersions())
        else if (action === 'open') {
          dsh.openWeb(); reply(dsh.snapshot())
          // 打开 Web UI 会弹出 uBrowser 窗口并抢走焦点：Windows 上这会让挂件窗口的 forward 钩子被摘、
          // 样式位留在 WS_EX_TRANSPARENT 上 —— 挂件从此点不动、菜单也关不掉（用户报的那次）。
          // 打开这一刻与 uBrowser 真正显示之后各重申一次当前穿透态（reassertIgnoreMouse 会重装钩子）。
          ensureWindowStyles()
          setTimeout(() => { try { ensureWindowStyles() } catch (err) {} }, 900)
        }
        else reply(dsh.snapshot())
      } catch (err) {
        logErr('[whale][ipc] dsh 操作失败', action, err && err.message)
        reply(Object.assign(dsh.snapshot(), { error: errMsg(err) }))
      }
    }
    try {
      dsh.probePort(() => act())
    } catch (err) { act() }
  })
}

module.exports = { registerIpc, resetWidgetShown, sendWidgetCmd }

/**
 * IPC 路由 · 窗口交互域（悬浮窗 → 宿主）。
 *
 * 从 ipc.js 拆出来的第一块：拖拽 / 吸附 / 缩放补偿、页面可见态、到点扫描补拍、光标探测、
 * 鼠标穿透、菜单输入焦点、唤出设置、隐藏挂件 —— 全是「跟窗口这个对象打交道」的通道。
 * 拆的理由是 ipc.js 撞了单文件 700 行棘轮，而这一域自成一体（依赖几乎全在 widget.js）。
 *
 * 依赖方向：只向下 require（log / store / widget / remind-tick），不反向 require ipc.js。
 * 闭包依赖（sendWidgetCmd / emitConfigChange）由 ipc.js 注册时注入 —— 它们在 ipc.js 里
 * 带着各自的队列与惰性 require 逻辑，搬过来会重复一份实现。
 */
const { ipcRenderer } = require('electron')
const { log, logErr } = require('./log')
const { readConfig, patchConfig, writeAnchor } = require('./store')
const { runRemindTick } = require('./remind-tick')
const {
  winAlive, getWindow, sendToWidget, applyScaleToWindow, pushConfig,
  widgetOrigin, createdFocusable,
  widgetSide, spaceAround, usableArea, snapRect, flippedOf, setWidgetPos,
  destroyWidget, ensureWindowStyles, applyIgnoreMouse,
  beginDragSession, endDragSession, dragMoveTo, setPageHidden,
} = require('./widget')

// 把某个 scale 目标值落库 + 改窗口 + 全量广播。
// 用途：拖拽期间被冻结的实时缩放请求，在 drag-end 后补做一次。
// 复用 whale:config 的持久化分支，保证「写存储 / 改窗口尺寸 / 推页面 / 回推设置页」四件事
// 与用户手动拖滑块完全一致 —— 只调 applyScaleToWindow 会漏掉存储与广播，
// 那就又回到「窗口变大了、大小描述却不变」的老问题。
function makeSyncScale(emitConfigChange) {
  return function syncScaleFromConfig(scale) {
    const prev = readConfig()
    let cfg
    try {
      cfg = patchConfig({ scale: scale })
    } catch (err) {
      logErr('[whale][ipc] 补做拖拽期缩放：保存失败', err && err.message)
      return
    }
    if (cfg.scale !== prev.scale) applyScaleToWindow(cfg.scale, true)
    pushConfig()
    if (emitConfigChange) emitConfigChange()
  }
}

/**
 * 注册窗口交互域的全部通道。
 * @param {{sendWidgetCmd?: Function, emitConfigChange?: Function}} deps
 *   sendWidgetCmd —— 到点扫描补拍要把指令送回页面（ipc.js 持有就绪队列）
 *   emitConfigChange —— 拖拽期缩放补偿要把新配置广播给设置窗（ipc.js 持有惰性 require）
 */
function registerWindowIpc(deps) {
  const dep = deps || {}
  // 解出同名局部：到点补拍要把它原样交给 runRemindTick（与拆分前的调用一字不差）
  const sendWidgetCmd = dep.sendWidgetCmd
  const syncScaleFromConfig = makeSyncScale(dep.emitConfigChange)

  // 拖拽开始：立刻冻结缩放（含页面侧实时缩放请求），并作废拖拽期几何缓存。
  // 只靠 drag-move 首次到达才冻结是不够的 —— 页面 pointerdown 到第一次 move 之间
  // 若来一次滚轮/实时缩放，窗口尺寸仍会先被改掉。
  ipcRenderer.on('whale:drag-begin', () => {
    if (!winAlive()) return
    beginDragSession()
  })

  // 拖拽位置：页面已用 rAF 节流到「每帧最多一发」，宿主直接同步 setPosition。
  // 不要再加自驱循环或逐帧回执背压 —— 试过宿主 setTimeout 自驱（~120Hz）与「发一帧等 ack」
  // 两种方案，都会和页面的 rAF 形成第二条节奏源 / 把吞吐锁死在往返延迟上，实测更卡。
  ipcRenderer.on('whale:drag-move', (event, data) => {
    if (!winAlive() || !data) return
    dragMoveTo(data.x, data.y)
  })

  ipcRenderer.on('whale:drag-end', (event, data) => {
    if (!winAlive()) return
    const w = getWindow()
    // 先解冻（endDragSession 返回拖拽期间被冻结的最后一个缩放目标）
    const pendingScale = endDragSession()
    try {
      const pos = w.getPosition()
      const sz = w.getSize()
      const width = sz[0]
      const x = data && isFinite(Number(data.x)) ? Number(data.x) : pos[0]
      const y = data && isFinite(Number(data.y)) ? Number(data.y) : pos[1]
      const s = widgetSide(width)
      const wgt = widgetOrigin(x, y)
      const wa = usableArea(wgt.x + s / 2, wgt.y + s / 2)
      const r = snapRect(wa, x, y, width)
      setWidgetPos(r)
      writeAnchor(r.anchor)
      sendToWidget('whale:snapped', {
        hAnchor: r.anchor.hAnchor,
        vAnchor: r.anchor.vAnchor,
        flipped: flippedOf(r.anchor),
        // 吸附后重算上下空白：页面据此决定菜单往上还是往下展开
        space: spaceAround(wa, r.x, r.y, width),
      })
    } catch (err) {
      // 拖拽中吸附/写 anchor/推送都在这段：任一步失败会表现为「松手后位置没对齐且不落库」。
      // 拖拽期每帧都可能触发，靠 log.js 的 5s 同键去重折叠，不会刷屏。
      logErr('[whale][drag] 拖拽吸附处理失败', err && err.message)
    }
    // 拖拽中来的缩放请求：按吸附后的新位置把尺寸补做一次并持久化
    // （applyScaleToWindow 会以窗口真实状态重算不动点，所以不会跳位）。
    // 必须排在吸附之后：补做缩放会写 anchor、推配置，顺序颠倒会把吸附结果覆盖掉。
    // ⚠️ 不拿「记录值 ≠ 存储当前值」当判据：拖拽期进来的可能是 persist=true 的已落库请求
    //    （设置页滑块 / whale:config 广播），存储里那时已经是新值，用这个条件会把该补的缩放挡掉、
    //    窗口尺寸永远跟不上存储（用户拖完发现大小没变，而设置页显示的是新值）。
    //    这里记的就是拖拽期最后一个目标值，直接让它当最终值。
    //    syncScaleFromConfig 内部已判 `cfg.scale !== prev.scale`，值本就一致时不会白改尺寸。
    if (pendingScale != null && isFinite(pendingScale)) {
      try { syncScaleFromConfig(pendingScale) } catch (err) {
        logErr('[whale][drag] 补做拖拽期缩放失败', err && err.message)
      }
    }
  })

  // 页面可见态：子窗 preload 在 visibilitychange / pageshow / pagehide 时上报 document.hidden。
  // 宿主的任务栏轮询据此在挂件不可见（最小化 / 显示桌面 / 切虚拟桌面 / 被连带 hide）时跳过光标采样。
  // 原生 isVisible() / isMinimized() 只覆盖窗口自身显隐，页面级不可见由这条补齐。
  ipcRenderer.on('whale:widget-visibility', (event, data) => {
    setPageHidden(!!(data && data.hidden))
  })

  // 到点扫描的第二路驱动：挂件窗可见、不被 Chromium 后台节流，每 30s 补一拍。
  // 主窗（设置窗）被隐藏后它自己的 30s 表会被节流成 60s（真机日志实测），这条路用来补洞；
  // 挂件没建 / 已销毁 / 被隐藏时页面不发这条，自动回落到主窗兜底表。
  // 只认当前挂件窗口：重载 / 重建期间旧页面可能还在，它的上报不能叠加成双倍节奏。
  // 老 Electron 没有 event.senderId 时不拦，交给 remind-tick 的 20s 去抖兜底。
  ipcRenderer.on('whale:remind-tick', (event) => {
    if (!winAlive()) return
    try {
      const cur = getWindow()
      const sid = event && event.senderId
      if (cur && cur.webContents && sid && cur.webContents.id !== sid) return
    } catch (err) {}
    runRemindTick(sendWidgetCmd, 'widget')
  })

  // 光标探测：页面启动 / 挂件重建后问一次「指针现在在哪」。
  // 挂件窗口平时是 ignoreMouse（平时不挡下层应用），靠 pointermove 建立悬停才临时接管；
  // 但指针若本来就停在鲸鱼上（页面刚重建、挂件刚被拖到光标下），没有 pointermove，
  // 悬停永远建立不起来 —— 用户看到挂件就在手边，点一下却没反应（点击穿透到下层应用）。
  // 回包坐标是相对窗口左上角的 CSS 像素（窗口无边框，bounds 即内容区），页面用它补一次命中测试。
  ipcRenderer.on('whale:probe-cursor', () => {
    if (!winAlive()) return
    let p = null
    try { p = utools.getCursorScreenPoint() } catch (err) {}
    if (!p || !isFinite(p.x) || !isFinite(p.y)) { sendToWidget('whale:cursor', null); return }
    try {
      const b = getWindow().getBounds()
      sendToWidget('whale:cursor', { x: Math.round(p.x - b.x), y: Math.round(p.y - b.y) })
    } catch (err) {
      logErr('[whale][cursor] 光标探测失败', err && err.message)
    }
  })

  // 穿透开关：交给 widget.js 的 applyIgnoreMouse（那里按值去重，且下发完会重申窗口样式
  // —— setIgnoreMouseEvents 本身就是会让 Windows 重新登记样式的那类调用之一，
  // 置顶位和任务栏位就是在这一步掉的）。
  ipcRenderer.on('whale:ignore-mouse', (event, data) => {
    applyIgnoreMouse(!!(data && data.ignore))
  })

  // 挂件菜单里要打字（留言、时长、定时）：窗口是以 focusable:false 建的，
  // 这类窗口在 Electron 里根本不接收键盘事件（点得进输入框却打不出字），
  // 光调 w.focus() 没用。focusable 虽说是创建期选项，但 Electron 的 setFocusable()
  // 可以在运行时改，所以打开菜单时置 true 并夺焦，关闭时置回 false 把焦点让出去。
  //
  // 注意：切 focusable 会让 Windows 重新登记窗口样式，创建期靠 focusable:false「隐含」
  // 的任务栏隐藏随之失效 —— 表现为打开菜单后挂件出现在任务栏（悬停可见缩略图）。
  // 故两个分支都要在切换后重新声明 skipTaskbar。
  //
  // 兜底顺序：setFocusable(true) → focus()（w.focus 不可用/抛错时退到 utools 侧）。
  // 关菜单时：setFocusable(false) 之后必须显式唤回 uTools 主窗，否则「设置窗」会
  // 因为刚被挂件抢过焦点而失焦，按 uTools 原生行为自动隐藏 —— 看起来就是设置窗莫名消失。
  //
  // 「设置页同时显示」模式（窗口以 focusable:false 创建，enterMode=both）下**整条忽略**：
  // 借焦点会把 uTools 主窗顶掉（失焦自动隐藏），用户看到的就是「一开挂件菜单，设置页就没了」；
  // 交还时那句 showMainWindow() 又会反过来把用户当前应用顶掉（这种模式根本没借过焦点，
  // 没有要还的东西）。这种模式不切 focusable：菜单仍可鼠标操作，只有菜单里的输入框打不了字
  // （编辑去设置页；快捷键唤出的挂件是 focusable:true，那里照常能打字）。
  ipcRenderer.on('whale:input-focus', (event, data) => {
    if (!winAlive()) return
    if (!createdFocusable()) return
    const w = getWindow()
    const want = !!(data && data.focus)
    try {
      if (want) {
        if (typeof w.setFocusable === 'function') w.setFocusable(true)
        // 置为可聚焦后还要主动取一次焦点，否则输入光标不会落到菜单输入框上
        try { w.focus() } catch (err) {}
      } else {
        try { w.blur() } catch (err) {}
        if (typeof w.setFocusable === 'function') w.setFocusable(false)
        // 交还焦点：唤回 uTools 主窗（设置页），避免它因失焦被自动隐藏
        try {
          if (typeof utools !== 'undefined' && utools && typeof utools.showMainWindow === 'function') {
            utools.showMainWindow()
          }
        } catch (err) {}
      }
      ensureWindowStyles()
      // 留痕：这条路径是「挂件冒进任务栏」和「置顶莫名失效」的共同主因（切 focusable 会让
      // Windows 重登记窗口样式，两个位一起掉），出问题时靠它判断走没走到、
      // 以及 setSkipTaskbar 到底可不可用（不可用时说明得换不切 focusable 的方案）
      log('[whale][ipc] 菜单输入焦点', want ? '借出' : '交还', '窗口样式已重申（置顶 + 任务栏）')
    } catch (err) {
      logErr('[whale][ipc] 切换输入焦点失败', err && err.message)
    }
  })

  // 挂件菜单请求唤出主窗（设置页）：「显示挂件」模式下唯一入口。
  // 可带 target（如 'appearance'）—— 菜单按钮用它直达对应卡片；无 target 时只唤窗落默认 Tab。
  // redirect 分支（主窗不存在）时页面全新加载，target 无法投递，落默认 Tab（与无载荷时一致）。
  ipcRenderer.on('whale:open-settings', (event, data) => {
    const target = (data && typeof data.target === 'string') ? data.target : ''
    // 1) 主窗还在（如 both/settings 模式，或设置窗已分离）→ 直接唤回并把导航指令投给设置页
    let shown = false
    try { shown = !!utools.showMainWindow() } catch (err) { logErr('[whale][ipc] 显示主窗失败', err && err.message) }
    if (shown) {
      // 窗口已存在的同步路径：先等一帧让设置页排到队列末尾，避免「唤回」与「切 Tab」在同一拍被后来的重渲染覆盖
      if (target) setTimeout(() => { try { require('./settings').emitNavigate(target) } catch (err) { logErr('[whale][ipc] 投递导航失败', err && err.message) } }, 0)
      return
    }
    // 2) 主窗不存在（如「显示挂件」模式下挂件夺焦，uTools 已把插件收到后台）：
    //    showMainWindow 唤不回主窗，必须 redirect 重新「进入插件」（'余额挂件' 是 whale 的指令别名），
    //    由 onPluginEnter 的 redirect 分支显式 showMainWindow（重定向已让插件重新激活）。
    try { utools.redirect('余额挂件', '') } catch (err) { logErr('[whale][ipc] 跳转设置功能失败', err && err.message) }
  })

  // 挂件菜单请求隐藏挂件：直接销毁窗口（与设置页「隐藏挂件」同一路径），
  // 下次显示时重建，保证加载的是最新的悬浮窗页面
  ipcRenderer.on('whale:hide-widget', () => {
    try { destroyWidget() } catch (err) { logErr('[whale][ipc] 隐藏挂件失败', err && err.message) }
  })

}


module.exports = { registerWindowIpc }

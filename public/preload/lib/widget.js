/*
 * 悬浮窗窗口管理（CommonJS）：创建/销毁/几何/缩放/向子窗推送数据。
 */
const { MIN_SCALE, MAX_SCALE, BASE_MIN, BASE_CAP, BASE_MAX, WIN_PAD, WIDGET_AUTOSHOW_MS, TODO_MAX, FOCUS_STATS_DAYS } = require('./constants')
const { execFileSync } = require('child_process')
const { log, logErr } = require('./log')
const { errMsg, shouldForcePass, reassertDue } = require('./util')
const diskCache = require('./disk-cache')
const { clampNum, readConfig, readAnchor, writeAnchor, defaultAnchor, readTimer, readTodo, readFocus, todayKey } = require('./store')
const configForWidget = require('./widget-config')
const { summarize: summarizeFocus } = require('./focus')
const { getCachedBalance, getModelsPayload } = require('./api')
const { getSoundData } = require('./sounds')
const { getSkinData, getSharedManifest } = require('./skins')
const { getBubbleData } = require('./bubbles')

// ipc.js 依赖 widget.js（取 show / destroyWidget 等），故这里不能顶层 require 它，否则成环。
// 惰性取一次并缓存：销毁窗口时要复位 ipc 侧的 whale:show 去重标志，否则重建后
// 页面重发的显示请求被挡掉，挂件只能等满 WIDGET_AUTOSHOW_MS 兜底才显示。
let ipcResetWidgetShown = null
function callResetWidgetShown() {
  try {
    if (!ipcResetWidgetShown) ipcResetWidgetShown = require('./ipc').resetWidgetShown
    ipcResetWidgetShown()
  } catch (err) { logErr('[whale][widget] 复位显示去重标志失败', err && err.message) }
}

let win = null
let winCreatedAt = 0 // 窗口创建时刻（ms），用于区分「刚创建尚未显示」与「被隐藏」
let winFocusable = false // 窗口创建时的 focusable（ensureWidget 按它判断要不要重建；菜单运行期 setFocusable 不回写，故意保留「按哪种模式建的」语义）

function floatingUrl() {
  // 自定义窗口 URL 按所选 plugin.json 所在目录解析：开发选 public/，生产选 dist/。
  // floating.html 与其 ./whale/... 资源在两种插件根目录下都必须存在，故使用包内相对路径。
  return 'floating.html'
}

function primaryWorkArea() {
  try {
    const d = utools.getPrimaryDisplay()
    if (d && d.workArea) return d.workArea
  } catch (err) {}
  return { x: 0, y: 0, width: 1280, height: 720 }
}
// 显示器信息：workArea（当前可用区，任务栏占位时已排除它）与 bounds（整屏）
function displayInfo(x, y) {
  const fb = { x: 0, y: 0, width: 1280, height: 720 }
  try {
    const d = (typeof x === 'number' && typeof y === 'number')
      ? utools.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) })
      : utools.getPrimaryDisplay()
    if (d && d.workArea) {
      return {
        wa: d.workArea,
        bounds: d.bounds && d.bounds.width ? d.bounds : d.workArea,
        id: d.id,
        scaleFactor: d.scaleFactor > 0 ? d.scaleFactor : 1,
      }
    }
  } catch (err) {}
  return { wa: fb, bounds: fb, id: '', scaleFactor: 1 }
}
// 任务栏收起时 workArea == 整屏，看不出它在哪条边，只能问注册表：
// StuckRects3\Settings 里 byte[8] 低两位 = 0 左 / 1 上 / 2 右 / 3 下，后面还带任务栏矩形
const TASKBAR_REG = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StuckRects3'
const TB_TTL = 60000 // 注册表结果缓存 60s：任务栏设置一般不会频繁改，也避免每次拖拽都起进程
const TB_CACHE_NAME = 'taskbar'
let tbCache = { at: 0, edge: '', size: 0 }

// 上次查到的任务栏方向/厚度落盘复用。
// tbCache 只活在内存，uTools 插件进程一退就没了 —— 而 createWidget 里 usableArea() 是
// 建窗前的必经调用，自动隐藏任务栏的机器每次冷启动都要同步起一次 reg.exe，首帧就这样被拖慢。
// 任务栏方向/厚度属于「极少变」的设置，把上次结果读回来当初始缓存，同步路径就不用起进程了；
// 真正的刷新仍由 TTL 到期后的正常查询负责，最长滞后 60s，且方向/厚度变了也会被及时纠正。
// 纯派生数据落本地磁盘缓存（cache/taskbar.json），不进同步库（uTools 审核 1.16.0）；readCache 已吞掉读失败
function loadTbCacheFromDisk() {
  const v = diskCache.readCache(TB_CACHE_NAME)
  if (v && typeof v === 'object') {
    tbCache = {
      at: 0, // at=0 表示「仅供启动期兜底」：下次查询一定重新落盘，避免把过期值一直续命
      edge: typeof v.edge === 'string' ? v.edge : '',
      size: Number(v.size) > 0 ? Number(v.size) : 0,
    }
  }
}

function taskbarFromRegistry() {
  const now = Date.now()
  if (tbCache.at && now - tbCache.at < TB_TTL) return tbCache
  let edge = ''
  let size = 0
  try {
    const out = String(execFileSync('reg', ['query', TASKBAR_REG, '/v', 'Settings'], {
      timeout: 4000, windowsHide: true, encoding: 'utf8',
    }))
    const m = /REG_BINARY\s+([0-9A-Fa-f\s]+)/.exec(out)
    const hex = m ? m[1].replace(/\s+/g, '') : ''
    const bytes = []
    for (let i = 0; i + 1 < hex.length; i += 2) bytes.push(parseInt(hex.slice(i, i + 2), 16))
    if (bytes.length >= 40) {
      edge = ['left', 'top', 'right', 'bottom'][bytes[8] & 0x03] || ''
      // 结构里带的矩形：[24..39] = left/top/right/bottom
      const u32 = (i) => bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)
      const l = u32(24), t = u32(28), r = u32(32), b = u32(36)
      const w = r - l, h = b - t
      if (w > 0 && h > 0 && w < 10000 && h < 10000) size = (edge === 'left' || edge === 'right') ? w : h
      if (!(size >= 8 && size <= 400)) size = 0
    }
  } catch (err) {
    // 读不到（权限/精简系统/非 Windows）→ 用兜底值
  }
  tbCache = { at: now, edge: edge, size: size }
  try { diskCache.writeCache(TB_CACHE_NAME, { edge: edge, size: size }) } catch (err) {}
  return tbCache
}
// 模块加载即回填：createBrowserWindow 之前就会调 usableArea()，必须在此之前备好兜底值
loadTbCacheFromDisk()

// 光标是否停在任务栏那条边的「条带」里（= 正压在任务栏上）、是否压到屏幕最边上（= 触发它弹出）
let cursorWarned = false
function cursorOnTaskbar(info, edge, thickness) {
  const b = info.bounds
  const slack = 3 // 贴边触发区（Windows 的鼠标触发区只有最边上 1~2px）
  let p = null
  try { p = utools.getCursorScreenPoint() } catch (err) {}
  if (!p || !isFinite(p.x) || !isFinite(p.y)) {
    if (!cursorWarned) {
      cursorWarned = true
      logErr('[whale][taskbar] 拿不到光标位置（utools.getCursorScreenPoint 不可用），无法识别任务栏显隐')
    }
    return { inStrip: false, atEdge: false }
  }
  const x = Number(p.x)
  const y = Number(p.y)
  const inX = x >= b.x && x < b.x + b.width
  const inY = y >= b.y && y < b.y + b.height
  if (edge === 'bottom') return { inStrip: inX && y >= b.y + b.height - thickness, atEdge: inX && y >= b.y + b.height - slack }
  if (edge === 'top') return { inStrip: inX && y < b.y + thickness, atEdge: inX && y < b.y + slack }
  if (edge === 'left') return { inStrip: inY && x < b.x + thickness, atEdge: inY && x < b.x + slack }
  return { inStrip: inY && x >= b.x + b.width - thickness, atEdge: inY && x >= b.x + b.width - slack }
}

// 「自动隐藏的任务栏此刻正弹出吗」—— 没有可靠的系统查询，只能靠「光标何时压到屏幕那条边」这个
// 直接证据：Windows 只在光标压到那条边时才把它拉出来。不能拿 workArea 判断：
// Windows 上 Electron/uTools 的 workArea 不随任务栏显隐刷新，只反映进程启动时的状态
// （electron#6312：display-metrics-changed 也不响应任务栏变化）。
//
// 判据是「光标此刻是否压在条带上」+「距上次压上多久」，而不是单纯的「光标现在在哪」——
// 后者修不掉这个 bug（v1.9.1）：任务栏弹出后，光标一旦离开，任务栏就带着收回动画缩回去；
// 而光标从任务栏移到别处**必然**经过条带之外的区域，于是「已弹出」立刻被判成「已收起」，
// 挂件当场落回、和收回动画打架，表现就是「任务栏都消失了，挂件还留在上面」。
//
// 让位/落回采用两个不同阈值：
//  让位 —— 光标压在任务栏那条边上（atEdge）或条带内（inStrip）时**立即**算弹出，挂件马上让位；
//  落回 —— 光标离开条带后，再等 TB_HIDE_DELAY 让它落回。这个短窗要 > 任务栏收回动画时长，
//        否则挂件会在任务栏还在收的时候就抢着落回，和动画打架（= v1.9.1「任务栏没了挂件还在」的反向形态）。
// 早期实现是单一 TB_MIN_SHOW=3000ms，让位和落回共用一个窗口：结果是光标早离开了，挂件还愣在原地
// 最多 3 秒才落回（实测复现：250ms 离开、6740ms 才落回），用户感知即「避让后不归位」。
// 「压在条带上点任务栏图标」也算 atEdge/inStrip，本身就是在按用户自己的任务栏，挂件替它让位同样成立。
let tbLastEdge = -Infinity // 最近一次光标压在任务栏条带内的时刻（-Infinity → 首次必判未弹出，不会因初值 0 溢出）
const TB_HIDE_DELAY = 500 // 光标离开条带后维持让位的时长（> 收回动画 ~300ms，又不至于让人等）
function liveTaskbarPopped(info, edge, thickness) {
  if (!thickness) return false
  const s = cursorOnTaskbar(info, edge, thickness)
  const now = Date.now()
  // 光标此刻在任务栏上（贴边拉出 or 压在条带里点按钮）→ 立即让位，并刷新「离开时刻」基准
  const onTaskbar = s.atEdge || s.inStrip
  if (onTaskbar) tbLastEdge = now
  // 在任务栏上 → 弹出；刚离开但收回动画还没走完（<=TB_HIDE_DELAY）→ 仍算弹出；否则已收起
  return onTaskbar || now - tbLastEdge <= TB_HIDE_DELAY
}

// 任务栏基本情况：
//  常显 → workArea 已有内缩：edge/thickness 就是内缩量，popped 恒为 true（一直占位）
//  自动隐藏 → workArea 内缩为 0，方向/厚度读注册表，此刻是否弹出看光标
//
// ⚠️ 自动隐藏的那条分支**只对主屏成立**，别拿去判断副屏：
//   · 注册表 StuckRects3 只描述主屏任务栏，副屏那根（Win11 随设置出现在各屏，
//     「在所有显示器上显示任务栏」才出现）在注册表里根本没有对应记录；
//   · 光标弹出判据也不可分屏 —— getCursorScreenPoint 给的是全虚拟桌面坐标，
//     只能靠 bounds 判断落在哪块屏，本身没问题，但拿主屏的 edge/thickness
//     去套副屏，厚度/方向都可能不对；
//   · 真要靠注册表管副屏，得按「显示器序号 ↔ StuckRects<N>」对号入座，
//     而 pairing 既不可靠、Win11 上还常常只有一条 StuckRects3，绕不过去。
//   所以副屏一律按「workArea 内缩」判断（见 taskbarBase 的 insets 分支）。
//   代价：副屏任务栏若设成自动隐藏，其收起时不再让位、弹出时也不避让；
//   但它只要常显，workArea 内缩照旧生效 —— 这比原来「把主屏的任务栏当成副屏的」安全得多。
//
// infoIn：可选，调用方已按锚点取好「目标显示器」时传入。不传则取主屏，
//   保持「主屏」这一默认语义（taskbarState / syncTaskbarWatch 等就靠它）。
function taskbarBase(infoIn) {
  const info = infoIn || displayInfo()
  const b = info.bounds
  const wa = info.wa
  const insets = {
    left: Math.round(wa.x - b.x),
    top: Math.round(wa.y - b.y),
    right: Math.round((b.x + b.width) - (wa.x + wa.width)),
    bottom: Math.round((b.y + b.height) - (wa.y + wa.height)),
  }
  let edge = ''
  let thickness = 0
  for (const k of ['left', 'top', 'right', 'bottom']) {
    if (insets[k] > thickness) { edge = k; thickness = insets[k] }
  }
  if (edge) return { info: info, edge: edge, thickness: thickness, autoHide: false, popped: true }
  // 没内缩 → 任务栏不在可用区里（自动隐藏且已收起，或本机没有任务栏）：读注册表拿方向与厚度
  const tb = taskbarFromRegistry()
  if (!tb.edge) return { info: info, edge: '', thickness: 0, autoHide: false, popped: false }
  const t = tb.size ? Math.max(0, Math.round(tb.size / info.scaleFactor)) : 0
  return {
    info: info,
    edge: tb.edge,
    thickness: t,
    autoHide: t > 0,
    popped: liveTaskbarPopped(info, tb.edge, t),
  }
}

// 任务栏「当前」状态（供设置页展示）：visible = 正在占位（常显 / 自动隐藏已弹出）/ hidden = 已自动收起
// 自动隐藏的情形下「已收起」只在最后一次贴边满 TB_MIN_SHOW 之后才成立 —— 光标离开并不能证明它收了，
// 只能等；看不到它从何判断，见 liveTaskbarPopped 的注释。设置页每 2s 取一次，会看到这个状态稍晚翻转
// 无参 = 看**主屏**任务栏（设置页展示的就是主屏那一根）。副屏任务栏见 taskbarBase 的注释。
function taskbarState() {
  const tb = taskbarBase()
  if (!tb.edge) return { state: 'none', edge: '', thickness: 0 }
  return { state: tb.popped ? 'visible' : 'hidden', edge: tb.edge, thickness: tb.thickness }
}

// 实际可用于摆放挂件的区域 = 系统工作区（常显任务栏已被排除）+ 四边「贴边间距」。
// 自动隐藏的任务栏 workArea 不会跟着变，所以它此刻正弹出时，这里自己按注册表厚度让位；
// 收起时不让位（挂件可以贴满边）。「自动避让任务栏」关掉则不跟随。
// 判定只针对**挂件所在那块屏**（见下方 taskbarBase(info)）。
// cfgIn：可选，调用方已读过配置时传入，避免重复读存储（读存储在 uTools 里是同步的）
function usableArea(x, y, cfgIn) {
  const cfg = cfgIn || readConfig()
  const info = displayInfo(x, y)
  const wa = info.wa
  const m = {
    top: Math.max(0, Number(cfg.edgeTop) || 0),
    right: Math.max(0, Number(cfg.edgeRight) || 0),
    bottom: Math.max(0, Number(cfg.edgeBottom) || 0),
    left: Math.max(0, Number(cfg.edgeLeft) || 0),
  }
  if (cfg.avoidTaskbar !== false) {
    // 只看挂件所在的这块屏（info 来自上面按锚点的 displayInfo）。
    // ⚠️ 这里必须传 info，不能再让 taskbarBase 默认取主屏 —— 原实现拿主屏的
    // taskbarBase() 去比 sameDisplay(info, tb.info)，挂件在副屏时这句恒为 false，
    // 于是副屏任务栏无论常显还是自动隐藏弹出都拿不到让位量：表现就是挂件被拖到
    // 副屏最下沿时卡住 / 回弹，「无法移到屏幕最下面」（副屏 + 隐藏任务栏 才暴露）。
    const tb = taskbarBase(info)
    if (tb.edge && tb.autoHide && tb.popped) {
      m[tb.edge] = Math.max(m[tb.edge], tb.thickness)
    }
  }
  // 避让滚动条：只影响右边缘（最大化窗口的纵向滚动条在右侧），
  // 与手动 edgeRight 取较大值，不冲突
  if (cfg.scrollGapOn) {
    const gap = Math.max(0, Number(cfg.scrollGapPx) || 0)
    m.right = Math.max(m.right, gap)
  }
  if (!m.top && !m.right && !m.bottom && !m.left) return wa
  return {
    x: wa.x + m.left,
    y: wa.y + m.top,
    width: Math.max(1, wa.width - m.left - m.right),
    height: Math.max(1, wa.height - m.top - m.bottom),
  }
}
// 按当前锚点重新摆一次窗口（改开关/间距，或任务栏状态变化后立刻生效）
function repositionFromAnchor() {
  if (!winAlive()) return false
  try {
    const sz = win.getSize()
    const pos = win.getPosition()
    const winS = isFinite(sz[0]) ? sz[0] : WIN_PAD * 2 + BASE_MIN
    const wa = usableArea(pos[0] + winS / 2, pos[1] + winS / 2)
    const p = anchorToRect(wa, winS, readAnchor())
    setWidgetPos(p)
    // 主动挪完窗口必须同步页面：否则菜单仍按旧位置摆，贴错边或朝屏幕外展开
    pushSnapped()
    return true
  } catch (err) {
    logErr('[whale][anchor] 重新摆放挂件失败', err && err.message)
    return false
  }
}

// ── 任务栏 / 显示器变化监听 ──
// 每 250ms 采样一次「显示器 + 可用区 + 任务栏此刻是否弹出」，有变化就按锚点重摆。
// 任务栏那条边用 taskbarBase(info)（自动隐藏时看光标，且只看挂件所在那块屏），
// 可用区/显示器变化则覆盖改分辨率、改缩放、换屏这些情况。
// 「自动避让任务栏」关掉或挂件不存在时不轮询。
const WATCH_MS = 250, LITE_WATCH_MS = 1000
let watchTimer = null
let watchSig = ''
// 兜底显示的定时器句柄（createWidget 里排，WIDGET_AUTOSHOW_MS 后触发）。
// 必须持句柄：窗口被销毁重建时若不取消，旧定时器虽被 winAlive() 挡住不会误显示，
// 但它会白占一个 WIDGET_AUTOSHOW_MS 的计时并让句柄无法回收。destroyWidget / 插件退出时一并清。
let autoShowTimer = null
function clearAutoShow() {
  if (autoShowTimer) { clearTimeout(autoShowTimer); autoShowTimer = null }
}
// 「子窗 ready 消息丢了」的兜底 init 推送定时器（createWidget 的加载完成回调里排）。
// 必须持句柄、并在页面真的就绪（pushInit 被调用）时撤销：真机日志显示一次「打开挂件」
// init 会被推两遍 —— ready 一遍、300ms 兜底又一遍，而 init 里带的是整池素材（共享角色池
// 实测 52MB base64），等于把最贵的一次搬运做两次。
// 光靠「pushInit 里撤销」不够：真机 14:09 那次的时序是 ready(+138ms) 先到、创建回调
// (+549ms) 后到，撤销撤的是空句柄，回调随后照样把兜底排上 —— 所以要配合下面的 initPushed。
// 为什么仍然不在 pushInit 开头「见过标志就直接 return」：页面自己重新加载后会再发一次 ready
// 来要配置，那种去重会把那次也吞掉，挂件就永远停在空白。
const INIT_FALLBACK_MS = 300
let initFallbackTimer = null
// 本窗口的 init 是否已经推过（页面 ready 到过一遍）。
// 只用于「晚到的创建回调还要不要排兜底」：真机日志里回调比 ready 晚了 400ms，
// 那种时序下 pushInit 的撤销动作撤的是个空句柄，回调随后又把兜底排上，同一个窗口仍推两遍。
// 注意不能在 pushInit 内部用这个标志去重 —— 页面重新加载后会再发 ready 来要配置，
// 吞掉那次挂件就永远空白。
let initPushed = false
function clearInitFallback() {
  if (initFallbackTimer) { clearTimeout(initFallbackTimer); initFallbackTimer = null }
}
function scheduleInitFallback() {
  clearInitFallback()
  initFallbackTimer = setTimeout(function () {
    initFallbackTimer = null
    try { pushInit() } catch (err) { logErr('[whale][widget] 兜底 init 推送失败', err && err.message) }
  }, INIT_FALLBACK_MS)
}
// 上一次「由宿主按锚点摆出来的」位置。判 `moved` 不能拿上一 tick 的位置当基准：
// 用户拖拽期间位置一直在变，等拖完（此刻位置与上一 tick 不同）任务栏状态再变，
// moved 就会把这次重摆当成「用户还在拖」而吞掉；把基准改成「上次吸附落点」，
// 则拖拽中移动（≠ 上次落点）依旧被拦，真需要重摆时（窗口仍在落点上）不会再被误拦。
let snappedPos = ''
// 把窗口按锚点摆到 p，并记下这次落点当基准
function setWidgetPos(p) {
  win.setPosition(Math.round(p.x), Math.round(p.y))
  snappedPos = Math.round(p.x) + ',' + Math.round(p.y)
}
// —— 宿主侧穿透兜底：光标在窗口外 → 强制穿透 ——
// 双权威分工：窗口矩形**内**的命中（鲸鱼轮廓 / 气泡 / 菜单伸进留白的部分）一律由页面精确判定，
// 宿主只在「指针已不在矩形内」这一个方向上做权威，且只强制 true，绝不替页面判 false。
// 为什么必须有这一条：页面的接管/交还全靠 pointermove / pointerleave 驱动。一旦窗口卡在「可交互」态
// 而指针已经离开（forward 钩子被摘掉、或指针贴着屏幕边移走不再派发事件），页面既收不到 move 也收不到
// leave，就再也不会下发 ignore=true —— 实测约 1/5 概率残留，窗口一直挡住下层应用。页面那条看门狗
// 只救反方向（自认穿透、实际卡死点不着），补不了这一侧。
// 限频：值缓存已是 true 时 applyIgnoreMouse 会去重，但「缓存 true、窗口实际仍可交互」正是要救的场景，
// 故对同一值做限频重申（≤CURSOR_REASSERT_MS 一次），不能每 tick 都重登记窗口样式（WATCH_MS=250ms）。
const CURSOR_REASSERT_MS = 2500
let cursorAssertAt = 0
function cursorGuardTick() {
  // 拖拽中指针必然短暂越出窗口：此刻强推穿透会掐断后续 pointerup，拖拽收不了尾（抱出屏外时尤其明显）
  if (dragFrozen) return
  let p = null
  let b = null
  try { p = utools.getCursorScreenPoint() } catch (err) {}
  try { b = win.getBounds() } catch (err) {}
  if (!shouldForcePass(p, b)) return
  if (ignoreMouseVal === true) {
    const now = Date.now()
    if (!reassertDue(now, cursorAssertAt, CURSOR_REASSERT_MS)) return
    cursorAssertAt = now
    // 重申走 ensureWindowStyles 而不是只调 setIgnoreMouseEvents：后者会重新登记窗口样式，
    // 可能把置顶/跳任务栏一起打掉，重申时必须连带补回（理由见 ensureWindowStyles 头部注释）
    ensureWindowStyles()
    return
  }
  applyIgnoreMouse(true)
  // 刚改过值也记一笔：下一拍不必再重申一次（否则每次强推后 250ms 都要多登记一遍样式）
  cursorAssertAt = Date.now()
  // 页面此刻可能还认为窗口「可交互」（它根本没收到 leave）：不通知的话，回来悬停时页面发的 false
  // 会被它自己的 lastIgnoreSent 去重吞掉，窗口就一直点不着。故回告页面把本地缓存对齐到已落地的 true
  sendToWidget('whale:force-pass')
}
function watchTick() {
  if (!winAlive()) return
  // 窗口存在但不可见时不取光标：任务栏轮询的唯一光标来源是 taskbarBase → getCursorScreenPoint，
  // 隐藏态（最小化 / 显示桌面 / 切虚拟桌面 / 被连带 hide）继续问只会拿到过期值并可能误触发重摆。
  // 可见后下一 tick 照常采样；watchSig 保留，隐藏期间任务栏/显示器变化在恢复后仍能被识别。
  if (!nativeSamplingVisible()) return
  try {
    // 穿透兜底与「自动避让任务栏」无关：这一拍无论避让开关如何都要先跑（见 cursorGuardTick）
    cursorGuardTick()
    if (!watchTaskbarOn) return
    const sz = win.getSize()
    const pos = win.getPosition()
    const s = isFinite(sz[0]) ? sz[0] : WIN_PAD * 2 + BASE_MIN
    const x = isFinite(pos[0]) ? pos[0] : 0
    const y = isFinite(pos[1]) ? pos[1] : 0
    const info = displayInfo(x + s / 2, y + s / 2)
    // 传 info 而不是让 taskbarBase 取主屏：挂件在副屏时，主屏任务栏的弹出状态
    // 与挂件的可用区无关，拿它当签名会误触发重摆（副屏上任务栏纹丝不动却跟着抖）。
    const tb = taskbarBase(info)
    const sig = [info.id, info.bounds.x, info.bounds.y, info.bounds.width, info.bounds.height,
      info.wa.x, info.wa.y, info.wa.width, info.wa.height, tb.edge, tb.popped ? 1 : 0].join(',')
    // 窗口位置 ≠ 上次吸附落点 → 要么用户正在拖拽，要么拖完还没吸附（drag-end 会摆一次并刷新基准）
    const moved = !!snappedPos && (x + ',' + y) !== snappedPos
    if (sig === watchSig) return
    const first = !watchSig
    watchSig = sig
    // 首次只记基线；拖拽中不抢位置，避免和操作打架
    if (first || moved) return
    log('[whale][taskbar] 可用区变化，按锚点重摆挂件', sig)
    clearLiveScaleCtx()
    repositionFromAnchor()
  } catch (err) {
    // 轮询体失败必须留痕：这里静默的话，避让任务栏会「莫名不生效」而无从取证。
    // 250ms 高频下同键重复会被 log.js 的抑制窗口折叠，不会刷爆日志
    logErr('[whale][taskbar] 任务栏轮询失败', err && err.message)
  }
}
let watchTaskbarOn = true // 当前配置是否开着「自动避让任务栏」（只决定这一拍跑不跑避让部分）
function syncTaskbarWatch() {
  const c = readConfig(), alive = winAlive(), on = c.avoidTaskbar !== false, lite = c.liteMode === true
  // 极简模式把这一拍从 250ms 降到 1s：它同时承载穿透兜底与任务栏避让，不能停，
  // 但 4 次/秒的取光标 + 窗口几何在低配机上是实打实的开销。配置变了就重建定时器，
  // 否则开关切换后仍按旧频率跑（本函数只在窗口生命周期 / 配置变更时调用，重建无副作用）。
  if (watchTimer) { clearInterval(watchTimer); watchTimer = null }
  // 避让重新打开时清掉旧签名：签名里混着任务栏状态，关掉期间没采过样，拿旧值比会误判成「刚变化」而重摆一次
  if (on && !watchTaskbarOn) watchSig = ''
  watchTaskbarOn = on
  // 定时器的启动条件只认「窗口活着」：250ms 这一拍同时承载宿主侧穿透兜底（cursorGuardTick），
  // 那条兜底与避让开关无关 —— 关掉避让也必须继续跑，否则残留穿透就回来了
  if (!alive) return
  watchSig = ''
  snappedPos = ''
  watchTimer = setInterval(watchTick, lite ? LITE_WATCH_MS : WATCH_MS)
  watchTick() // 立刻建立基线
}

// 挂件基准尺寸：clamp(122, min(250, min(workW,workH)*0.28) * scale, 625)
function baseSize(wa, scale) {
  const s = clampNum(scale, MIN_SCALE, MAX_SCALE, 1.3)
  let base = Math.min(BASE_CAP, Math.min(wa.width, wa.height) * 0.28) * s
  base = Math.min(BASE_MAX, Math.max(BASE_MIN, base))
  // 挂件本体不能超出屏幕工作区（窗口留白可越界，透明且点击穿透，不影响）
  const maxFit = Math.min(wa.width, wa.height) - 8
  return Math.round(Math.min(base, Math.max(BASE_MIN, maxFit)))
}

// 窗口尺寸 = 挂件本体 + 四周留白
function winSize(wa, scale) {
  return baseSize(wa, scale) + WIN_PAD * 2
}

// 挂件本体在窗口内居中：窗口左上角 -> 挂件本体左上角
function widgetOrigin(winX, winY) { return { x: winX + WIN_PAD, y: winY + WIN_PAD } }
// 挂件本体左上角 -> 窗口左上角
function winOrigin(wx, wy) { return { x: wx - WIN_PAD, y: wy - WIN_PAD } }
// 窗口边长 -> 挂件本体边长
function widgetSide(winS) { return winS - WIN_PAD * 2 }

// 挂件本体到工作区上/下边缘的空白（px）。窗口留白只有 WIN_PAD，超出的部分落在屏幕外、
// 菜单摆过去也看不见 —— 挂件贴屏幕上边时菜单必须改向下方展开（见 floating-page.js 的 positionMenu）
function spaceAround(wa, winX, winY, winS) {
  const s = widgetSide(winS)
  const wt = winY + WIN_PAD // 挂件本体上缘
  return {
    up: Math.max(0, Math.round(wt - wa.y)),
    down: Math.max(0, Math.round(wa.y + wa.height - (wt + s))),
  }
}
// 当前挂件四周的上下空白（随初始数据下发给页面）；窗口不存在时给 null，页面按旧行为兜底
function widgetSpace() {
  if (!winAlive()) return null
  try {
    const sz = win.getSize()
    const pos = win.getPosition()
    const winS = isFinite(sz[0]) ? sz[0] : WIN_PAD * 2 + BASE_MIN
    const x = isFinite(pos[0]) ? pos[0] : 0
    const y = isFinite(pos[1]) ? pos[1] : 0
    const s = widgetSide(winS)
    return spaceAround(usableArea(x + winS / 2, y + WIN_PAD + s / 2), x, y, winS)
  } catch (err) { return null }
}

// 把当前的「横向贴哪边 + 上下空白」推给页面：页面的 menu 依赖这两个值决定贴窗口哪条边、朝上还是朝下展开。
// 凡是**宿主主动挪窗口**的路径（任务栏/显示器变化、改间距、复位位置）都要推一次，
// 否则页面还拿旧值摆菜单 —— 菜单会贴错边、或朝屏幕外展开而看不见。
// 与 ipc.js 的 whale:drag-end 回推共用一个事件名（whale:snapped），页面侧只需一套处理
function pushSnapped() {
  if (!winAlive()) return
  const anchor = readAnchor()
  sendToWidget('whale:snapped', {
    hAnchor: anchor.hAnchor,
    vAnchor: anchor.vAnchor,
    flipped: flippedOf(anchor),
    space: widgetSpace(),
  })
}

// 把「挂件本体」矩形限制在工作区内（留白可越界）
function clampWidget(wa, wx, wy, s) {
  return {
    x: Math.min(Math.max(wx, wa.x), Math.max(wa.x, wa.x + wa.width - s)),
    y: Math.min(Math.max(wy, wa.y), Math.max(wa.y, wa.y + wa.height - s)),
  }
}

// 锚点 → 窗口左上角坐标（锚点净距离以「挂件本体」边缘为准）
function anchorToRect(wa, winS, anchor) {
  const s = widgetSide(winS) // 挂件本体边长
  const a = anchor || defaultAnchor()
  const wx = a.hAnchor === 'left' ? wa.x + a.hDist : wa.x + wa.width - s - a.hDist
  const wy = a.vAnchor === 'top' ? wa.y + a.vDist : wa.y + wa.height - s - a.vDist
  const c = clampWidget(wa, wx, wy, s)
  return winOrigin(c.x, c.y)
}

// 拖拽结束：中心点进入吸附区（默认各边 1/4 宽，设置页可调）→ 贴左/右、上/下（净距离 0）；
// 中间区域保留自由位（记录离最近边净距离）。横纵独立 → 四角可组合。
// 「关闭吸附」时两轴都走自由分支：位置照样以「最近边 + 净距离」记锚点，能原样还原，只是不再贴边。
// 入参/出参均为「窗口」坐标；内部换算到挂件本体做判定
function snapRect(wa, winX, winY, winW) {
  const cfg = readConfig()
  const snap = cfg.snapMode !== 'off'
  // 吸附区宽度占可用区的比例；异常值回默认 1/4
  const r = Number(cfg.snapRatio) / 100
  const zone = r > 0 && r < 0.5 ? r : 0.25
  const s = widgetSide(winW)
  const o = widgetOrigin(winX, winY)
  let x = o.x, y = o.y
  const cx = x + s / 2
  const cy = y + s / 2
  let hAnchor, hDist, nx = x
  if (snap && cx < wa.x + wa.width * zone) {
    hAnchor = 'left'; hDist = 0; nx = wa.x
  } else if (snap && cx > wa.x + wa.width * (1 - zone)) {
    hAnchor = 'right'; hDist = 0; nx = wa.x + wa.width - s
  } else {
    const leftDist = x - wa.x
    const rightDist = wa.x + wa.width - (x + s)
    if (leftDist <= rightDist) { hAnchor = 'left'; hDist = Math.round(leftDist) }
    else { hAnchor = 'right'; hDist = Math.round(rightDist) }
    nx = x
  }
  let vAnchor, vDist, ny = y
  if (snap && cy < wa.y + wa.height * zone) {
    vAnchor = 'top'; vDist = 0; ny = wa.y
  } else if (snap && cy > wa.y + wa.height * (1 - zone)) {
    vAnchor = 'bottom'; vDist = 0; ny = wa.y + wa.height - s
  } else {
    const topDist = y - wa.y
    const bottomDist = wa.y + wa.height - (y + s)
    if (topDist <= bottomDist) { vAnchor = 'top'; vDist = Math.round(topDist) }
    else { vAnchor = 'bottom'; vDist = Math.round(bottomDist) }
    ny = y
  }
  const c = clampWidget(wa, nx, ny, s)
  const wp = winOrigin(c.x, c.y)
  return { x: wp.x, y: wp.y, anchor: { hAnchor, hDist, vAnchor, vDist } }
}

// 朝向（是否镜像）：锚在左 → 翻转，锚在右 → 不翻 —— 保证鲸鱼始终朝屏幕内侧。
// snapRect 的自由分支记的是「离最近的那条边」，所以 hAnchor 本身就编码了「挂件中心在中线的哪一侧」，
// 不必再算一次中线：自由摆放也能跟着位置翻转（关闭吸附后同样生效）。
// 另：缩放的不动点也用它选边（翻转侧保持挂件左缘不动、否则右缘），所以自由位缩放也不会朝边缘挤。
function flippedOf(anchor) {
  return !!anchor && anchor.hAnchor === 'left'
}

function winAlive() {
  try { return !!win && !win.isDestroyed() } catch (err) { return false }
}
// 页面可见态（子窗 visibilitychange 经 preload 上报）。document.hidden 能覆盖
// 「最小化 / 显示桌面 / 切虚拟桌面」这类原生 isVisible() 不一定翻的不可见态。
let pageHidden = false
function setPageHidden(hidden) { pageHidden = hidden === true }
// 光标采样可见性（纯函数）：任一信号判不可见就跳过，避免隐藏态取光标后把 ignore=false 接管上。
// visible=false 覆盖 win.hide / 被 uTools 连带隐藏；minimized=true 单独判，
// 因为 Windows 最小化时 isVisible() 不保证为 false；pageHidden 覆盖虚拟桌面等页面级隐藏。
function canSampleCursor(state) {
  const s = state || {}
  if (s.visible === false) return false
  if (s.minimized === true) return false
  if (s.pageHidden === true) return false
  return true
}
// 原生窗口信号取不到时按「可见」处理：宁可保持原有探测频率，也不因 API 缺失漏探测。
// 虚拟桌面这类 isVisible() 不一定反映的状态由 pageHidden 兜住。
function nativeSamplingVisible() {
  let visible = true
  let minimized = false
  try {
    if (win && typeof win.isVisible === 'function') visible = win.isVisible() !== false
    if (win && typeof win.isMinimized === 'function') minimized = win.isMinimized() === true
  } catch (err) {}
  return canSampleCursor({ visible, minimized, pageHidden })
}
// 暴露当前窗口实例（供 IPC 层做几何读写；调用前先用 winAlive() 判断）
function getWindow() { return win }

function applyOnTop(onTop) {
  if (!winAlive()) return
  try { win.setAlwaysOnTop(!!onTop, 'screen-saver') } catch (err) {}
  try { if (onTop && win.moveTop) win.moveTop() } catch (err) {}
}

// 置顶「静默失效」的补救：每次调用都无条件把配置要的位重申一遍。
// 为什么要有这一条：WS_EX_TOPMOST 只会在「Windows 重新登记窗口样式」时被顺带冲掉
// （真机看到的带动者：指针进出鲸鱼 → setIgnoreMouseEvents 重写 GWL_EXSTYLE），
// 而冲掉之后没有任何东西会把它安回来 —— applyOnTop 只挂在配置变更上，用户没改配置就
// 永远不会再跑一次（真机取证：onTop=true，窗口实测 ex=0x08080020，TOPMOST 位没了，
// 表现就是「置顶开关明明开着，挂件却被别的窗户压住」）。
// 为什么不用 win.isAlwaysOnTop() 做「不一致才修」的守卫（这是被真机否证过的弯路）：
// 同一时刻 Win32 实测 topmost=False，宿主却报 isAlwaysOnTop()=true —— 它返回的是
// Electron 自己记的缓存位，不是窗口实时样式，守卫会被它骗成永远「跳过」，等于没修。
// 那会不会抖？不会：本函数只由「已经改过窗口样式」的路径带着跑，而那些路径各自有去重
// （穿透切换只在值真变时下发，show()/开菜单本身就低频），一次 SetWindowPos 也不重绘。
function ensureOnTop() {
  if (!winAlive()) return
  const onTop = readConfig().onTop !== false
  try { win.setAlwaysOnTop(onTop, 'screen-saver') } catch (err) {
    logErr('[whale][widget] 重申置顶失败', err && err.message)
  }
}

// 重新声明「不在任务栏显示」。
// 为什么必须补：skipTaskbar 虽是创建期选项，但窗口以 focusable:false 建时，Windows 下
// 任务栏隐藏有一半靠这个状态的「隐含效果」；运行时一旦 setFocusable(true)（菜单借焦点，
// 见 ipc.js 的 whale:input-focus）或 show()/moveTop() 让 Windows 重新登记窗口样式，
// 任务栏图标就会冒出来（表现为悬停可见挂件缩略图），此后也不会自动消失。
// 故凡是「切换可聚焦性」「重新显示」的路径，都要再安一次。
function ensureSkipTaskbar() {
  if (!winAlive()) return
  // 方法不可用是预期分支（uTools 未透传原生方法），但有返值可查才能在用户取证时
  // 一眼区分「没生效」与「压根没这个方法」——前者是 uTools 的锅，后者要换方案。
  if (typeof win.setSkipTaskbar !== 'function') {
    log('[whale][widget] setSkipTaskbar 不可用，任务栏图标由 uTools 层控制')
    return false
  }
  try {
    win.setSkipTaskbar(true)
    return true
  } catch (err) {
    logErr('[whale][widget] setSkipTaskbar 调用失败', err && err.message)
    return false
  }
}

// 重复下发当前的鼠标穿透态（含 forward 钩子）。
// 真机实证：窗口卡在 WS_EX_TRANSPARENT(0x20) 时页面拿不到任何鼠标事件 —— 悬停不出 ☰、
// 点击/右键全无响应；外部清掉 0x20 立即恢复。Electron 在 Windows 上把 forward:true 实现为
// 一条转发鼠标消息的钩子，而窗口失焦 / 被遮挡 / 切换 focusable 时钩子可能被摘掉，
// WS_EX_TRANSPARENT 这个样式位却留在窗口上：页面再也收不到 pointermove，而页面的悬停接管
// 全靠 pointermove 驱动 → 永远出不来（页面侧另有一条低频光标探测看门狗，见 floating-page.js）。
// 样式位本身也会被上述调用重登记时冲掉（页面缓存以为还是穿透、于是不再下发）。
// 故凡是重登记样式的路径都顺手把当前穿透态重新装一遍：值没变也要重发，这正是「重申」的意义。
// 缓存未建立 / 缓存属于旧窗口时跳过（新窗口应由页面重新下发，不能沿用旧窗口的值）。
function reassertIgnoreMouse() {
  if (!winAlive() || ignoreMouseVal === null || ignoreMouseWin !== win) return
  try {
    win.setIgnoreMouseEvents(ignoreMouseVal, { forward: true })
  } catch (err) {
    ignoreMouseVal = null // 下发失败别把错值留在缓存里，否则下一次也不会重试
    logErr('[whale][widget] 重申鼠标穿透失败', err && err.message)
  }
}

// 窗口样式的统一重申入口：置顶 + 不在任务栏。
// 为什么合在一处：这几位在 Windows 上是**同一次「重新登记窗口样式」里一起掉的**
// （setFocusable / show / moveTop / setIgnoreMouseEvents 都会触发），所以凡是触发过这类
// 调用的路径，都要把几位一起安回来；分开放的话迟早只记得其中一个
// （事实就是：skipTaskbar 早就有 ensureSkipTaskbar 兜着，置顶一直没人管，于是静默失效）。
// 新增「会重登记样式」的调用时改这里，别在调用点抄一遍。
function ensureWindowStyles() {
  if (!winAlive()) return
  reassertIgnoreMouse()
  ensureOnTop()
  ensureSkipTaskbar()
}

// 悬停穿透：鼠标移到挂件外的透明留白时放开点击，让点击落到挂件底下的窗户上。
// 值没变就不下发 —— 页面在鼠标移动时高频上报，重复调用纯属浪费（这条去重原先在 ipc.js，
// 挪过来是因为「下发穿透」本身会让 Windows 重新登记窗口样式，紧跟着重申样式才修得到位）。
// 缓存按窗口实例失效：窗口重建后新窗口默认不穿透，必须重新下发一次。
let ignoreMouseWin = null
let ignoreMouseVal = null
function applyIgnoreMouse(ignore) {
  if (!winAlive()) { ignoreMouseWin = null; ignoreMouseVal = null; return }
  if (win !== ignoreMouseWin) { ignoreMouseWin = win; ignoreMouseVal = null }
  const want = !!ignore
  if (want === ignoreMouseVal) return
  ignoreMouseVal = want
  // 真正下发在 reassertIgnoreMouse（ensureWindowStyles 的第一步）：setIgnoreMouseEvents
  // 会重登记窗口样式，置顶 / 任务栏必须紧跟着重申，所以统一走这一条出口
  ensureWindowStyles()
}

// 注意：窗口级 win.setOpacity() 在 Windows 上不能用于本挂件——本窗口是
// transparent:true 的分层透明窗，调用 setOpacity 会让渲染层失效（整窗不显示，
// 即使再设回 1.0 也不恢复，只能销毁重建）。透明度改为页面根元素 CSS opacity，
// 由 floating-page.js 的 applyConfig 消费。

// 显式放开窗口最小尺寸：Windows 无边框/不可调整窗可能被钳制在创建时尺寸，
// 导致 setSize 放大有效、缩小无效。窗口边长 = 挂件本体(base) + 四周留白(WIN_PAD)。
function applySizeBounds() {
  if (!winAlive()) return
  const minS = WIN_PAD * 2 + BASE_MIN - 40   // 允许缩到 base 下限以下一点（实际 base 已夹在 ≥122）
  const maxS = WIN_PAD * 2 + BASE_MAX + 80
  try { if (typeof win.setMinimumSize === 'function') win.setMinimumSize(Math.round(minS), Math.round(minS)) } catch (err) {}
  try { if (typeof win.setMaximumSize === 'function') win.setMaximumSize(Math.round(maxS), Math.round(maxS)) } catch (err) {}
}

let lastWidgetError = ''
function setWidgetError(msg) {
  lastWidgetError = msg ? String(msg) : ''
  if (msg) logErr('[whale][widget]', msg)
  else log('[whale][widget] floating page loaded OK')
}
function getWidgetError() { return lastWidgetError || null }

// 确保挂件可见：
//  - 无存活窗口 → 创建
//  - 引用存活但窗口实际不可见 → 销毁重建。hideMainWindow() 会连带隐藏本插件用
//    createBrowserWindow 创建的窗口，且隐藏是异步的；若此时只调 show() 未必能恢复
//    （窗口引用仍「存活」，但已被 uTools 层面隐藏），故必须重建。
//  - focusable 与期望不一致 → 销毁重建（该选项只能在创建时指定）
//  - 已可见 → 置顶；focus 模式额外 show() 抢回前台焦点，让 uTools 主窗失焦自动隐藏
// opts.focus：是否要求挂件夺焦（true=「显示挂件」模式；false=设置窗需同时可见）；
//            不传则沿用当前窗口的 focusable，供 toggleWidget 等内部调用。
function ensureWidget(opts) {
  const w = ensureWidgetInner(opts)
  // 每次「确保显示」都对一次监听状态：窗口可能是上次就活着、没走 createWidget 的路径，
  // 不补这一次的话「自动避让任务栏」的轮询压根不会启动。
  syncTaskbarWatch()
  return w
}

function ensureWidgetInner(opts) {
  const wantFocus = opts && typeof opts.focus === 'boolean' ? opts.focus : winFocusable
  if (winAlive()) {
    if (winFocusable !== wantFocus) {
      log('[whale][widget] 焦点需求变化，重建挂件窗口', winFocusable, '->', wantFocus)
      destroyWidget()
      return createWidget(wantFocus)
    }
    let visible = null // null = 无法探知可见性
    try { if (typeof win.isVisible === 'function') visible = !!win.isVisible() } catch (err) { visible = null }
    if (visible !== false) {
      // 已可见：默认仅置顶（避免抢走设置窗口焦点）；focus 模式或无法探知时补 show()
      if (wantFocus || visible === null) { try { win.show() } catch (err) {} }
      try { if (win.moveTop) win.moveTop() } catch (err) {}
      ensureWindowStyles() // show()/moveTop() 会重新登记窗口样式，任务栏图标和置顶位都可能在此冒/掉
      return win
    }
    // 刚创建不久：可能仍在显示过程中，先 show() 一次，避免误判为「被隐藏」而重建
    if (Date.now() - winCreatedAt < 300) {
      try { win.show() } catch (err) {}
      try { if (win.moveTop) win.moveTop() } catch (err) {}
      ensureWindowStyles()
      return win
    }
    log('[whale][widget] 挂件引用存活但不可见，销毁重建')
    destroyWidget()
  }
  return createWidget(wantFocus)
}

// 创建挂件窗口（调用方需保证当前无存活窗口）
// focusable：true = 挂件显示时抢走前台焦点（供「显示挂件」模式，靠 uTools 原生
//            「主窗失焦自动隐藏」把设置窗收起）；false = 挂件只显示不夺焦（设置窗需同时可见）
function createWidget(focusable) {
  const wantFocus = !!focusable
  // 新窗口从「未上报」开始；页面 preload 会立刻推一次 document.hidden，之后由 visibilitychange 维护
  pageHidden = false
  const cfg = readConfig()
  const wa = usableArea(undefined, undefined, cfg) // 复用上面这次读，别再读一遍存储
  const size = winSize(wa, cfg.scale)
  const anchor = readAnchor()
  const pos = anchorToRect(wa, size, anchor)
  const url = floatingUrl()
  const onTop = cfg.onTop !== false
  log('[whale][widget] createBrowserWindow', { url, size, x: pos.x, y: pos.y, preload: 'preload/floating.js', onTop })
  let created = false
  initPushed = false // 新窗口：兜底资格重新生效（上一个窗口推过 init 不算在这上面）
  try {
    win = utools.createBrowserWindow(url, {
      width: size,
      height: size,
      x: Math.round(pos.x),
      y: Math.round(pos.y),
      frame: false,
      transparent: true,
      backgroundColor: '#00000000',
      thickFrame: false,
      hasShadow: false,
      roundedCorners: false,
      resizable: false,
      fullscreenable: false,
      enableLargerThanScreen: true, // 透明留白允许越出屏幕
      // 先不显示：等页面把配置（含自定义形象本体）落地后再由页面调 show()。
      // 不这么做的话窗口一创建就把 floating.html 的「首帧」亮出来 —— 此时 whale:init 还没到，
      // 页面画的是随包内置形象（DSniang1），随后 applyConfig/applySkin 才换成用户设置的形象，
      // 表现为「打开插件先闪一下内置形象」。窗口无法设置创建时透明度，只能靠延后显示规避
      show: false,
      // 显式给最小/最大尺寸：否则 Windows 下无边框窗可能被钳制在“创建时尺寸”，
      // 表现为放大有效、缩小无效。窗口 = 挂件本体(base) + 四周留白(WIN_PAD)。
      minWidth: WIN_PAD * 2 + BASE_MIN - 40,
      minHeight: WIN_PAD * 2 + BASE_MIN - 40,
      maxWidth: WIN_PAD * 2 + BASE_MAX + 80,
      maxHeight: WIN_PAD * 2 + BASE_MAX + 80,
      skipTaskbar: true,
      // 关键：挂件窗口的可聚焦性按进入方式决定 ——
      //  - false（both/settings）：挂件只显示、不抢焦点，uTools 主窗（设置窗口）保有焦点，
      //    不会被自动隐藏，避免「设置窗口闪一下消失」；Windows 下亦隐含 skipTaskbar。
      //  - true（widget）：挂件一显示就抢走前台焦点，uTools 主窗随即失焦并按原生行为自动隐藏
      //    （不需要 outPlugin()/hideMainWindow() —— outPlugin 会把插件退出到后台致
      //    「打开设置」唤不回，hideMainWindow 会连带隐藏本窗口）。
      focusable: wantFocus,
      alwaysOnTop: onTop,
      alwayOnTop: onTop, // uTools 类型里的拼写，两个都给
      title: '小鲸鱼余额挂件',
      autoHideMenuBar: true,
      webPreferences: {
        // uTools 要求 preload 也是「相对于插件根目录」的路径（dev=public/，打包=dist/）
        preload: 'preload/floating.js',
        zoomFactor: 1,
        // 恒开（原先取 utools.isDev()）：打包版与开发版一致，焦点在挂件上按 Ctrl+Shift+I 均可调试
        devTools: true,
      },
    }, function () {
      log('[whale][widget] createBrowserWindow callback: 页面加载完成')
      try { applySizeBounds() } catch (err) {}
      try { win.show() } catch (err) {}
      try { applyOnTop(readConfig().onTop !== false) } catch (err) {}
      ensureWindowStyles() // show() 之后补一次，防止 uTools 在显示阶段重置窗口样式（置顶 + 任务栏）
      // 兜底：即使子窗 ready 消息丢失，加载完成后也推一次初始数据。
      // 页面一旦发来 ready（走 pushInit）这个定时器就被撤销，不会两遍；
      // 反过来（真机那种时序：ready 先到、回调晚 400ms 才到）这里就不能再排 ——
      // 那时 pushInit 的撤销已经撤了个空句柄，再排等于同一个窗口推两遍 init + 搬两遍整池
      if (!initPushed) scheduleInitFallback()
    })
    created = true // 窗口已成功创建，后续设置失败不应丢弃该引用
    winFocusable = wantFocus
    try { applySizeBounds() } catch (err) {}
    try { win.show() } catch (err) {}
    try { applyOnTop(onTop) } catch (err) {}
    ensureSkipTaskbar() // 创建参数里的 skipTaskbar 未必被 uTools 透传，这里显式再声明一次
    // 兜底显示：正常路径由页面在落地配置后调 show()（避免首帧露出内置形象，见上面的 show:false）。
    // 但页面若因资产缺失、JS 报错、preload 未加载等原因始终没就绪，窗口会永远不可见 ——
    // 那比「闪一下」糟得多。给一个充裕的兜底（页面真的异常时早该到了），
    // 由 winAlive() 保证那时窗口没被销毁重建过
    autoShowTimer = setTimeout(function () {
      autoShowTimer = null
      if (!winAlive()) return
      try {
        if (typeof win.isVisible !== 'function' || !win.isVisible()) win.show()
      } catch (err) {}
      // show() 会让 Windows 重新登记窗口样式；这条路径本来就罕见（页面没就绪），
      // 不补重申的话坏状态会一直挂着，直到用户鼠标进出挂件才被顺带修好
      ensureWindowStyles()
    }, WIDGET_AUTOSHOW_MS)
    setWidgetError('')
    syncTaskbarWatch() // 挂件就位后开始跟随任务栏显隐（「自动避让任务栏」关掉则不轮询）
    scheduleMidnightRefresh() // 零点把「今日」统计换成新的一天
    // 注意：uTools 返回的定制窗口「不包含 BrowserWindow / webContents 实例事件」，
    // 因此这里不能用 win.webContents.on('did-fail-load') 等；错误只能靠创建回调与 try/catch。
  } catch (err) {
    if (!created) { win = null }
    setWidgetError('createBrowserWindow 抛出异常: ' + errMsg(err))
  }
  return win
}

// 销毁挂件窗口：真正销毁，下次「显示」会重新从磁盘加载最新 floating.html 并重新初始化
function destroyWidget() {
  if (winAlive()) {
    // 仅 hide 会复用旧页面；销毁可让挂件页面/配置改动即时生效
    try { if (typeof win.destory === 'function') win.destory(); else if (typeof win.close === 'function') win.close(); } catch (err) {}
    try { win.hide() } catch (err) {}
  }
  win = null
  pageHidden = false
  // 兜底显示定时器属于「上一个窗口」：重建后的窗口会自己排新的，旧的必须撤销
  clearAutoShow()
  clearInitFallback() // 同上：旧窗口的兜底不能让它在销毁后又推一次 init（新页面有自己的 ready）
  clearLiveScaleCtx()
  clearMidnightRefresh() // 窗口没了，跨零点刷新也没人收；下次创建时重排
  // 必须一起清拖拽冻结态：窗口没了，页面侧 `drag` 也随之消失，再没有任何路径会调 dragEnd 来解冻。
  // 若留着 dragFrozen=true，重建后的新窗口从出生起就是冻结的 —— 之后滚轮/设置页改大小
  // 全被 applyScaleToWindow 拦下并记进 dragPendingScale（永远等不到 drag-end 来补做），
  // 表现为「挂件再也调不了大小」。这种重建在拖拽中途就可能发生（ensureWidgetInner 改焦点、
  // 设置页重置后重建），不是理论情况。这里直接复用 endDragSession 的重置，别再抄一份字段清单。
  endDragSession()
  // 复位 ipc 侧「已请求显示」标志：窗口没了，页面重建后会重新 do-init 再发一次 whale:show，
  // 不复位的话该请求被去重吞掉，挂件要等满 WIDGET_AUTOSHOW_MS 兜底才出现（体感像「卡了一下」）。
  callResetWidgetShown()
  syncTaskbarWatch() // 窗口没了 → 停掉任务栏轮询
}

// 插件进程真正结束时的统一清理（services.js 的 onPluginOut(isKill) 调，与 stopOnQuit 并列）。
// **不销毁窗口**（uTools 自己会收，见 services.js 那里的注释），只收拾本模块持有的宿主侧定时器：
//   1. 任务栏轮询（250ms）—— 进程不退时它会一直跑
//   2. 兜底显示定时器 —— WIDGET_AUTOSHOW_MS 内退出的话还在计时
//   3. 实时缩放的一帧槽位（rAF + setTimeout 竞速）
// 为什么值得单独写：这几处此前只散落在各自的「停止条件」里（destroyWidget / need=false），
// 插件退出走的不是那些路径，句柄就留在原地。改成集中一处，往后新增定时器只需往这里补一行。
function dispose() {
  if (watchTimer) { clearInterval(watchTimer); watchTimer = null }
  clearAutoShow()
  clearInitFallback()
  clearMidnightRefresh()
  cancelLiveScaleSlot()
}

// 切换挂件显隐（供「切换挂件」指令 / 全局快捷键调用），返回切换后的可见状态
function toggleWidget() {
  if (winAlive()) {
    try {
      if (win.isVisible()) { destroyWidget(); return false }
    } catch (err) {}
  }
  ensureWidget()
  return true
}

// 显示当前挂件窗口（由页面在首帧就绪后调 show 触发，见 createWidget 的 show:false）。
// 窗口不存在（已被销毁 / 尚未创建）时什么都不做：那说明这次显示已无意义，
// 重新创建会走 ensureWidget，其页面同样会在就绪后自己调 show
function show() {
  if (!winAlive()) return
  try { win.show() } catch (err) {}
  // 显示这一步同样会让 Windows 重新登记样式：创建期安好的置顶位可能就在这一下掉掉，
  // 而「页面就绪后自己 show()」是每次打开挂件都会走的，不补这一次的话
  // 置顶只能靠创建期那一次运气。
  ensureWindowStyles()
}

function sendToWidget(channel) {
  if (!winAlive()) return false
  try {
    const args = Array.prototype.slice.call(arguments, 1)
    // uTools 官方约定：主窗口 → 独立窗口只能用 win.webContents.send
    win.webContents.send(channel, ...args)
    return true
  } catch (err) {
    logErr('[whale][widget] sendToWidget 失败:', channel, err && err.message)
    return false
  }
}

function pushInit() {
  // 页面已经就绪（这条就是它发来的 ready 触发的）→ 撤销「ready 丢了」的兜底，
  // 免得同一个窗口把整份 init（含几十 MB 素材）再搬一遍；同时记下「这个窗口推过了」，
  // 让晚到的创建回调不再排兜底（真机时序：ready 比回调早 400ms）
  clearInitFallback()
  initPushed = true
  const cfg = configForWidget()
  const anchor = readAnchor()
  const space = widgetSpace()
  const balance = getCachedBalance()
  const timer = cfg.timerPersistOn ? readTimer() : null
  // 极简：气泡 / 音效都已关，不搬这两份大 base64（退出极简时由 saveConfig 补推，见 settings/config.js）
  const sounds = cfg.lite ? null : getSoundData(), skin = getSkinData()
  const bubbles = cfg.lite ? [] : getBubbleData()
  const models = getModelsPayload()
  // 「专注与待办」一个开关，这里只在开启时给待办快照（v1.16 起不再随 init 下发专注统计）
  const todo = cfg.todoOn ? readTodo() : null
  const payload = {
    config: cfg,
    anchor: { hAnchor: anchor.hAnchor, vAnchor: anchor.vAnchor, flipped: flippedOf(anchor) },
    // 挂件到工作区上下边缘的空白：页面据此决定菜单向上还是向下展开（屏幕外的留白放不下菜单）
    space: space,
    balance: balance,
    // 计时状态：仅当「计时保存」开启时恢复（关闭时不回推，页面按默认清空处理）
    timer: timer,
    // 自定义音效本体（base64 data URL；无自定义时两段均为 null）
    sounds: sounds,
    // 自定义挂件形象本体（base64 data URL；未导入时为空串，页面回退内置形象）
    skin: skin,
    // 自定义气泡图片本体（base64 data URL 数组；空数组时页面回退内置 rua.webp）
    bubbles: bubbles,
    // 多厂商模型列表（含内置 DeepSeek 那条）+ 主显示模型
    models: models,
    // 待办清单：只在「显示待办」开启时推（关着时页面连分组都不建，少一份无用数据）
    todo: todo,
    // 待办条数上限：页面在提交前先判一次（满额时宿主会静默丢弃 add），单一来源是 constants.js 的 TODO_MAX
    todoMax: TODO_MAX,
    // 专注统计与每日目标：待办开关开着才发（专注轮次只跟着待办记账），
    // 挂件拿它给「最近」行补一句「今日 N 轮 · M 分」，统计层其余部分仍不回挂件
    focusStats: cfg.todoOn ? focusStatsPayload() : null,
  }
  sendToWidget('whale:init', payload)
  // 共享角色图池（台词 randimg 段的图）不并进 init，而且只推**清单**不推本体：
  // 整池本体实测 39MB 原图 / 52MB base64，读盘 + base64 + 跨进程克隆全压在 init 的同步段里，
  // 正是「打开挂件卡一下」的大头（宿主与子窗还各常驻一份）。改推清单后首帧只搬几百字节，
  // 本体由页面抽到哪张按 id 单张来要（whale:randimg → whale:randimg-data）。
  // 通道仍排在 init 之后：让首帧先出画面。极简不发：气泡已关，清单 / 单张图都没人用
  if (readConfig().liteMode !== true) queueSharedSkinsPush()
}

function queueSharedSkinsPush() {
  setTimeout(function () {
    if (!winAlive()) return
    sendToWidget('whale:shared-skins', getSharedManifest())
  }, 0)
}

function pushConfig() {
  sendToWidget('whale:config', configForWidget())
}

// 待办变更回推（设置页增删改、挂件页勾选/设专注都走这里）。
// 与 pushConfig 分开：待办是独立存储键，改它不该顺带把整份配置再推一遍（极简下待办全暂停，不推）
function pushTodo() {
  if (readConfig().liteMode === true) return // 极简：待办在挂件里全暂停，不再推整份清单
  sendToWidget('whale:todo', readTodo())
}

// 专注统计回推（记录新一轮 / 设置页刷新时调用）。窗口真源在 constants.FOCUS_STATS_DAYS
function focusStatsPayload() {
  const cfg = readConfig()
  const state = readFocus()
  const summary = summarizeFocus(state, todayKey(), FOCUS_STATS_DAYS)
  return { summary, goal: cfg.focusGoal || 0 }
}
function pushFocusStats() {
  if (readConfig().liteMode === true) return
  sendToWidget('whale:focus-stats', focusStatsPayload())
}

// 跨零点刷新：挂件「今日 N 轮 / 分钟」是宿主按 todayKey() 算好的快照，零点后不重推
// 就会一直显示昨天的数字（页面自己不会跨日重算）。只排「到下一个本地零点 +1s」一次，
// 触发后重排 —— 不用 setInterval：改系统时间 / 夏令时下 24h 轮询会逐渐漂移。
let midnightTimer = null
function clearMidnightRefresh() {
  if (midnightTimer) { clearTimeout(midnightTimer); midnightTimer = null }
}
function scheduleMidnightRefresh() {
  clearMidnightRefresh()
  const d = new Date()
  d.setHours(24, 0, 1, 0)
  midnightTimer = setTimeout(function () {
    midnightTimer = null
    try { pushFocusStats() } catch (err) { logErr('[whale][widget] 跨零点刷新专注统计失败', err && err.message) }
    scheduleMidnightRefresh()
  }, Math.max(1000, d.getTime() - Date.now()))
}

// 实时缩放上下文：连续 __live 调用间缓存，避免每帧同步 IPC 读窗口状态
// （getPosition/getSize/getDisplayNearestPoint 在 uTools 中都是同步往返，高频下卡顿）
let liveScaleCtx = null // { pivotX, pivotY, wa, anchor }
function clearLiveScaleCtx() { liveScaleCtx = null }

// —— 拖拽会话 ——
// 拖拽期间**冻结一切缩放**：窗口正被拖着走，同时在改尺寸会让人分不清是拖还是缩，
// 吸附落点也不可预期。用户反馈的「拖动时不由自主变大、大小描述却不变」就是这条路径：
// 拖拽中的滚轮事件（触控板尤其容易误触）触发了实时缩放，而实时缩放不写存储、不回推配置，
// 于是窗口变大了、scale 描述还停在旧值。
// 冻结而非丢弃：拖拽期间来的缩放请求只记最后一个目标值，drag-end 时补一次，
// 保证「松手后大小确实是我滚出来的那个」的预期不落空。
let dragFrozen = false
let dragPendingScale = null
let dragWinSize = 0 // 拖拽期窗口宽度缓存：见 beginDragSession

function beginDragSession() {
  dragFrozen = true
  dragPendingScale = null
  // 拖拽会挪窗口并阻断缩小；上次实时缩放的「已落定档位」作废，
  // 否则松手后同样的 scale 会被去重逻辑挡掉、窗口停在拖拽前的尺寸（曾踩）
  lastLiveScale = null
  // 已排队但还没执行的那一帧实时缩放一并丢弃：它带着拖拽前的不动点，
  // 拖拽开始后再落地会把窗口拉回拖前位置（与 dragMoveTo 抢 setPosition）
  cancelLiveScaleSlot()
  pendingLiveScale = null
  // 拖拽期尺寸被 dragFrozen 锁死（applyScaleToWindow 一律拒绝改尺寸），不可能中途变化，
  // 所以在会话开始读一次就够。原先 dragMoveTo 每帧都 win.getSize() —— 那是同步 IPC 往返，
  // 拖拽时每秒要付 ~60 次，且每次都拿到同一个值，纯属白烧。
  try {
    const sz = winAlive() ? win.getSize() : null
    dragWinSize = (sz && isFinite(sz[0])) ? sz[0] : WIN_PAD * 2 + BASE_MIN
  } catch (err) {
    dragWinSize = WIN_PAD * 2 + BASE_MIN
  }
  clearLiveScaleCtx() // 拖拽会把窗口挪到别处，旧的实时缩放不动点/工作区缓存一律作废
}

// 结束拖拽会话：返回拖拽期间被冻结的最后一个缩放目标（无则 null），由调用方决定何时补做
function endDragSession() {
  dragFrozen = false
  const pending = dragPendingScale
  dragPendingScale = null
  dragWinSize = 0
  clearLiveScaleCtx()
  dragWin = null
  dragPosKey = ''
  return pending
}

// —— 拖拽期窗口几何缓存 ——
// drag-move 每帧一次 IPC，宿主侧要算「挂件中心落在哪个可用区」。usableArea() 内部会
// readConfig + getDisplayNearestPoint +（自动隐藏任务栏时）问注册表，全是同步往返，
// 每帧跑一遍就是卡顿的主因。拖拽期间这几项都不会变，缓存一次即可；
// 只有跨显示器时才失效重算 —— 各屏可用区/间距本来就不同，跨屏不重算会贴错边。
let dragWin = null // { s, wa }
let dragPosKey = ''
function dragGeometry(winX, winY, winS) {
  const s = widgetSide(winS)
  if (dragWin && dragWin.s === s) {
    const cx = winX + WIN_PAD + s / 2
    const cy = winY + WIN_PAD + s / 2
    if (cx >= dragWin.wa.x && cx <= dragWin.wa.x + dragWin.wa.width
      && cy >= dragWin.wa.y && cy <= dragWin.wa.y + dragWin.wa.height) {
      return { s, wa: dragWin.wa }
    }
  }
  const wa = usableArea(winX + WIN_PAD + s / 2, winY + WIN_PAD + s / 2)
  dragWin = { s, wa }
  return { s, wa }
}

// 拖拽中挪窗口：算完目标位置就 setPosition。
// 与上一次完全相同的位置直接跳过 —— 拖拽帧率高于指针实际位移时（触控板/高刷屏常见），
// 相邻帧的目标位置经常一模一样，跳过能省掉一次同步 IPC。
function dragMoveTo(winX, winY) {
  if (!winAlive()) return
  try {
    // 用 drag-begin 时缓存的尺寸，不再每帧 win.getSize()（同步 IPC，是拖拽延迟的主因）
    const winS = dragWinSize || WIN_PAD * 2 + BASE_MIN
    const x = Number(winX), y = Number(winY)
    if (!isFinite(x) || !isFinite(y)) return
    const g = dragGeometry(x, y, winS)
    const wgt = widgetOrigin(x, y) // 目标挂件左上角
    // 限制「挂件本体」在工作区内；透明留白可越界，不影响
    const c = clampWidget(g.wa, wgt.x, wgt.y, g.s)
    const wp = winOrigin(c.x, c.y)
    const rx = Math.round(wp.x)
    const ry = Math.round(wp.y)
    const key = rx + ',' + ry
    if (key === dragPosKey) return
    dragPosKey = key
    win.setPosition(rx, ry)
  } catch (err) {}
}

// 拖动滑块时的实时缩放：宿主侧再做一层帧合并。
// 页面已用 rAF 合帧，但「快滑」时几乎每帧都跨档，setBounds 次数仍等于帧率，
// 加上窗口重绘本身的开销，Windows 上表现为屏幕闪烁/闪动。这里把请求收进
// pendingLiveScale，用 rAF 保证「每帧最多一次 setBounds」，且只取最新值
// —— 合并掉中间帧不影响手感（人眼也分辨不出），但重绘次数被硬压在刷新率内。
// ⚠️ 不能同步执行：原注释说的「避免主窗不可见时 rAF 被节流」在实时缩放下不成立 ——
//    缩放时窗口必定可见且正在被操作。节流只会发生在窗口隐藏时，而那时本就无需缩放。
// 上一档已落定的实时 scale，用于跳过同档重复请求
let lastLiveScale = null
// rAF 走 window 取用（ESLint 的 preload 环境只声明了 node + window，没铺 browser 全局）：
// preload 跑在渲染进程里，window.requestAnimationFrame 一定存在；万一被裁剪则退化为 setTimeout
const rafFn = (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function')
  ? window.requestAnimationFrame.bind(window)
  : function (fn) { return setTimeout(fn, 16) }
const cafFn = (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function')
  ? window.cancelAnimationFrame.bind(window)
  : clearTimeout
let pendingLiveScale = null
let liveScaleRaf = 0
let liveScaleTimer = 0
// rAF 在窗口被遮挡时会被 Chromium 暂停（挂件常被别的窗口盖住），
// 只靠 rAF 会「排队的那一帧永远不执行」→ 拖动中不实时、松手才落库（正是待修的症状）。
// 用 setTimeout 与 rAF 竞速：谁先到谁执行，另一个被取消，保证最坏 ~16ms 内一定落地。
function cancelLiveScaleSlot() {
  if (liveScaleRaf) { cafFn(liveScaleRaf); liveScaleRaf = 0 }
  if (liveScaleTimer) { clearTimeout(liveScaleTimer); liveScaleTimer = 0 }
}
function flushLiveScale() {
  cancelLiveScaleSlot()
  const n = pendingLiveScale
  pendingLiveScale = null
  if (n === null || !isFinite(n)) return
  if (dragFrozen) { dragPendingScale = n; return } // 排队期间进了拖拽，转交 drag-end 补做
  applyScaleToWindow(n, false)
}
function scheduleLiveScale() {
  if (liveScaleRaf || liveScaleTimer) return
  liveScaleRaf = rafFn(flushLiveScale)
  liveScaleTimer = setTimeout(flushLiveScale, 16)
}
function queueLiveScale(s) {
  const n = Number(s)
  if (!isFinite(n)) return
  if (dragFrozen) { dragPendingScale = n; return } // 拖拽中冻结，drag-end 后补做
  if (n === lastLiveScale) return // 同一档重复请求：setBounds 是纯粹的重绘浪费
  lastLiveScale = n
  pendingLiveScale = n
  scheduleLiveScale()
}

// 缩放：以鲸鱼角为不动点重算窗口尺寸/位置（判定均基于挂件本体矩形）
// persist=false（实时拖动）：复用 liveScaleCtx，只做一次 setBounds，不写存储
// persist=true（松手提交）：从窗口读真实状态，写 anchor
function applyScaleToWindow(scale, persist) {
  if (!winAlive()) return
  // 拖拽中一律不改尺寸：窗口正在被拖动，改尺寸会与拖拽争抢 setPosition，
  // 表现为「拖着拖着变大」且吸附落点乱跳。请求留给 drag-end 补做。
  // ⚠️ 这里是拖拽冻结的**最终防线**，页面侧那道 `drag.active` 只拦本地滚轮手势。
  //    本函数还兜着 saveCfg(commit=true)（设置页滑块 / 菜单 / whale:config 广播）——
  //    那条路径不经页面滚轮 handler，页面侧拦不到。所以两处判据职责不同、不可合并，
  //    删掉本条会让「拖拽中改大小」重新变成静默丢请求。
  // ⚠️ 两种 persist 都要记下来，不能只记实时那种：
  //    已落库的改动（设置页滑块、whale:config 广播）persist=true 进来，
  //    若在这里直接 return 而不记录，这个缩放请求就彻底消失 ——
  //    用户拖完发现挂件大小没跟上，而设置页/存储里已经是新值，正是反方向的「大小描述不一致」。
  if (dragFrozen) { dragPendingScale = Number(scale); return }
  try {
    let pivotX, pivotY, wa, anchor
    if (!persist && liveScaleCtx) {
      // 实时模式：复用缓存的不动点、workArea、anchor（缩放过程中都不变）
      pivotX = liveScaleCtx.pivotX
      pivotY = liveScaleCtx.pivotY
      wa = liveScaleCtx.wa
      anchor = liveScaleCtx.anchor
    } else {
      // 持久化模式或首次实时：从窗口读取真实状态
      // 优先 getBounds（{x,y,width,height}），回退 getPosition+getSize（[x,y] / [w,h]）
      let bx = 0, by = 0, bw = WIN_PAD * 2 + BASE_MIN
      try {
        if (typeof win.getBounds === 'function') {
          const b = win.getBounds()
          bx = isFinite(b.x) ? b.x : bx
          by = isFinite(b.y) ? b.y : by
          bw = isFinite(b.width) ? b.width : bw
        } else {
          const pos = win.getPosition()
          const sz = win.getSize()
          bx = isFinite(pos[0]) ? pos[0] : bx
          by = isFinite(pos[1]) ? pos[1] : by
          bw = isFinite(sz[0]) ? sz[0] : bw
        }
      } catch (err) { logErr('[whale][scale] 读取窗口几何异常', err && err.message) }
      const oldS = widgetSide(bw) // 旧挂件本体边长
      const wl = bx + WIN_PAD, wt = by + WIN_PAD // 旧挂件左上
      wa = usableArea(wl + oldS / 2, wt + oldS / 2)
      anchor = readAnchor()
      // 不动点：左吸附→挂件左缘 x，否则→挂件右缘 x；顶部→上缘 y，否则→下缘 y
      pivotX = flippedOf(anchor) ? wl : wl + oldS
      pivotY = anchor.vAnchor === 'top' ? wt : wt + oldS
    }
    const newWin = winSize(wa, scale)
    const newS = widgetSide(newWin)
    // 基于不动点反算挂件左上角
    const nwl = flippedOf(anchor) ? pivotX : pivotX - newS
    const nwt = anchor.vAnchor === 'top' ? pivotY : pivotY - newS
    const c = clampWidget(wa, nwl, nwt, newS)
    const wp = winOrigin(c.x, c.y)
    // 缩放同样要刷新吸附落点基准：否则下一次任务栏/显示器变化会被 moved 误判成「用户还在拖」而跳过
    snappedPos = Math.round(wp.x) + ',' + Math.round(wp.y)
    // uTools createBrowserWindow 的窗口在 resizable:false 时，运行时 setSize/setBounds
    // 可能被底层忽略（表现为拖动滑块无反应、只能重启生效）。临时放开 resizable，
    // 改完再锁回，避免用户手动拖拽边缘 resize。
    try { if (typeof win.setResizable === 'function') win.setResizable(true) } catch (err) {}
    const hasSetBounds = typeof win.setBounds === 'function'
    const rx = Math.round(isFinite(wp.x) ? wp.x : 0)
    const ry = Math.round(isFinite(wp.y) ? wp.y : 0)
    const rw = Math.round(isFinite(newWin) ? newWin : WIN_PAD * 2 + BASE_MIN)
    if (hasSetBounds) {
      try {
        win.setBounds({ x: rx, y: ry, width: rw, height: rw })
      } catch (err) {
        win.setSize(rw, rw)
        win.setPosition(rx, ry)
      }
    } else {
      win.setSize(rw, rw)
      win.setPosition(rx, ry)
    }
    try { if (typeof win.setResizable === 'function') win.setResizable(false) } catch (err) {}
    ensureWindowStyles() // setResizable 也会让 Windows 重新登记窗口样式，置顶和任务栏两位一起补
    // 读回校验：尺寸未按预期变化时报警（历史上曾因 setBounds 参数 NaN 静默失败）
    try {
      const after = win.getBounds()
      const aw = isFinite(after.width) ? after.width : 0
      if (Math.abs(aw - rw) > 2) logErr('[whale][scale] resize 未生效！期望', rw, '实际', aw)
    } catch (err) {}
    if (!persist) {
      // 实时模式：更新缓存不动点为 clamp 后的实际边缘
      liveScaleCtx = {
        pivotX: flippedOf(anchor) ? c.x : c.x + newS,
        pivotY: anchor.vAnchor === 'top' ? c.y : c.y + newS,
        wa, anchor,
      }
    } else {
      // 持久化模式：清除实时缓存，写 anchor
      liveScaleCtx = null
      // 落库路径会从真实几何重算尺寸，实时去重的基准必须一起作废，
      // 否则下一次同档实时请求会被误判为「无变化」而跳过
      lastLiveScale = null
      // 已排队的实时帧同样作废：它按旧的实时不动点算位置，落库后再执行会把
      // 刚写好的 anchor 顶掉（松手瞬间的缩放会被旧位置拉回去）
      cancelLiveScaleSlot()
      pendingLiveScale = null
      const nextAnchor = {
        hAnchor: anchor.hAnchor,
        hDist: anchor.hAnchor === 'left' ? Math.round(c.x - wa.x) : Math.round(wa.x + wa.width - (c.x + newS)),
        vAnchor: anchor.vAnchor,
        vDist: anchor.vAnchor === 'top' ? Math.round(c.y - wa.y) : Math.round(wa.y + wa.height - (c.y + newS)),
      }
      writeAnchor(nextAnchor)
      // 缩放改了窗口尺寸，上下空白（spaceAround）随之变化 —— 页面的菜单靠它判断朝上还是朝下展开。
      // 只在这里（松手提交）推一次：实时拖动路径每帧都推会白烧 60fps 的 IPC。
      pushSnapped()
    }
  } catch (err) {
    logErr('[whale][scale] applyScaleToWindow 异常:', err && err.message, err && err.stack)
  }
}

module.exports = {
  primaryWorkArea,
  usableArea,
  taskbarState,
  repositionFromAnchor,
  syncTaskbarWatch,
  baseSize,
  winSize,
  widgetOrigin,
  winOrigin,
  widgetSide,
  spaceAround,
  clampWidget,
  anchorToRect,
  snapRect,
  flippedOf,
  setWidgetPos,
  winAlive,
  canSampleCursor,
  nativeSamplingVisible,
  setPageHidden,
  getWindow,
  applyOnTop,
  ensureOnTop,
  ensureSkipTaskbar,
  ensureWindowStyles,
  applyIgnoreMouse,
  applySizeBounds,
  getWidgetError,
  ensureWidget,
  destroyWidget,
  // 插件退出时的定时器统一清理（不销毁窗口），services.js 的 onPluginOut(isKill) 调
  dispose,
  toggleWidget,
  show,
  sendToWidget,
  pushInit,
  pushConfig,
  pushTodo, pushFocusStats, queueSharedSkinsPush,
  pushSnapped, clearLiveScaleCtx, createdFocusable: () => winFocusable,
  queueLiveScale,
  applyScaleToWindow,
  beginDragSession,
  endDragSession,
  dragMoveTo,
}

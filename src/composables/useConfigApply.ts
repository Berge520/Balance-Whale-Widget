/*
 * 设置页配置回填：把宿主返回的配置写回本地 cfg。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 首次进入、挂件菜单改设置（宿主推送）、备份恢复、清除数据、保存失败回滚都走这一条路径；
 * 字段多且口径细（每个开关漏回填都会表现为「改完重开又弹回去」），集中一处更好维护。
 *
 * 外部触点全部注入：
 *   - 同值常量按 bundle 传入 —— 它们在 scripts/check-shared.mjs 里是从 App.vue 抠取比对的，必须留在原处；
 *   - 主题重应用 / 模型重拉 / 提醒基线按回调或引用传入；
 *   - 显示常量（TABS / SEARCH_INDEX …）与折叠、量表工具本就跨文件共用，直接 import。
 * 下班倒计时的四个归一化函数只在回填里用，故整段内聚在本文件（含 OFFWORK_WAGE_MAX，
 * 该常量的副本比对已随之下沉到本文件，见 scripts/check-shared.mjs）。
 */
import { ALERT_SOUND_ROLES } from './useSounds'
import { setFoldPrefs } from './useFold'
import { scaleToNum, snapScale } from './useWidgetScale'
import { TABS, SEARCH_INDEX, CORE_TABS, CORE_CARDS, CARD_FOLDS } from '../constants/display'

export function useConfigApply(opts: {
  cfg: any
  applyUtoolsDark: () => void
  applyBg: () => void
  reloadModels: () => void
  notifyViewRef: { value: { syncAlertsBaseline: () => void } | null }
  consts: {
    LOW_ALERT_DEFAULT: Record<string, number>
    LEGACY_BUILTIN_SKINS: string[]
    DEFAULT_SKIN: string
    TIMER_LONG_BREAK_DEFAULT: number
    TIMER_LONG_EVERY_DEFAULT: number
    TIMER_PRESETS_DEFAULT: number[]
    OFFWORK_DEFAULTS: { start: string; end: string; days: number[] }
    SCROLL_GAP_DEFAULT: number
    SNAP_RATIO_DEFAULT: number
    TOKEN_PRICE_DEFAULT: { rate: number; hit: number; miss: number; out: number }
    HISTORY_KEEP: { DEFAULT: number }
    DEFAULT_DSH_PORT: number
  }
}) {
  const cfg = opts.cfg
  const {
    LOW_ALERT_DEFAULT, LEGACY_BUILTIN_SKINS, DEFAULT_SKIN,
    TIMER_LONG_BREAK_DEFAULT, TIMER_LONG_EVERY_DEFAULT, TIMER_PRESETS_DEFAULT,
    OFFWORK_DEFAULTS, SCROLL_GAP_DEFAULT, SNAP_RATIO_DEFAULT,
    TOKEN_PRICE_DEFAULT, HISTORY_KEEP, DEFAULT_DSH_PORT,
  } = opts.consts

  // 外部动作 / 引用按本名接回，下面的回填体保持与搬移前逐字一致
  const applyUtoolsDark = opts.applyUtoolsDark
  const applyBg = opts.applyBg
  const reloadModels = opts.reloadModels
  const notifyViewRef = opts.notifyViewRef

  // 下班倒计时配置归一：与宿主 offwork.js 的 normHm / normDays 同口径（时 0–23、分 0–59、
  // 工作日 0–6 去重升序、空数组回默认周一至周五）。设置页拿不到 preload 模块，只能留一份同值副本
  function normOffworkHm(v: any, dft: string) {
    const s = typeof v === 'string' ? v.trim() : ''
    const m = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(s)
    if (!m) return dft
    return (m[1].length < 2 ? '0' + m[1] : m[1]) + ':' + m[2]
  }
  function normOffworkDays(v: any, dft: number[]) {
    if (!Array.isArray(v)) return dft.slice()
    const out = Array.from(new Set(v.filter((x) => Number.isInteger(x) && x >= 0 && x <= 6))).sort((a, b) => a - b)
    return out.length ? out : dft.slice()
  }
  function normOffworkPayday(v: any) {
    return Number.isInteger(v) && v >= 1 && v <= 31 ? v : 10
  }
  // 时薪（元/小时）：与宿主 offwork.js 的 normWage 同口径 —— 正数、最多两位小数、≤ 100000；
  // 其余（含 0 / 空）一律按「未配置」0 回填，挂件据此隐藏「今日已赚」
  const OFFWORK_WAGE_MAX = 100000
  function normOffworkWage(v: any) {
    const n = Number(v)
    if (!Number.isFinite(n) || n <= 0 || n > OFFWORK_WAGE_MAX) return 0
    if (Math.abs(n * 100 - Math.round(n * 100)) > 1e-6) return 0
    return Math.round(n * 100) / 100
  }

  // applyConfig 每次保存后都会再跑一遍；只有首屏那一次算「注入」，之后都算用户改了折叠默认值。
  // 两者对缓存的处理相反（首屏要让「记住的上次状态」优先，改动要让新默认值立刻生效），故用这个开关区分
  let foldPrefsReady = false

  function applyConfig(c: any) {
    if (!c) return
    // 旧存储里可能是 1.3/1.6 这类非整档倍率：吸附到最近档，保证滑块位置与数字框读数一致
    const s = snapScale(c.scale)
    cfg.scale = s
    cfg.scaleNum = scaleToNum(s)
    cfg.vol = c.vol
    // 提醒音独立音量：宿主已归一化，这里只做类型兜底（缺槽位保留本地默认 = 跟随全局）
    const avs = c.alertVols && typeof c.alertVols === 'object' ? c.alertVols : {}
    for (const r of ALERT_SOUND_ROLES) {
      const av = avs[r]
      if (av && typeof av === 'object') {
        cfg.alertVols[r].vol = typeof av.vol === 'number' && isFinite(av.vol) ? Math.min(1, Math.max(0, av.vol)) : 1
        cfg.alertVols[r].volSet = av.volSet === true
      }
    }
    // 提醒文案：NotifyView 的 textarea 直接读 cfg.alerts，漏了这一步保存后重开设置页会整体显示为空
    const al = c.alerts && typeof c.alerts === 'object' ? c.alerts : {}
    for (const k of Object.keys(cfg.alerts)) {
      cfg.alerts[k] = typeof al[k] === 'string' ? al[k] : ''
    }
    cfg.soundOn = c.soundOn !== false
    cfg.soundSet = c.soundSet
    cfg.usageMode = c.usageMode
    cfg.peakMode = c.peakMode
    cfg.peakRemindOn = c.peakRemindOn !== false
    cfg.bubbleOn = c.bubbleOn
    cfg.hideAmounts = c.hideAmounts === true
    // 按压气泡整份回填（**不能漏**：BubbleView 的整卡数据都来自 cfg.bubble，漏了这步
    // 队列编辑器读到的 items 恒为 []，「加一步 / 删 / 上移」全是点不动的手感 —— 宿主其实已存成功）。
    // 宿主 normBubble 保证出口是稳定形态；这里只做类型兜底，不重新归一化（避免两套口径打架）
    cfg.bubble = c.bubble && typeof c.bubble === 'object'
      ? c.bubble
      : { v: 1, on: false, items: [], lib: [], tapAdvance: false, dwell: 5, dragLines: [], system: {} }
    cfg.menuBtn = c.menuBtn !== false; cfg.liteMode = c.liteMode === true // 缺回填会让开关重开设置页后弹回去
    cfg.onTop = c.onTop !== false
    cfg.lowAlertOn = c.lowAlertOn !== false
    cfg.lowAlertAmount = typeof c.lowAlertAmount === 'number' ? c.lowAlertAmount : LOW_ALERT_DEFAULT.CNY
    cfg.budgetOn = c.budgetOn === true
    cfg.budgetAmount = typeof c.budgetAmount === 'number' ? c.budgetAmount : 0
    cfg.dropAlertOn = c.dropAlertOn === true
    cfg.dropAlertAmount = typeof c.dropAlertAmount === 'number' ? c.dropAlertAmount : 5
    // 内置（随包）/ 历史内置 / 共享角色 id（如 s34330e4aba）一律原样保留 —— 换电脑后配置同步了、
    // 形象没下载时，留住 id 才能在资源卡里认出「正在用的就是这张、点它下载」；打回默认等于悄悄
    // 改掉用户的选择。形态校验与宿主 store.normSkin 同口径
    cfg.skin = c.skin === 'custom' || LEGACY_BUILTIN_SKINS.includes(c.skin) || /^[\w-]{1,40}$/.test(c.skin)
      ? c.skin
      : DEFAULT_SKIN
    cfg.theme = c.theme === 'dark' || c.theme === 'sakura' || c.theme === 'fantasy' ? c.theme : 'default'
    // 界面深浅色回填：非法值按 auto 处理（与宿主 normUiMode 同口径）。
    // 回填后立即重应用：启动首次应用拿的是本地默认 auto，存储里的手动 light/dark 这时才到达，
    // 不重应用要等下一轮 1s 轮询才变对；挂件菜单改 uiMode 经配置推送过来也靠这里即时生效
    cfg.uiMode = c.uiMode === 'light' || c.uiMode === 'dark' || c.uiMode === 'fantasy' ? c.uiMode : 'auto'
    cfg.bgMode = ['deep', 'aurora', 'stars', 'mist', 'polar', 'warm', 'video', 'custom'].includes(c.bgMode)
      ? c.bgMode
      : 'off'
    cfg.bgMediaId = typeof c.bgMediaId === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(c.bgMediaId) ? c.bgMediaId : ''
    cfg.bgScrim = typeof c.bgScrim === 'number' && isFinite(c.bgScrim) ? Math.max(0, Math.min(80, Math.round(c.bgScrim))) : 45
    cfg.bgBlur = typeof c.bgBlur === 'number' && isFinite(c.bgBlur) ? Math.max(0, Math.min(20, Math.round(c.bgBlur))) : 0
    cfg.bgBrightness = typeof c.bgBrightness === 'number' && isFinite(c.bgBrightness)
      ? Math.max(50, Math.min(120, Math.round(c.bgBrightness)))
      : 100
    cfg.bgVignette = typeof c.bgVignette === 'number' && isFinite(c.bgVignette)
      ? Math.max(0, Math.min(100, Math.round(c.bgVignette)))
      : 100
    cfg.bgFit = c.bgFit === 'contain' ? 'contain' : 'cover'
    cfg.bgFocusX = typeof c.bgFocusX === 'number' && isFinite(c.bgFocusX) ? Math.max(0, Math.min(100, Math.round(c.bgFocusX))) : 50
    cfg.bgFocusY = typeof c.bgFocusY === 'number' && isFinite(c.bgFocusY) ? Math.max(0, Math.min(100, Math.round(c.bgFocusY))) : 50
    cfg.bgZoom = typeof c.bgZoom === 'number' && isFinite(c.bgZoom) ? Math.max(100, Math.min(130, Math.round(c.bgZoom))) : 100
    cfg.bootIntroOn = c.bootIntroOn === true
    cfg.bootIntroClean = c.bootIntroClean === true
    cfg.bootIntroSource = c.bootIntroSource === 'media' || c.bootIntroSource === 'css' ? c.bootIntroSource : 'auto'
    cfg.bootIntroMediaId = typeof c.bootIntroMediaId === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(c.bootIntroMediaId)
      ? c.bootIntroMediaId
      : ''
    applyUtoolsDark()
    applyBg()
    cfg.remindSec = c.remindSec === 0 || c.remindSec === 5 || c.remindSec === 15 ? c.remindSec : 8
    cfg.quietOn = c.quietOn === true
    cfg.quietFrom = typeof c.quietFrom === 'string' && c.quietFrom ? c.quietFrom : '23:00'
    cfg.quietTo = typeof c.quietTo === 'string' && c.quietTo ? c.quietTo : '07:00'
    cfg.timeBubbleOn = c.timeBubbleOn !== false
    // 回填时不能漏：漏了的话勾选后重开设置页开关会自己弹回去，看着像没保存
    cfg.updateCheckOn = c.updateCheckOn === true
    cfg.dragLock = c.dragLock === true
    cfg.timerNotifyOn = c.timerNotifyOn !== false
    cfg.timerMailOn = c.timerMailOn !== false
    cfg.timerPersistOn = c.timerPersistOn !== false
    cfg.timerBubblePin = c.timerBubblePin !== false
    cfg.timerBubbleOnly = c.timerBubbleOnly !== false
    // 回填必须带档位校验：不合法的值一律回默认 8，否则 TimerView 的下拉框会空选
    cfg.timerRemindSec = c.timerRemindSec === 0 || c.timerRemindSec === 5 || c.timerRemindSec === 8 || c.timerRemindSec === 15
      ? c.timerRemindSec
      : 8
    cfg.timerSec = typeof c.timerSec === 'number' && c.timerSec > 0 ? Math.round(c.timerSec) : 1500
    cfg.timerNote = typeof c.timerNote === 'string' ? c.timerNote : ''
    cfg.timerBreakMin = typeof c.timerBreakMin === 'number' ? c.timerBreakMin : 5
    // 番茄循环（v1.13.0）：与宿主 store 的归一化同口径（长休 1–60 分钟、每 2–12 轮一次）。
    // **必须回填**：漏了这几行，Setting 页保存后重开开关会自己弹回去，看着像没保存
    cfg.timerPomoOn = c.timerPomoOn === true
    cfg.timerLongBreakMin = typeof c.timerLongBreakMin === 'number' && isFinite(c.timerLongBreakMin)
      ? Math.min(60, Math.max(1, Math.round(c.timerLongBreakMin)))
      : TIMER_LONG_BREAK_DEFAULT
    cfg.timerLongEvery = typeof c.timerLongEvery === 'number' && isFinite(c.timerLongEvery)
      ? Math.min(12, Math.max(2, Math.round(c.timerLongEvery)))
      : TIMER_LONG_EVERY_DEFAULT
    // 到点衔接下一条待办：同理必须回填，否则保存后开关自己弹回去
    cfg.todoAutoNext = c.todoAutoNext === true
    // 快捷时长四档：与宿主 normTimerPresets 同口径（固定 4 档、1–600 分钟、缺项补默认）。
    // 必须回填：TimerView 的四个输入框读的是这里，漏了会「改完重开又变回去」
    cfg.timerPresets = Array.isArray(c.timerPresets)
      ? TIMER_PRESETS_DEFAULT.map((dft, i) => {
        const n = Number(c.timerPresets[i])
        return c.timerPresets[i] == null || c.timerPresets[i] === '' || !isFinite(n)
          ? dft
          : Math.round(Math.min(600, Math.max(1, n)))
      })
      : TIMER_PRESETS_DEFAULT.slice()
    // 待办与计时总开关（v1.13.0）：同样必须回填，否则 FocusView 的开关读不到已存值。
    // 旧配置只有 focusOn 时宿主已在 readConfig 里兜底成 todoOn，这里只管取最终值。
    // v1.16 起不再回填 focusGoal —— 设置页已无每日目标入口，回填一个无消费方的字段只会误导
    cfg.todoOn = c.todoOn === true
    // 下班倒计时（v1.14.0）：九键同样必须回填，否则 OffworkView 的开关 / 时间 / 工作日 / 时薪在重开设置页后看着像没保存
    cfg.offworkOn = c.offworkOn === true
    cfg.offworkStart = normOffworkHm(c.offworkStart, OFFWORK_DEFAULTS.start)
    cfg.offworkEnd = normOffworkHm(c.offworkEnd, OFFWORK_DEFAULTS.end)
    cfg.offworkDays = normOffworkDays(c.offworkDays, OFFWORK_DEFAULTS.days)
    cfg.offworkShowSec = c.offworkShowSec !== false; cfg.offworkBeforeRing = c.offworkBeforeRing === true; cfg.offworkClock12 = c.offworkClock12 === true // 12 小时制：缺回填会让下拉框在重开设置页后弹回 24h
    cfg.offworkRing = c.offworkRing !== false; cfg.ringWidth = ['thin', 'thick'].includes(c.ringWidth) ? c.ringWidth : 'normal'; cfg.ringFollowTheme = c.ringFollowTheme !== false // 外圈粗细带档位校验（非法回默认 normal），圈色默认跟随主题；缺回填会让 LookView 的下拉框空选
    cfg.offworkWeekendOn = c.offworkWeekendOn === true
    cfg.offworkPaydayOn = c.offworkPaydayOn === true
    cfg.offworkPaydayDay = normOffworkPayday(c.offworkPaydayDay)
    cfg.offworkHourlyWage = normOffworkWage(c.offworkHourlyWage)
    // 自定义显示：隐藏列表原样回填（空数组 = 全部显示）。漏了这里，DisplayManager 勾选后
    // 本地 cfg 永远不变，界面看着像「点不动」。
    // 含核心卡片的 Tab 与核心卡片本身一律剔掉：老备份 / 手改配置可能带着它们，
    // 不能让核心卡片被整体藏没（DisplayManager 只在勾选侧禁用，配置回填这道闸不能省）
    cfg.hiddenTabs = Array.isArray(c.hiddenTabs)
      ? c.hiddenTabs.filter((k: any) => typeof k === 'string' && !CORE_TABS.includes(k))
      : []
    cfg.hiddenCards = Array.isArray(c.hiddenCards)
      ? c.hiddenCards.filter((k: any) => typeof k === 'string' && !CORE_CARDS.includes(k))
      : []
    // Tab 顺序同样必须回填：visibleTabs 按 cfg.tabOrder 排序，漏了就「调完顺序重开又变回去」
    cfg.tabOrder = Array.isArray(c.tabOrder)
      ? c.tabOrder.filter((k: any) => typeof k === 'string' && TABS.some((t) => t.key === k))
      : []
    // 置顶卡片同理：漏了就「置顶完重开又掉回去」。只认索引里真实存在的卡片 id，
    // 卸载掉的旧卡 / 手改配置里的野 id 一律剔掉（否则置顶区标题会冒出空 label）
    cfg.pinnedCards = Array.isArray(c.pinnedCards)
      ? c.pinnedCards.filter((k: any) => typeof k === 'string' && !!SEARCH_INDEX[k])
      : []
    // 卡片自定义顺序：只认索引里真实存在、且确实属于该 Tab 的卡；
    // 顺序本身由宿主归一（去重 / 限长），这里再做一道 Tab 归属校验 ——
    // 跨 Tab 的野 key 混进来会让「另一个 Tab 的卡」在排序里占位，补尾时被跳过，用户看着像丢了一张
    const rawOrder = c.cardOrder && typeof c.cardOrder === 'object' && !Array.isArray(c.cardOrder) ? c.cardOrder : {}
    const nextCardOrder: Record<string, string[]> = {}
    for (const t of TABS) {
      const list = rawOrder[t.key]
      if (!Array.isArray(list)) continue
      const valid = list.filter((k: any) => typeof k === 'string' && SEARCH_INDEX[k]?.tab === t.key)
      if (valid.length) nextCardOrder[t.key] = valid
    }
    cfg.cardOrder = nextCardOrder
    // 逐卡默认展开/收起：key 是折叠键（不是卡片键，合并卡两行共用一个），只认表里有的键
    const foldKeys = new Set(Object.values(CARD_FOLDS))
    const rawFolds = c.foldDefaults && typeof c.foldDefaults === 'object' && !Array.isArray(c.foldDefaults) ? c.foldDefaults : {}
    const nextFoldDefaults: Record<string, boolean> = {}
    for (const k of Object.keys(rawFolds)) {
      if (foldKeys.has(k) && typeof rawFolds[k] === 'boolean') nextFoldDefaults[k] = rawFolds[k]
    }
    cfg.foldDefaults = nextFoldDefaults
    cfg.foldRemember = c.foldRemember !== false
    cfg.tabScrollKeep = c.tabScrollKeep === true // 必须回填，否则重开设置页后「记住滚动位置」开关会自己弹回去
    // 推给已挂载的 useFold 实例。initial 只在首屏回填时为 true ——
    // 后续每次保存都会再走一遍 applyConfig，那时是用户真的改了默认值 / 关了记忆，要立刻生效
    setFoldPrefs({ remember: cfg.foldRemember, defaults: cfg.foldDefaults, initial: !foldPrefsReady })
    foldPrefsReady = true
    cfg.enterMode = c.enterMode === 'widget' || c.enterMode === 'settings' ? c.enterMode : 'both'
    cfg.dshNodeDir = typeof c.dshNodeDir === 'string' ? c.dshNodeDir : ''
    cfg.dshKeepAlive = c.dshKeepAlive === true
    cfg.dshAutoRestart = c.dshAutoRestart === true
    cfg.dshElevated = c.dshElevated === true
    // 端口：宿主 store 的 normDshPort 已保证是 1–65535，这里的兜底只为「宿主没给这个键」的旧配置
    cfg.dshPort = typeof c.dshPort === 'number' && c.dshPort >= 1 && c.dshPort <= 65535 ? Math.round(c.dshPort) : DEFAULT_DSH_PORT
    cfg.dshRegistry = typeof c.dshRegistry === 'string' ? c.dshRegistry : ''
    cfg.dshVersion = typeof c.dshVersion === 'string' ? c.dshVersion : ''
    cfg.dshReinstall = c.dshReinstall === true
    cfg.dshNoOpen = c.dshNoOpen !== false
    cfg.dshOpenIn = c.dshOpenIn === 'builtin' ? 'builtin' : 'external'
    // 挂件菜单「对话页」的地址与预设问题：缺回填会让设置页重开后输入框变空（用户以为没保存）
    cfg.dsChatUrl = typeof c.dsChatUrl === 'string' ? c.dsChatUrl : ''
    cfg.dsChatPrompt = typeof c.dsChatPrompt === 'string' ? c.dsChatPrompt : ''
    cfg.dshMarketUrl = typeof c.dshMarketUrl === 'string' ? c.dshMarketUrl : ''
    cfg.dshMarketMirror = c.dshMarketMirror !== false
    cfg.dshMarketRegistry = typeof c.dshMarketRegistry === 'string' ? c.dshMarketRegistry : ''
    cfg.dshMarketOfficial = c.dshMarketOfficial === true
    cfg.dshExportCred = c.dshExportCred === true
    cfg.dshExportNoMod = c.dshExportNoMod !== false
    cfg.avoidTaskbar = c.avoidTaskbar !== false
    cfg.edgeTop = typeof c.edgeTop === 'number' ? c.edgeTop : 0
    cfg.edgeRight = typeof c.edgeRight === 'number' ? c.edgeRight : 0
    cfg.edgeBottom = typeof c.edgeBottom === 'number' ? c.edgeBottom : 0
    cfg.edgeLeft = typeof c.edgeLeft === 'number' ? c.edgeLeft : 0
    cfg.scrollGapOn = c.scrollGapOn === true
    cfg.scrollGapPx = typeof c.scrollGapPx === 'number' ? c.scrollGapPx : SCROLL_GAP_DEFAULT
    cfg.snapMode = c.snapMode === 'off' ? 'off' : 'ratio'
    cfg.snapRatio = typeof c.snapRatio === 'number' ? c.snapRatio : SNAP_RATIO_DEFAULT
    cfg.opacity = typeof c.opacity === 'number' ? c.opacity : 100
    cfg.passThrough = c.passThrough === true
    // 额度：总量与重置周期存配置，已用由账本按周期算（quotaUsed 见下方 computed）
    cfg.quotaTotal = typeof c.quotaTotal === 'number' ? c.quotaTotal : 0
    cfg.quotaReset = c.quotaReset === 'never' || c.quotaReset === 'daily' ? c.quotaReset : 'monthly'
    // 自定义单价：宿主已归一化过，这里只做类型兜底（缺字段回默认值）
    const tp = c.tokenPrice && typeof c.tokenPrice === 'object' ? c.tokenPrice : {}
    const tpNum = (v: any, dft: number) => (typeof v === 'number' && isFinite(v) ? v : dft)
    cfg.tokenPrice.on = tp.on === true
    cfg.tokenPrice.cur = tp.cur === 'USD' ? 'USD' : 'CNY'
    cfg.tokenPrice.rate = tpNum(tp.rate, TOKEN_PRICE_DEFAULT.rate)
    cfg.tokenPrice.hit = tpNum(tp.hit, TOKEN_PRICE_DEFAULT.hit)
    cfg.tokenPrice.miss = tpNum(tp.miss, TOKEN_PRICE_DEFAULT.miss)
    cfg.tokenPrice.out = tpNum(tp.out, TOKEN_PRICE_DEFAULT.out)
    // 按模型覆盖的条目：宿主已清洗过（丢空名、钳范围、截条数），这里只做类型兜底
    cfg.tokenPrice.models = Array.isArray(tp.models)
      ? tp.models.filter((it: any) => it && typeof it === 'object').map((it: any) => ({
          name: String(it.name || ''),
          hit: tpNum(it.hit, TOKEN_PRICE_DEFAULT.hit),
          miss: tpNum(it.miss, TOKEN_PRICE_DEFAULT.miss),
          out: tpNum(it.out, TOKEN_PRICE_DEFAULT.out),
          ...Object.fromEntries(['hit', 'miss', 'out'].flatMap((key) => (
            tpNum(it[key + 'Peak'], NaN) >= 0 ? [[key + 'Peak', it[key + 'Peak']]] : []
          ))),
        }))
      : []
    // 账本历史保留天数：宿主已归一化过，这里只做类型兜底
    cfg.historyKeepDays = typeof c.historyKeepDays === 'number' ? c.historyKeepDays : HISTORY_KEEP.DEFAULT
    // GitHub 加速：开关意图 + IP 表（宿主已清洗过非法条目，这里只做类型兜底）
    cfg.ghAccelOn = c.ghAccelOn === true
    cfg.ghAccelIps = Array.isArray(c.ghAccelIps)
      ? c.ghAccelIps.filter((it: any) => it && typeof it === 'object').map((it: any) => ({ domain: String(it.domain || ''), ip: String(it.ip || '') }))
      : []
    cfg.ghAccelRefreshedAt = typeof c.ghAccelRefreshedAt === 'number' && c.ghAccelRefreshedAt > 0 ? c.ghAccelRefreshedAt : 0
    // 来源开关 + 两段顺序 + 自定义源清单。这里**必须整对象回填**（order / sources / customSources
    // 一个都不能漏）：AccelView 的来源顺序取自 props.cfg.ghAccelSrc.order、源表顺序取自 .sources、
    // 自定义源列表取自 .customSources，漏回填的话落盘后父级 cfg 不变，子组件拿到的 props 仍是旧值 ——
    // 表现就是「点了没反应」或「加一条后列表只剩一条」，而宿主侧读的也是这份 cfg
    const gs = c.ghAccelSrc && typeof c.ghAccelSrc === 'object' ? c.ghAccelSrc : {}
    cfg.ghAccelSrc = {
      doh: gs.doh !== false,
      community: gs.community !== false,
      manual: gs.manual !== false,
      sources: Array.isArray(gs.sources) ? gs.sources.filter((s: any) => typeof s === 'string') : [],
      order: Array.isArray(gs.order) ? gs.order.filter((s: any) => typeof s === 'string') : [],
      customSources: Array.isArray(gs.customSources) ? gs.customSources.filter((s: any) => typeof s === 'string') : [],
    }
    // 形象下载源前缀：宿主已归一化（非法串回空），这里只做类型兜底
    cfg.skinPackSrc = typeof c.skinPackSrc === 'string' ? c.skinPackSrc : ''
    // 内置形象是否参与随机：缺省 true（老配置没有该字段时按「参与」处理，与升级前一致）
    cfg.randomIncludeBuiltin = c.randomIncludeBuiltin !== false
    // 通知渠道：系统通知默认开（沿用旧行为）；邮件通知的服务器/授权码不在这里（走 secrets）
    cfg.notifySystemOn = c.notifySystemOn !== false
    cfg.notifyMailOn = c.notifyMailOn === true
    // 反馈邮件开关：与宿主 store.readConfig 同为 === true；漏回填会让重开设置页时
    // UI 停在首帧默认值，用户明明存过 true 却看着是关的（勾选当下不报错，最难查）
    cfg.notifyFeedbackMailOn = c.notifyFeedbackMailOn === true
    cfg.debugTools = c.debugTools === true
    cfg.mailFrom = typeof c.mailFrom === 'string' ? c.mailFrom : ''
    cfg.mailTo = typeof c.mailTo === 'string' ? c.mailTo : ''
    cfg.mailFromName = typeof c.mailFromName === 'string' ? c.mailFromName : ''
    cfg.mailSubjectPrefix = typeof c.mailSubjectPrefix === 'string' ? c.mailSubjectPrefix : ''
    // 提醒文案模板：宿主回的就是含换行的字符串，原样显示（缺字段/异常值按空处理）
    // 回填完成即等于「已保存状态」，在这里落基线，供「未保存」提示比对
    notifyViewRef.value?.syncAlertsBaseline()
    // 模型列表与主显示也走配置（挂件菜单里切换主显示时会广播过来，本页单选要跟着变）
    reloadModels()
  }

  return { applyConfig }
}

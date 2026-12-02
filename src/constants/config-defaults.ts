/*
 * 设置页本地配置（cfg）的出厂默认值。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这里是纯数据 —— 每个字段一行默认值 + 一行「为什么是这个默认值」的注释，
 * 与回填（composables/useConfigApply.ts）成对：默认值给首帧，回填给宿主真值。
 *
 * 参数里的常量都由 App.vue 传入：它们同时被 scripts/check-shared.mjs 从 App.vue 抠取比对，
 * 必须留在原处（单一来源），故这里只收值、不复制第二份。
 */
import type { WhalePriceModel } from '../types/services'

export function createDefaultConfig(c: {
  LOW_ALERT_DEFAULT: Record<string, number>
  SCROLL_GAP_DEFAULT: number
  SNAP_RATIO_DEFAULT: number
  DEFAULT_SKIN: string
  TIMER_LONG_BREAK_DEFAULT: number
  TIMER_LONG_EVERY_DEFAULT: number
  TIMER_PRESETS_DEFAULT: number[]
  DEFAULT_DSH_PORT: number
  TOKEN_PRICE_DEFAULT: { on: boolean; cur: string; rate: number; hit: number; miss: number; out: number }
  HISTORY_KEEP: { DEFAULT: number }
}) {
  const {
    LOW_ALERT_DEFAULT, SCROLL_GAP_DEFAULT, SNAP_RATIO_DEFAULT,
    DEFAULT_SKIN,
    TIMER_LONG_BREAK_DEFAULT, TIMER_LONG_EVERY_DEFAULT, TIMER_PRESETS_DEFAULT,
    DEFAULT_DSH_PORT, TOKEN_PRICE_DEFAULT, HISTORY_KEEP,
  } = c

  return {
    scale: 1.3,
    scaleNum: 6,
    vol: 0.9,
    // 提醒音独立音量（volSet=false = 未动过滑块，跟随全局音量；拖动即置 true，「恢复默认」复位）
    alertVols: {
      low: { vol: 1, volSet: false },
      budget: { vol: 1, volSet: false },
      peak: { vol: 1, volSet: false },
      pass: { vol: 1, volSet: false },
    },
    soundOn: true,
    soundSet: 'duck',
    usageMode: 'ledger',
    peakMode: 'default',
    peakRemindOn: true,
    bubbleOn: true,
    // 金额遮蔽（挂件上点数字或菜单眼睛切换）：只影响显示，不改任何真实金额
    hideAmounts: false,
    menuBtn: true,
    // 极简：只留余额与形象（关气泡 / 菜单按钮 / 音效 / 计时 / 待办 / 倒计时 / 动画）
    liteMode: false,
    onTop: true,
    lowAlertOn: true,
    lowAlertAmount: LOW_ALERT_DEFAULT.CNY,
    // 今日预算：当日用量超过预算额时提醒（气泡 + 每天一次系统通知），0 = 未设置
    budgetOn: false,
    budgetAmount: 0,
    // 余额大幅波动通知：单次采样余额下降 ≥ 阈值即通知（不做每天一次去重），0 = 未设置
    dropAlertOn: false,
    dropAlertAmount: 5,
    // 提醒气泡停留秒数（0 = 常驻，手动点掉）
    remindSec: 8,
    // 免打扰时段：时段内只弹气泡、不弹系统通知（支持跨午夜，如 23:00–07:00）
    quietOn: false,
    quietFrom: '23:00',
    quietTo: '07:00',
    timeBubbleOn: true,
    // 默认关：开启后每次呼出会向 ghfast.top（第三方 GitHub 加速代理）拉一次远端 package.json
    // 比版本号。请求不含任何用户数据，但仍是「装完什么都不配就外发」，公开发布按隐私优先处理
    updateCheckOn: false,
    dragLock: false,
    // 实时识别任务栏隐藏/显示：任务栏弹出占位时挂件自动让位（详见宿主 widget.js 的 syncTaskbarWatch）
    avoidTaskbar: true,
    // 贴边间距（上/右/下/左，px）：0 = 紧贴该边
    edgeTop: 0,
    edgeRight: 0,
    edgeBottom: 0,
    edgeLeft: 0,
    // 避让滚动条：挂件贴右边缘时留出像素（默认 17px），避免盖住最大化窗口的纵向滚动条
    scrollGapOn: false,
    scrollGapPx: SCROLL_GAP_DEFAULT,
    // 吸附与翻转：ratio = 按比例吸附（吸附区宽度 = 可用区宽/高的 snapRatio%），off = 关闭吸附（纯自由摆放）
    // 翻转不用配：锚在左就朝右、锚在右就朝左（含自由摆放），鲸鱼始终朝屏幕内侧
    snapMode: 'ratio' as 'ratio' | 'off',
    snapRatio: SNAP_RATIO_DEFAULT,
    // 窗口透明度 20–100（%）与鼠标穿透总开关（开启后只能回设置页关闭）
    opacity: 100,
    passThrough: false,
    // 挂件形象：内置形象 id（见 BUILTIN_SKINS）/ 'custom' 用户导入
    skin: DEFAULT_SKIN,
    // 气泡配色主题：'default' | 'dark' | 'sakura' | 'fantasy'
    theme: 'default',
    // 界面深浅色：'auto' 跟 uTools / 'light' / 'dark' / 'fantasy'（设置页与挂件面板共用；与气泡主题是两条线）
    uiMode: 'auto',
    // 背景氛围（浅色 / 深色 / 未至之境都生效）：'off' / 'deep' / 'aurora' / 'video'（视频需按需下载）
    bgMode: 'off',
    bgMediaId: '',
    bgScrim: 45,
    bgBlur: 0,
    bgBrightness: 100,
    bgVignette: 100,
    bgFit: 'cover',
    bgFocusX: 50,
    bgFocusY: 50,
    bgZoom: 100,
    // 设置页启动片头：默认关闭；每次插件进程启动后首次打开设置页自动播一次
    bootIntroOn: false,
    bootIntroClean: false,
    bootIntroSource: 'auto',
    bootIntroMediaId: '',
    timerNotifyOn: true,
    // 计时到点的邮件通知（邮件总开关 notifyMailOn 未开时不生效）
    timerMailOn: true,
    timerPersistOn: true,
    // 计时气泡常驻 / 计时中气泡只显示计时（只在设置页改，挂件菜单读本地副本）
    timerBubblePin: true,
    timerBubbleOnly: true,
    // 到点气泡停留秒数（0 = 常驻），四档与宿主 store 的归一化同口径
    timerRemindSec: 8,
    // 默认计时时长（秒）与到点要做什么：留言 + 休息档。
    // 这里是「默认值」的唯一写入方：挂件菜单里改时长只影响那一轮，不回写本键
    timerSec: 1500,
    timerNote: '',
    timerBreakMin: 5,
    // 番茄循环（v1.13.0）：倒计时结束后自动进入休息；休息结束停在「继续专注」等用户点
    // （「自动衔接」v1.15 移除，默认配置里也不再保留该键）。
    // 默认值与宿主 constants.js 同值（check-shared 钉住），故直接引用上方常量而不是写死数字。
    timerPomoOn: false,
    timerLongBreakMin: TIMER_LONG_BREAK_DEFAULT,
    timerLongEvery: TIMER_LONG_EVERY_DEFAULT,
    // 到点自动衔接下一条待办（v1.17 恢复为可选）：默认关 —— 没人点的自动开始计时是惊吓不是帮助
    todoAutoNext: false,
    // 挂件计时组快捷时长四档（分钟）：设置页可改，挂件 chips 读它
    timerPresets: TIMER_PRESETS_DEFAULT.slice(),
    enterMode: 'both',
    dshNodeDir: '',
    dshKeepAlive: false,
    // dsh 异常崩溃自动重启（默认关）；最多 3 次 + 指数退避，用户主动结束 / 插件退出 / 更新不触发
    dshAutoRestart: false,
    // 以管理员身份启动 dsh（默认关；仅 Windows 显示这个开关）。
    // 开启后每次启动都会弹 UAC —— 运行中的进程无法就地提权，只能 runas 拉新实例（见 dsh.js startMode）
    dshElevated: false,
    // dsh Web UI 监听端口（默认 3080 = DEFAULT_DSH_PORT）。空输入由输入框自己兜回默认，
    // 真正落到配置前还要过宿主 store 的 normDshPort（非法值一律退回默认）
    dshPort: DEFAULT_DSH_PORT,
    dshRegistry: '',
    dshVersion: '',
    dshReinstall: false,
    dshNoOpen: true,
    dshOpenIn: 'builtin' as 'builtin' | 'external', // builtin = uTools 内置浏览器（默认）/ external = 系统默认浏览器
    // DeepSeek 对话页（挂件菜单入口）：地址留空＝内置 chat.deepseek.com；可带参数（社区逆向，非官方）
    dsChatUrl: '',
    dsChatPrompt: '',
    // dsh 插件市场目录源（**并发竞速**，见 dsh-market.js 的 loadCatalog）：
    //   · url      —— 自定义目录 URL（自己搭的镜像），空则不加这条
    //   · mirror   —— 是否让镜像源参赛（默认开）
    //   · registry —— 参赛的 registry，空 = 用宿主内置默认（实测延迟最低的 npmmirror）
    //   · official —— 是否让官方源参赛。**默认关**：实测它 4.37MB 要 52–99s、还常连不上
    dshMarketUrl: '',
    dshMarketMirror: true,
    dshMarketRegistry: '',
    dshMarketOfficial: false,
    // dsh 全量导出：两个勾选偏好。默认**不带凭据**（包里是明文）、**跳过 node_modules**
    dshExportCred: false,
    dshExportNoMod: true,
    // 提醒文案模板：宿主里就是普通字符串（含换行），这里原样编辑，保存时整份交给宿主清洗
    alerts: { low: '', budget: '', peakOn: '', peakOff: '', passOn: '', passOff: '' } as Record<string, string>,
    // 额度（资源包 / 订阅）：总量 0 = 未设置；已用不落配置，按 quotaReset 从账本取
    quotaTotal: 0,
    quotaReset: 'monthly',
    // 自定义单价（令牌模式可选）：on 关闭时其余字段仍留着，下次打开不用重填。
    // models 单独给一份空数组：展开复制只做浅拷贝，共用一个数组实例会被后面的编辑污染默认值
    tokenPrice: { ...TOKEN_PRICE_DEFAULT, models: [] as WhalePriceModel[] },
    // 账本历史保留天数（35–730）：决定趋势图 / 明细 / 导出能回溯多久
    historyKeepDays: HISTORY_KEEP.DEFAULT,
    // GitHub 加速（hosts 方案）：on = 开关意图（实际是否生效以 hosts 标记块为准）；ips = 可编辑 IP 表
    ghAccelOn: false,
    ghAccelIps: [] as Array<{ domain: string; ip: string }>,
    ghAccelRefreshedAt: 0,
    // IP 获取来源开关 + 两段优先级顺序：sources = 社区源表内部顺序，order = 来源层候选链顺序。
    // 与宿主 normGhAccelSrc 同结构；默认全 true + 两段空数组 = 宿主默认候选链，与升级前行为一致
    ghAccelSrc: { doh: true, community: true, manual: true, sources: [] as string[], order: [] as string[], customSources: [] as string[] },
    // 形象素材包下载源：用户自填的加速前缀（如 'https://ghfast.top/'），空 = 只用内置候选链
    // （默认 ghfast.top → 直连 github.com 兜底）。与 ghAccelSrc 无关，只作用于「按需下载形象」
    skinPackSrc: '',
    // 「随机」抽签是否把随包内置形象算进池子（默认算）。关掉后池子只剩用户勾选参与随机的项
    randomIncludeBuiltin: true,
    // 通知渠道：系统通知（默认开）+ 邮件通知（默认关，需先配 SMTP）。
    // 邮件的收发件人/显示名/主题前缀属于「配置」进这里；服务器、账号、授权码属于凭据，走 mail 表单
    notifySystemOn: true,
    notifyMailOn: false,
    // 即时操作反馈（峰谷/穿透切换、待办回执、搜索提示、更新提示）也发邮件，默认关；
    // 与宿主 store.js 的四处同步口径一致，受 notifyMailOn 总开关约束
    notifyFeedbackMailOn: false,
    debugTools: false,
    mailFrom: '',
    mailTo: '',
    mailFromName: '小鲸鱼余额挂件',
    mailSubjectPrefix: '[小鲸鱼余额挂件]',
    // 按压气泡（自定义泡泡）配置对象。宿主 normBubble 的出口恒定形态，这里只做兜底初始值，
    // 真值由 applyConfig 从 c.bubble 回填 —— **漏了这步整卡就全是死的**（曾经踩过）：
    // BubbleView 读 cfg.bubble.items，回填缺失 → 恒读 undefined → items 恒为 []，
    // 于是「加一步」按下去宿主其实存成功了，设置页却永远显示 0 步，看着就是按钮点不动。
    bubble: { v: 1, on: false, items: [] as any[], lib: [] as any[], tapAdvance: false, dwell: 5, dragLines: [] as string[], system: {} as Record<string, string[]> },
    // 待办与计时总开关（v1.13.0 引入，v1.15 里 focusOn 与 todoOn 并成一个总开关）：
    // 默认关，不勾时挂件行为与 1.12.0 一致。v1.16 起 focusGoal（每日目标）已从设置页下线，
    // 宿主侧仍保留该键（数据不丢、可逆），这里不再回填也不再写默认值
    todoOn: false,
    // 下班倒计时（v1.14.0）：默认关闭；与宿主 offwork.DEFAULTS / store.js 保持一致
    offworkOn: false,
    offworkStart: '09:00',
    offworkEnd: '18:00',
    offworkDays: [1, 2, 3, 4, 5],
    offworkShowSec: true, offworkRing: true, offworkBeforeRing: false, offworkClock12: false,
    ringWidth: 'normal' as 'thin' | 'normal' | 'thick',
    ringFollowTheme: true, // 外圈粗细 / 圈色跟随气泡主题（LookView 的 :value 直接读，缺了「外圈粗细」下拉框会空选）
    offworkWeekendOn: false, offworkPaydayOn: false,
    offworkPaydayDay: 10,
    // 时薪（元/小时）：0 = 未配置（输入框显示空、挂件不显示「今日已赚」），只有正数才参与估算
    offworkHourlyWage: 0,
    // 自定义显示：用户隐藏的 Tab 与卡片（空数组 = 全部显示）+ Tab 顺序（空数组 = 默认顺序）
    // + 置顶卡片（空数组 = 无置顶；顺序即组内置顶顺序）
    hiddenTabs: [] as string[],
    hiddenCards: [] as string[],
    tabOrder: [] as string[],
    pinnedCards: [] as string[],
    // 卡片自定义顺序：{ TabKey: [cardKey, ...] }，空对象 = 全部按模板顺序。
    // 只记普通卡（置顶卡的顺序由 pinnedCards 决定），未列出的卡按模板序补在后面
    cardOrder: {} as Record<string, string[]>,
    // 逐卡「默认展开」覆盖：{ foldKey: boolean }，空对象 = 全部用 FOLD_DEFAULTS 出厂值
    foldDefaults: {} as Record<string, boolean>,
    // 是否记忆每张卡上次的展开 / 收起状态。关掉 = 不读也不写 localStorage，永远回落到默认值
    foldRemember: true,
    tabScrollKeep: false, // 切分组时是否恢复该组上次的滚动位置（默认关：老行为一律回顶）
  }
}

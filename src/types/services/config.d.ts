// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// 插件配置（whale:config）与配置内的定价 / 提醒文案子结构。
import type { WhaleBubble } from './bubble'
import type { WhaleModel } from './models'

// 挂件形象 id：随包内置形象的 id 即 public/whale/ 下的图片文件名（宿主 store.js 的 normSkin
// 与设置页 App.vue 的 BUILTIN_SKINS 各有一份同值清单）；'custom' = 用户导入的图片。
// 历史内置形象 id（LEGACY_BUILTIN_SKINS）已移出插件包改为按需下载，老配置里可能仍是这些值
// （下载回来之前挂件回退默认形象），故 normalize 时原样保留、不打回默认。
export type SkinId =
  | 'DSniang1'
  | 'liuy' | 'black' | 'ciya'
  | 'DSniang02' | 'DSniang3' | 'DSniang4' | 'DSniang5' | 'DSniang6' | 'DSniang7'
  | 'glby' | 'Jian' | 'wjztg'
  | 'custom'
// 提醒音独立音量条目：vol 0-1；volSet = 用户是否动过滑块（false = 跟随全局音量）
export interface AlertVol {
  vol: number
  volSet: boolean
}

export interface WhaleConfig {
  scale: number
  vol: number
  // 提醒音独立音量：四类提醒音各自的音量与「是否显式设置过」（volSet=false = 跟随全局音量）
  alertVols: { low: AlertVol; budget: AlertVol; peak: AlertVol; pass: AlertVol }
  soundOn: boolean
  soundSet: 'duck' | 'fx1' | 'custom'
  usageMode: 'ledger' | 'token'
  peakMode: 'default' | 'liangwen' | 'qiangqiang'
  // 峰/谷时段切换时，用气泡提醒当前价格时段
  peakRemindOn: boolean
  bubbleOn: boolean
  // 金额遮蔽：开启后挂件上的金额显示为 ***（只影响显示，不改真实余额）
  hideAmounts: boolean
  menuBtn: boolean; /** DeepSeek 对话页地址（留空＝内置 chat.deepseek.com，可带参数；社区逆向用法，非官方） */ dsChatUrl: string; /** 对话页预设问题：非空时拼成 q= 一起打开 */ dsChatPrompt: string; /** 极简模式：只保留余额与形象，宿主强制关掉气泡 / 菜单按钮 / 音效 / 计时 / 待办 / 倒计时与动画 */ liteMode: boolean
  onTop: boolean
  lowAlertOn: boolean
  lowAlertAmount: number
  // 今日预算：当日用量超过 budgetAmount 时提醒（气泡 + 每天一次系统通知）；budgetAmount 为 0 表示未设置
  budgetOn: boolean
  budgetAmount: number
  // 余额大幅波动通知：单次采样余额下降 ≥ dropAlertAmount 时弹系统通知（不做去重）；0 表示未设置
  dropAlertOn: boolean
  dropAlertAmount: number
  // 提醒气泡（峰谷/预算/低余额/穿透说明）停留秒数；0 = 常驻，等用户点掉
  remindSec: 0 | 5 | 8 | 15
  // 免打扰时段内只弹挂件气泡、不弹系统通知（支持跨午夜，如 23:00–07:00）
  quietOn: boolean
  quietFrom: string
  quietTo: string
  timeBubbleOn: boolean
  updateCheckOn: boolean
  dragLock: boolean
  // 自动避让任务栏：实时识别任务栏隐藏/显示，任务栏弹出占位时挂件自动让位
  avoidTaskbar: boolean
  // 贴边间距（px，0 = 紧贴该边）：上/右/下/左，以系统当前可用区为准
  edgeTop: number
  edgeRight: number
  edgeBottom: number
  edgeLeft: number
  // 吸附：ratio = 按比例吸附（吸附区宽度 = 可用区宽/高的 snapRatio%）、off = 关闭吸附（松手停在哪就是哪）
  snapMode: 'ratio' | 'off'
  // 吸附区宽度（%，1–45，默认 25）：挂件中心落进该边这个比例内就贴边；关闭吸附时该值不生效
  snapRatio: number
  // 窗口整体透明度 20–100（%），以页面根元素 CSS opacity 生效（透明窗不能用 win.setOpacity）
  opacity: number
  // 鼠标穿透总开关：开启后挂件完全不接收鼠标（含鲸鱼本体），只能回设置页关闭
  passThrough: boolean
  // 挂件形象：内置形象 id（见 SkinId）/ 'custom' 用户导入（图片复制进本地数据目录）
  skin: SkinId
  // 气泡配色主题（颜色走挂件页面 CSS 变量）
  theme: 'default' | 'dark' | 'sakura' | 'fantasy'
  // 界面深浅色（设置页与挂件面板共用）：auto 跟 uTools isDarkColors / 手动固定 light / dark
  uiMode: 'auto' | 'light' | 'dark' | 'fantasy'
  // 背景氛围（浅色 / 深色 / 未至之境都生效）：off 关闭 / deep 深海光晕 / aurora 极光 / stars 星海 / mist 薄雾 / polar 极夜 / warm 暖光 / video 鲸鱼娘视频壁纸（按需下载）/ custom 用户导入媒体
  bgMode: 'off' | 'deep' | 'aurora' | 'stars' | 'mist' | 'polar' | 'warm' | 'video' | 'custom'
  // 自定义背景媒体 id（media 库）；空 = 未选
  bgMediaId: string
  // 背景媒体调节（video / custom 生效）：遮罩 0–80%，模糊 0–20px，亮度 50–120%
  bgScrim: number
  bgBlur: number
  bgBrightness: number
  // 暗角强度 0–100
  bgVignette: number
  // 自定义媒体构图：cover 铺满裁切 / contain 完整显示；焦点 0–100；缩放 100–130%
  bgFit: 'cover' | 'contain'
  bgFocusX: number
  bgFocusY: number
  bgZoom: number
  // 设置页启动片头：每次插件进程启动后首次打开设置页自动播一次；默认关闭，挂件不参与
  bootIntroOn: boolean
  // 片头来源：auto 跟随背景（有视频就用）/ media 指定片头视频 / css 纯 HUD；纯净播放期间隐藏所有 Tab 与卡片
  bootIntroClean: boolean
  bootIntroSource: 'auto' | 'media' | 'css'
  bootIntroMediaId: string
  // 按压气泡模型（上游「自定义泡泡」形态）：on 开启时挂件改走它；
  // 与顶层交互项（tapAdvance / bubbleDwell / dragLines）各管各，仅本模型生效时用
  bubble: WhaleBubble
  // 提醒文案模板（设置页可编辑；低余额 / 预算 / 峰谷 / 穿透四类提醒的气泡与系统通知共用一份）
  alerts: WhaleAlerts
  // 额度（资源包 / 订阅）：总量（元，0 = 未设置）与重置周期；已用由账本按周期算，不落配置
  quotaTotal: number
  quotaReset: 'never' | 'daily' | 'monthly'
  // 自定义单价（仅「实时·令牌」模式生效）：谷价（元或美元 / 百万 token）+ 币种 + 汇率（元/USD）
  tokenPrice: WhaleTokenPrice
  // 账本历史保留天数（35–730，默认 365）：也是趋势图 / 明细 / CSV 导出能回溯的最长区间
  historyKeepDays: number
  // 计时到点时弹系统通知
  timerNotifyOn: boolean
  // 计时到点的邮件通知（总开关 notifyMailOn 没开时不生效）
  timerMailOn: boolean
  // 记住计时状态：重载插件/重建挂件后继续计时
  timerPersistOn: boolean
  // 计时偏好（重载后不用重新选）：模式 / 秒数（1–86399）/ 时刻 / 到点气泡停留秒数（0=常驻）
  timerMode: 'off' | 'up' | 'down' | 'at'
  timerSec: number
  timerAt: string
  timerRemindSec: 0 | 5 | 8 | 15
  // 到点要做什么：预设留言（显示在到点气泡与通知里，最长 60 字）
  timerNote: string
  // 到点气泡旁「休息」按钮的分钟数（0 = 不显示该按钮）
  timerBreakMin: number
  // 计时气泡是否常驻显示（false = 计时中只短暂显示，点小鲸鱼可随时查看）
  timerBubblePin: boolean
  // 气泡是否只显示计时（false = 计时中气泡照常显示余额/用量等全部内容）
  timerBubbleOnly: boolean
  // 番茄循环：是否开启（短休/长休/每 N 轮）
  timerPomoOn: boolean
  // 长休时长（分钟，1–60，默认 15）
  timerLongBreakMin: number
  // 每几轮专注后进入长休（2–12，默认 4）
  timerLongEvery: number
  // 到点自动衔接下一条待办（默认 false）：一条待办计时结束时自动开始下一条，气泡里可取消
  todoAutoNext: boolean
  // 挂件计时组快捷时长四档（分钟，每档 1–600，固定 4 个）：设置页可改，挂件 chips 直接读
  timerPresets: number[]
  // 进入插件时显示哪些窗口：both=设置窗+挂件；widget=只显示挂件；settings=只显示设置窗
  enterMode: 'both' | 'widget' | 'settings'
  // 首次运行引导是否已结束（保存凭据或点「跳过」都置 true），之后不再弹
  guideDone: boolean
  // DeepSeek Harness（dsh，开发者）：自定义 Node.js 目录（''=自动探测）/ 退出后是否保留进程
  dshNodeDir: string
  dshKeepAlive: boolean
  // dsh 意外崩溃时自动重启（最多 3 次，指数退避），用户主动结束 / 重启 / 插件退出不触发
  dshAutoRestart: boolean
  // 以管理员身份启动 dsh（仅 Windows 生效）。开启后每次启动都会弹 UAC：
  // 运行中的进程无法就地提权，只能 runas 拉起新实例再结束旧实例（见 dsh.js 的 startMode）
  dshElevated: boolean
  // dsh Web UI 监听端口（默认 3080 = DSH_PORT_DEFAULT）。落在系统动态保留段被占用时可改，宿主把它透传给 `dsh web --port <n>`；改动需重启 dsh 才生效
  dshPort: number
  // npm 注册源（'' = 官方源）/ 固定版本（'' = 自动：安装/更新时取 latest）/ 更新前是否先删掉插件目录里的 dsh / 启动是否带 --no-open / 打开 Web UI 用内置还是系统浏览器
  dshRegistry: string
  dshVersion: string
  dshReinstall: boolean
  dshNoOpen: boolean
  dshOpenIn: 'builtin' | 'external'
  // dsh 插件市场目录源（并发竞速，见 dsh-market.js 的 loadCatalog）：
  //   url      = 自定义目录 URL（'' = 不加这条）
  //   mirror   = 是否让镜像源参赛（默认开）
  //   registry = 参赛的 registry（'' = 宿主内置默认，即实测延迟最低的那条）
  //   official = 是否让官方源参赛。默认 false —— 实测官方源 4.37MB 要 52–99s 且常连不上
  dshMarketUrl: string
  dshMarketMirror: boolean
  dshMarketRegistry: string
  dshMarketOfficial: boolean
  // dsh 全量导出（见 preload/lib/dsh-export.js）：
  //   cred = 是否把凭据文件（.credentials.yaml 等）打进包。默认 false —— 包里是明文
  //   noMod = 是否跳过 node_modules。默认 true —— 可重建且体积是配置的几十倍
  dshExportCred: boolean
  dshExportNoMod: boolean
  // 多厂商模型（余额 / 额度）：注册表进配置（随备份与恢复走），运行时余额不在这里
  models: WhaleModel[]
  // 挂件主显示的模型 id（'deepseek' = 内置）
  mainModelId: string
  // GitHub 加速（hosts 方案）：on = 开关意图（实际是否生效以 hosts 文件里的标记块为准）；
  // ips = 可编辑 IP 表（{ domain, ip }，非法条目会在保存时被丢弃）
  ghAccelOn: boolean
  ghAccelIps: Array<{ domain: string; ip: string }>
  // 上次成功刷新 IP 表的时间戳（epoch ms；0 = 从未刷新过，设置页据此提示表龄）
  ghAccelRefreshedAt: number
  // IP 获取来源开关：doh = DoH 实时解析、community = 社区源表、manual = 手填/现有 IP 表。
  // 三者默认全开（= 升级前的固定候选链行为）；全关时拒绝开启并提示。
  // 来源开关 + 两段顺序：order 是来源层的候选链顺序（doh / community / manual 谁在前，
  // 空数组 = 用内置默认顺序），sources 是社区源表内部的源顺序（'community:<url>' 前缀），两者互不影响
  ghAccelSrc: { doh: boolean; community: boolean; manual: boolean; sources: string[]; order: string[] }
  // 通知渠道：系统通知（默认开）+ 邮件通知（默认关，需先在「提醒与通知」卡里配好 SMTP）
  notifySystemOn: boolean
  notifyMailOn: boolean
  // 即时操作反馈（峰谷/穿透切换、待办回执、搜索提示、更新提示）也发邮件（默认关；
  // 总开关 notifyMailOn 没开时不生效）
  notifyFeedbackMailOn: boolean
  // 调试工具总开关（默认关）：只有「开发者」Tab 里可见，开启后才显示到点提醒演练与旧数据注入入口
  debugTools: boolean
  // 邮件通知的非敏感字段（发件人/收件人/发件人显示名/主题前缀）；
  // SMTP 服务器、账号与授权码属于凭据，走 saveMailSecrets 进加密存储，不在这里
  mailFrom: string
  mailTo: string
  mailFromName: string
  mailSubjectPrefix: string
  // 待办与计时：唯一开关（v1.15 起 focusOn 与 todoOn 合并）。关着时挂件不显示待办分组，也不把
  // 计时上报成 whale:focus；编辑面始终在设置页。旧配置里的 focusOn 由宿主 readConfig 兜底读进来
  todoOn: boolean
  // 下班倒计时（v1.14.0）：独立可开关的挂件展示形态。offworkDays 用 Date.getDay() 编号（0 = 周日 … 6 = 周六），默认 [1,2,3,4,5]；跨日班由「下班时间 <= 上班时间」判定
  offworkOn: boolean
  offworkStart: string
  offworkEnd: string
  offworkDays: number[]
  offworkShowSec: boolean; /** 倒计时页时钟用 12 小时制（默认 false = 24 小时制） */ offworkClock12: boolean
  /** 外圈工时进度环；关掉后圈只给计时用，工时进度改看倒计时页的细进度条 */ offworkRing: boolean
  /** 上班前画「上班倒计时圈」（默认关）；关掉时上班前一律不画圈，开着只在假期最后一天与上班当天上班前亮 */ offworkBeforeRing: boolean
  offworkWeekendOn: boolean
  offworkPaydayOn: boolean
  offworkPaydayDay: number
  // 时薪（元/小时）：0 = 未配置（挂件不显示「今日已赚」）；正数才参与估算，最多两位小数
  offworkHourlyWage: number
}

// 自定义单价（「实时·令牌」模式可选）：覆盖内置价目表。全局填谷价，按模型可另填峰价（币种 / 百万 token）；
// 峰价按官方规则（谷价 × 2）自动翻倍；cur 为 USD 时按 rate（元/USD）折成人民币后记账。
// on = 全局覆盖（对所有模型生效）；models = 按模型覆盖（命中子串的模型用它，未列出的仍走内置表）。
// 两种覆盖可分别使用，同时存在时按模型优先。
export interface WhaleTokenPrice {
  on: boolean
  cur: 'CNY' | 'USD'
  rate: number
  hit: number
  miss: number
  out: number
  models: WhalePriceModel[]
}

// 「按模型覆盖」的一条：name 为模型名（按子串匹配，与内置价目表同规则），单价含义同上（谷价）
export interface WhalePriceModel {
  name: string
  hit: number
  miss: number
  out: number
  hitPeak?: number
  missPeak?: number
  outPeak?: number
}

// 提醒文案模板：气泡按行映射到三行（标题 / 大字 / 说明），系统通知取全文（换行合并成一行）。
// 占位符：low = {balance} {threshold}；budget = {used} {budget} {over}；peakOn/peakOff = {schedule}
export interface WhaleAlerts {
  low: string
  budget: string
  peakOn: string
  peakOff: string
  passOn: string
  passOff: string
}

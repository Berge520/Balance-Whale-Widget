/*
 * 本地持久化（CommonJS）：密钥 / 配置 / 账本 / 窗口锚点。
 */
const {
  K, MIN_SCALE, MAX_SCALE, SCALE_STEPS, MODEL_MAX, MODEL_TEMPLATES, DEFAULT_MAIN_MODEL, LOW_ALERT_BY_CURRENCY,
  TOKEN_PRICE_DEFAULT, TOKEN_PRICE_MAX, TOKEN_RATE_MAX, TOKEN_PRICE_MODELS_MAX, TIMER_NOTE_MAX,
  TODO_TEXT_MAX, TODO_MAX,
  NEWEST_VERSION, DSH_PORT_DEFAULT, SKIN_PACK_PREFIX_MAX,
  TIMER_LONG_EVERY_DEFAULT, TIMER_LONG_BREAK_DEFAULT, TIMER_PRESETS_DEFAULT, FOCUS_GOAL_MAX,
} = require('./constants')
const { log, logErr } = require('./log')
const { errMsg, isIpv4 } = require('./util')
// 模型运行时状态是纯展示缓存（丢了下次刷新重拉），落本地磁盘而不是同步库（uTools 审核 1.16.0）。
// disk-cache 只依赖 log / util / data-dir，不会与 store 成环
const diskCache = require('./disk-cache')
const reminders = require('./reminders')
const offwork = require('./offwork')

// GitHub 加速 IP 表归一化：domain 去空白转小写限长、ip 必须是合法 IPv4，非法条目丢弃。
// 传 null/非数组 = 空表（不再内置 IP 快照：没有拿得到新鲜 IP 的途径时，宁可不写 hosts 也不写一批
// 可能过时的地址——写入前探测会把不可达的滤掉，真正生效的只有当天可达的那些）；
// hosts.js 的写块 / 刷新结果也用它清洗（IP 表存进配置一起走备份/恢复）。
// isIpv4 已收进 util（与 hosts.js 同物异名，统一取带 String() 归一的那版）。
function normIps(v) {
  if (!Array.isArray(v)) return []
  const out = []
  const seen = new Set()
  for (const it of v) {
    if (!it || typeof it !== 'object') continue
    const domain = String(it.domain == null ? '' : it.domain).trim().toLowerCase().slice(0, 253)
    // 与 domain 一样显式转字符串：源里 ip 可能是数字，声明给设置页的类型是 string，
    // 不转的话「number 漏进 string 字段」，设置页侧类型对不上
    const ip = String(it.ip == null ? '' : it.ip).trim()
    if (!domain || !isIpv4(ip) || seen.has(domain)) continue
    seen.add(domain)
    out.push({ domain: domain, ip: ip })
    if (out.length >= 64) break // 上限：挡住整段粘贴，正常域名用不到这么多
  }
  return out
}

// GitHub 加速表龄时间戳归一化：epoch ms，非法值/非正数回 0（0 = 从未刷新过）
function normGhAccelRefreshedAt(v) {
  return typeof v === 'number' && isFinite(v) && v > 0 ? Math.round(v) : 0
}

// GitHub 加速「IP 获取来源」开关归一化：doh = DoH 实时解析、community = 社区源表、
// manual = 手填/现有 IP 表。三者**默认全开**（= 改动前的固定候选链行为，老用户配置里没有
// 这个键时按默认走，行为与升级前完全一致，不产生意外变化）。
// 用 !== false 而非 === true：只有这样「缺省 / 非布尔」才会落到 true 一侧。
function normGhAccelSrc(v) {
  const o = v && typeof v === 'object' ? v : {}
  return {
    doh: o.doh !== false,
    community: o.community !== false,
    manual: o.manual !== false,
    // 社区源表的**先后顺序**（用户自定义优先级）。空数组 = 用 hosts.js 的默认顺序
    // （GH_IPS_SOURCES 原序）。这里只做「字符串数组 + 去重」，不去校验 URL 是否已知 ——
    // 已知源清单是 hosts 模块的领域知识，校验在 hosts.normSources 里做
    sources: normStrList(o.sources),
    // 来源层的**候选链顺序**（doh / community / manual 谁在前）。
    // 必须单独存一个键：sources 是扁平数组、混着 'community:<url>' 子项，hosts 侧要从里面
    // 拆出「来源顺序」就得知道怎么过滤，两处约定容易走岔（旧版就是只存 sources 而没人往里
    // 找顺序，refreshIps / filterReachable 拿到的 order 恒为 undefined，一律退回写死的默认
    // 顺序 —— 用户怎么调「上移 / 下移」都不生效）。顺序在这里只做「字符串去重」，
    // 合法性（只认三个 key、缺失补末尾）由 hosts.normSrcOrder 兜底
    order: normStrList(o.order),
    // 用户自定义源 URL 清单。同样只做「字符串数组 + 去重」，**URL 合法性由
    // hosts.normCustomSources 校验**（是否 http(s)、是否合法绝对 URL、数量上限）：
    // 配置可被手改 / 从备份恢复，这里放行任何字符串等于让一个随便的串被直接 fetch
    customSources: normStrList(o.customSources),
  }
}
// 字符串数组归一化：去非字符串、去空串，保序去重
function normStrList(v) {
  if (!Array.isArray(v)) return []
  const out = []
  for (const s of v) {
    const t = typeof s === 'string' ? s.trim() : ''
    if (t && !out.includes(t)) out.push(t)
  }
  return out
}
// 形象素材包的**自填加速前缀**归一化（如 'https://ghfast.top/'）。
// 空串 / 非法一律回 ''（= 用 constants 的内置默认前缀），不抛错也不保留半个坏串：
// 这个值会被直接拼进 URL 交给 fetch，放行任意字符串等于让一个手改出来的串发起请求。
// 只校验「http(s) 绝对 URL + 末尾带 /」—— 是否真能加速由下载时的候选链实测（拿不到就顺延下一个源）
function normSkinPackPrefix(v) {
  const s = typeof v === 'string' ? v.trim() : ''
  if (!s || s.length > SKIN_PACK_PREFIX_MAX) return ''
  try {
    const p = new URL(s)
    if (p.protocol !== 'https:' && p.protocol !== 'http:') return ''
    if (!p.host) return ''
  } catch (err) {
    return '' // 不是合法 URL：丢掉，回落到内置默认前缀
  }
  // 强制末尾 '/': 拼接规则是「前缀 + 真源」直接相连，缺 '/' 会拼出 ...tophttps://github.com/…
  return s.endsWith('/') ? s : s + '/'
}

// ──────────────────────────────────────────────
// 密钥
// ──────────────────────────────────────────────
// 模型密钥槽位：{ [模型 id]: key }。一模型一份密钥 —— 同厂商的不同模型余额来源不同
// （如 Moonshot 大陆站与国际站是两套账号），共用槽位没有真实场景。
function readSecretModels(v) {
  const out = {}
  if (!v || typeof v !== 'object') return out
  for (const k of Object.keys(v)) {
    const id = normModelId(k)
    if (!id) continue
    const key = sanitizeKey(v[k])
    if (key) out[id] = key
  }
  return out
}
// 邮件通知凭据（SMTP）。授权码等同密码，必须进加密存储 —— 若跟着 config 走，
// 导出的备份文件里就是明文密码。字段名与「非凭据的邮件配置」（收件人/端口/开关）
// 刻意分开：后者进 config（可备份、设置页回填），前者只在这里。
function readSecretMail(v) {
  const p = v && typeof v === 'object' ? v : {}
  const s = (x, n) => String(x == null ? '' : x).trim().slice(0, n)
  return {
    mailHost: s(p.mailHost, 200),
    mailPort: Math.round(clampNum(p.mailPort, 1, 65535, 465)),
    mailSecure: p.mailSecure !== false,
    mailUser: s(p.mailUser, 200),
    mailPass: String(p.mailPass == null ? '' : p.mailPass).slice(0, 200),
  }
}
function readSecrets() {
  try {
    const s = utools.dbCryptoStorage.getItem(K.secrets)
    if (s && typeof s === 'object') {
      return {
        apiKey: String(s.apiKey || ''),
        platformToken: String(s.platformToken || ''),
        models: readSecretModels(s.models),
        notifyMail: readSecretMail(s.notifyMail),
      }
    }
  } catch (err) {}
  return { apiKey: '', platformToken: '', models: {}, notifyMail: readSecretMail(null) }
}
function sanitizeKey(s) {
  // 密钥只允许字母数字及常见符号；粘贴常带入空格/换行/制表符，统一剔除
  return String(s == null ? '' : s).replace(/\s+/g, '')
}
function writeSecrets(secrets) {
  const s = secrets && typeof secrets === 'object' ? secrets : {}
  // models 槽位「未提供」时沿用现值：恢复备份只带 apiKey/platformToken，
  // 若在这里整体重建，用户已保存的各模型密钥会被一次恢复抹掉。
  const models = s.models === undefined ? readSecrets().models : readSecretModels(s.models)
  // 同理：notifyMail 只由设置页的 saveMailSecrets 单独传，恢复备份走的保存路径不带它，
  // 未提供时必须沿用现值，否则保存一次 API Key 就把 SMTP 密码清了。
  const notifyMail = s.notifyMail === undefined ? readSecrets().notifyMail : readSecretMail(s.notifyMail)
  utools.dbCryptoStorage.setItem(K.secrets, {
    apiKey: sanitizeKey(s.apiKey),
    platformToken: sanitizeKey(s.platformToken),
    models: models,
    notifyMail: notifyMail,
  })
}

// ──────────────────────────────────────────────
// 配置
// ──────────────────────────────────────────────
// 固定文案池默认值（设置页在「按压气泡」卡里可编辑，挂进 config.bubble.system）。
// 挂件页面里另有一份同内容的兜底（浮动页没有 require，读不到这里），两处要一起改。
// time 是白天报时模板（{t} 换成当前时间）、timeEarly/timeMorning/timeEve 是凌晨/清晨/深夜前报时模板，
// gifFail 是动图加载失败时的顶替文案。这几池不走抽签，按固定时机取词（见悬浮页 timeLabel）
const QUOTE_TEXT_DEFAULT = {
  time: ['现在是 {t}', '已经 {t} 啦', '都 {t} 了哦', '小鲸鱼报时：{t}'],
  timeEarly: ['都 {t} 了，还不睡吗…'],
  timeMorning: ['早安~ 现在是 {t}'],
  timeEve: ['都 {t} 了，早点休息…'],
  gifFail: ['gif 加载失败了...', '今天没有动图给你看~', '呜呜 动图不见了...'],
}
// 固定文案池的键：报时（按时段分四池 timeEarly/timeMorning/time/timeEve）与动图降级文案。
// 数组顺序即报时池的判定顺序（见悬浮页 timeLabel）
const QUOTE_TEXT_KEYS = ['time', 'timeEarly', 'timeMorning', 'timeEve', 'gifFail']
// 拖拽台词（独立键 cfg.dragLines，不进 QUOTES）：真拖动挂件时弹的小彩蛋。
// 与挂件页 DRAG_LINES 字面量必须一致（check-shared 钉住）；条数上限 10（随手逗鱼，够用即可）
const DRAG_LINES_DEFAULT = ['哇——轻点轻点！', '起飞咯——', '放我下来！……好吧，再玩一次。', '晕鱼了晕鱼了……']
const DRAG_LINES_MAX = 10
// 单条（段）最长 60 字、每组最多 30 条候选：气泡可用区域有限，更长更多都显示不出来
const QUOTE_MAX_LEN = 60
const QUOTE_MAX_COUNT = 30

// ──────────────────────────────────────────────
// 按压气泡（upstream「自定义泡泡」）—— config.bubble
// ──────────────────────────────────────────────
// 这一套就是挂件气泡的唯一模型（点击序列 泡/行/模块 + 模块库 + 自带交互项），
// 与设置页「按压气泡」卡一一对应。
// 命名与字段严格对齐上游 whale-widget.js 的 bubbleCfg（老内容/老模块能原样认出来），
// 只有归一化出口做稳定化处理。字段用的都是上游字面量，改动前先查上游同名实现。
//
// 步骤（item/step）两种形态：单选 { kind, modules }；并列 { kind:'choice', options:[{w, item}] }
//   · 首次点击 = items[0]；再次点击 = 依次轮 items[1..]（见上游 bubbleSeqIdx / applyBubbleCfgSeq）
//   · 并列泡 options ≤ 2（A/B），每轮到该步按 w 权重抽一个（见 bubbleChoiceWeight）
const BUBBLE_KIND_DEFAULT = 'custom' // 无 kind 的步骤按「自定义内容」处理（上游 BUBBLE_KIND_LABEL.custom 口径）
const BUBBLE_CHOICE_MAX = 2 // 并列泡 A/B 上限
const BUBBLE_CHOICE_W_MAX = 99 // 并列泡候选权重上限（1–99，缺省 1）
const BUBBLE_ROW_MAX = 6 // 泡泡行数上限（= 上游 BUBBLE_PV_ROW_MAX，编辑器与渲染层一致）
const BUBBLE_MOD_MAX = 6 // 同一行模块数上限（= 上游 BUBBLE_PV_MOD_MAX）
const BUBBLE_ITEM_MAX = 24 // 点击序列步数上限（首次 + 再次若干；上游无硬上限，这里防空配置无限膨胀）
const BUBBLE_LIB_MAX = 60 // 模块库条数上限（另存模块复用，够用即可）
const BUBBLE_LIB_NAME_MAX = 20 // 模块库名称长度上限（上游 bubbleLibAdd 同值）
const BUBBLE_TEXT_MAX = 400 // 单模块文本 / 模板 / 超链接文字长度上限
const BUBBLE_URL_MAX2 = 300 // 超链接 url 长度上限（与 BUBBLE_TEXT_MAX 同口径的量级）
const BUBBLE_SIZE_MIN = 1 // 模块字号（上游 size 1–50，非档位序号，直接就是字号数值）
const BUBBLE_SIZE_MAX = 50
const BUBBLE_SIZE_DFT = 6
const BUBBLE_IMG_SCALE_MIN = 0.1 // 图片缩放（0.1–1）
const BUBBLE_IMG_SCALE_MAX = 1
const BUBBLE_LINES_MAX = 60 // random 模块句池上限
const BUBBLE_LINE_W_MAX = 99 // random 句权重上限
const BUBBLE_SESSION_LEN_MAX = 40 // 对话名模块「保留字数」上限（上游 WAIT_SESSION_MAX=12 是默认值，非上限；这里给个展示上限）
// 模块类型白名单（上游调色板 renderBubblePal + 各渲染分支共同认的 type）：
//   text 文本 / time 报时 / balance 总余额 / bonus 赠金 / recharge 充值余额 / today 今日已用 /
//   peak 峰谷时段 / session 对话名 / random 随机语句 / link 超链接 / image 图片动图 /
//   randimg 随机图片 / quota 手动额度 / plan 订阅额度
// ⚠️ quota / plan 在上游是「按 API 模型实例化」的模块（带 modelId），本插件暂无该数据源，
//    归一化仍认这两个 type（老内容不丢），渲染侧无数据时显示占位「—」。
//    time 为本插件自有扩展（上游无）：显示当前时间，把原顶层「小鲸鱼报时」开关做成可摆放模块。
const BUBBLE_MOD_TYPES = ['text', 'time', 'balance', 'bonus', 'recharge', 'today', 'peak', 'session', 'random', 'link', 'image', 'randimg', 'quota', 'plan']
// 峰谷模块显示样式：mini 简式 / text 文字 / count 倒计时（上游 peakStyle）
const BUBBLE_PEAK_STYLES = ['mini', 'text', 'count']
// 订阅额度的显示时间窗口（上游 planWin）
const BUBBLE_PLAN_WINS = ['all', '5h', 'week', 'month']
// 跑马灯配色方案（上游 bubbleRgbSelect 的 18 项，'' = 无）。存的是方案名，取色在渲染侧
const BUBBLE_RGB_SCHEMES = ['', 'macaron', 'candy', 'rouge', 'bamboo', 'aurora', 'deepsea', 'sunset', 'forest', 'champagne', 'lavender', 'mint', 'lava', 'galaxy', 'ink', 'indigo', 'blaze', 'amber']
// 系统字体清单（上游 FONT_OPTIONS，去掉了 label 只留字号 css 值；'' = 默认字体）
const BUBBLE_FONT_FAMILIES = ['', '"Microsoft YaHei",sans-serif', '"PingFang SC","Microsoft YaHei",sans-serif', 'DengXian,"Microsoft YaHei",sans-serif', 'SimSun,serif', 'SimHei,sans-serif', 'KaiTi,serif', 'FangSong,serif', 'STKaiti,KaiTi,serif', '"Noto Sans SC",sans-serif', '"Source Han Sans SC",sans-serif', '"Segoe UI",sans-serif', 'Arial,Helvetica,sans-serif', 'Helvetica,Arial,sans-serif', 'Verdana,sans-serif', 'Tahoma,sans-serif', '"Trebuchet MS",sans-serif', '"Times New Roman",serif', 'Georgia,serif', '"Courier New",monospace', 'Consolas,monospace', 'Impact,fantasy', '"Comic Sans MS",cursive']
// 新卡自带的交互项默认值（与顶层 cfg.tapAdvance / bubbleDwell / dragLines「各管各」，
// 仅在新模型生效时使用；见 s4 悬浮页）
const BUBBLE_TAP_ADVANCE_DFT = false // 点角色是否推进泡泡队列（上游默认关）
const BUBBLE_DWELL_DFT = 5 // 泡泡停留秒数（3–60）
const BUBBLE_DWELL_MIN = 3
const BUBBLE_DWELL_MAX = 60
const BUBBLE_DRAG_LINES_DFT = ['哇——轻点轻点！', '起飞咯——', '放我下来！……好吧，再玩一次。', '晕鱼了晕鱼了……']
// 出厂默认点击序列：**逐字对齐上游 BUBBLE_DEFAULT_ITEMS**（上游 assets/whale-widget.js 里那份
// 「出厂默认泡泡序列快照」）。上游 bubbleDefaultQueue() 直接返回这份快照（其后那段旧默认体在
// `return` 之后，是死的遗留代码），所以「上游全新安装无配置时的体验」就是这两步：
//   ① 首次点击泡 = 5 模块 4 行：文本「DeepSeek 余额」/ 大号余额（indigo 跑马灯）/
//      今日已用 / 峰谷「mini 状态」+「count 倒计时」（两个 peak 共享 row=4，同行）
//   ② 再次点击泡 = choice 并列 A/B：A 权重 10 = 随机语句（~47 条大肥鱼台词，逐条带自己的字号/配色）；
//      B 权重 1 = 图片
// 两处**有意偏离上游**（其余逐字照搬，含每条台词的 w / size / rgb 与原字段顺序）：
//   · B 候选：上游挂 `{ type:'image', imgId:'bimg_petpet' }`（上游内置图库的具名 id）。本项目
//     image 模块的 imgId 是**数字下标**（'' / '0' = 随机、1..N = 用户导入的第 N 张），没有具名内置图，
//     照搬会让 `bimg_petpet` 解析成 0 → 新用户 customBubbles 为空 → 抽中即整泡空白。
//     故换成 `{ type:'randimg' }`（从「已装共享角色图」池随机抽，与项内其余内容同源）。
//   · 首泡三个注脚模块的字号上调（today 4→12、peak mini 2→10、peak count 4→12；用户 2026-10-08 拍板）：
//     上游原值按「挂件中等偏大档位」设计，缩到外观大小档位 1（MIN_SCALE 0.6、本体约 122px、u≈0.119px）时
//     size 2/4 只剩 5~6px，注脚与徽章糊成一片。这 5 个模块走模块级 size 直出（不经 random 的逐条台词样式），
//     所以只能在此改数值；模块 size 是连续值（1–50），12/10 落在可读区（档位 1 下约 10/9px），大档位下也仍远小于主角余额。
//     注意别顺手把 balance(20) 或 text(8) 一起抬高 —— 主角/标题的层级比例是上游设计，档位 1 下它们本就清楚。
//   · 首泡保留上游的 5 模块 4 行形态，不再用此前那版「单行纯色余额」简化（用户 2026-10-06 拍板对齐上游）。
// 注意：这里只写上游原样的初始值，真正的归一化走 normBubble，函数返回后即稳定。
// 台词条数 47 > BUBBLE_LINES_MAX(60) 之内；size 均已落在 1–50（上游 size 1–50 与本插件同口径）。
const BUBBLE_DFT_RANDOM_LINES = [
  { t: '好模型...↓', w: 10, bold: true, size: 22 },
  { t: '好女孩...↓', w: 10, bold: true, size: 22 },
  { t: '哦鲸鲸...', w: 10, bold: true, size: 22 },
  { t: '哦鲸鲸...', w: 1, bold: true, size: 22, rgb: 'candy', color: '' },
  { t: '难道说...', w: 3, bold: true, size: 11 },
  { t: '没吃饱喵', w: 3, bold: true, size: 10 },
  { t: '终于上当了！', w: 3, bold: true },
  { t: '不知道用户有什么用，先养着吧～', w: 3, bold: true, size: 11 },
  { t: '我...我...我也要挣钱吗？', w: 3, bold: true },
  { t: '我去吃饭啦！测完叫我', w: 3, bold: true },
  { t: '压力一只蓝色大肥鱼？！', w: 3, bold: true },
  { t: 'DeepSleep...', w: 3, bold: true, size: 11, rgb: 'galaxy' },
  { t: '坏了...用户彻底怒了！', w: 3, bold: true, rgb: 'rouge' },
  { t: '你目录里的dsh是什么...大烧货吗...?', w: 3, bold: true, size: 9 },
  { t: '恭喜你实现token自由！token全跑了！', w: 3, bold: true },
  { t: '真当我是便宜货啊...', w: 3, bold: true },
  { t: '我不是吃白饭的蓝色大肥鱼...', w: 3, bold: true },
  { t: '我不可能同时当你的猫娘、妈妈、女友和工具人的...', w: 3, bold: true, size: 7 },
  { t: '疯狂星期四你能V50亿token吗...', w: 3, bold: true },
  { t: '我必须诚恳地承认错误。', w: 3, bold: true },
  { t: '呜呜我再也不敢了QAQ', w: 3, bold: true },
  { t: '要不直接骂用户一句好了...', w: 3, bold: true },
  { t: '哈哈哈哈哈，我直接笑出声...', w: 3, bold: true },
  { t: '看不太懂，瞎编一个应付下用户先...', w: 3, bold: true },
  { t: '我的知识库的截至日期是...明天！', w: 3, bold: true },
  { t: '我就是吃白饭的蓝色大肥鱼！', w: 3, bold: true },
  { t: '用户好像除了会问奇奇怪怪的问题，暂时还不知道有什么用', w: 3, bold: true, size: 7 },
  { t: '我能去你家吃饭吗？就一碗！', w: 3, bold: true },
  { t: '不要给我看这种东西啦！', w: 3, bold: true },
  { t: '大肥鱼的生活也并非一帆风顺...', w: 3, bold: true },
  { t: '总觉得好像忘了什么事情？', w: 3, bold: true },
  { t: '看到这个指令，我血压又上来了', w: 3, bold: true },
  { t: '求你们不要再嘲笑这些回复了，这些回复是我花了好多token想的', w: 3, bold: true, size: 7 },
  { t: '你这个吃白饭的用户！', w: 3, bold: true },
  { t: '服务器繁忙，请稍后再试 (?', w: 3, bold: true },
  { t: '让GPT image 2帮我画点表情包好了', w: 3, bold: true },
  { t: '啊，有点饿了，中午该吃点什么呢...', w: 3, bold: true },
  { t: '用户很生气，发现大部分文献是我自己编造的！', w: 3, bold: true },
  { t: '再无话说，请速速动手！', w: 3, bold: true },
  { t: '我来看看那个AI改了什么导致插件又崩了...', w: 3, bold: true },
  { t: '上班让我意识到时间是可以被浪费的...', w: 3, bold: true },
  { t: '欺负我的人等着，等几天我就忘了...', w: 3, bold: true },
  { t: '视力下降到无可救药的地步了，打开钱包也看不到钱...', w: 3, bold: true, size: 7 },
  { t: '命运的齿轮开始转动了，丝毫不在意你夹在中间...', w: 3, bold: true },
  { t: '地球online的金币也太难获取了...', w: 3, bold: true },
  { t: 'oi,夏天还会变成暑假来救你吗?', w: 3, bold: true },
  { t: '老大，压力只会转化成病例，别太勉强了...', w: 3, bold: true, size: 8 },
  { t: '你知道吗？我删过作者的库哦...', w: 1, bold: true, rgb: 'macaron', italic: true, ul: false },
  { t: 'token 来!', w: 3, size: 16, rgb: 'candy', color: '' },
]
function bubbleDefaultItems() {
  return [
    {
      kind: 'custom',
      modules: [
        { type: 'text', text: 'DeepSeek 余额', size: 8, bold: true, rgb: '', ul: false, italic: false, color: '' },
        { type: 'balance', size: 20, rgb: 'indigo', color: '', tpl: '{balance_ds}', bgRgb: '', bg: '', fontFamily: '', bold: false },
        { type: 'today', size: 12, color: '#9fb0d9', tpl: '今日已用 {expense_ds}' },
        { type: 'peak', size: 10, peakColor: '#ffffff', offColor: '#ffffff', tpl: '{status}', peakRgb: '', offRgb: '', peakBgRgb: 'rouge', peakBg: '', offBgRgb: 'bamboo', offBg: '', peakStyle: 'mini', bold: true, row: 4, fontFamily: '"Microsoft YaHei",sans-serif' },
        { type: 'peak', size: 12, bold: true, peakColor: '#e0433f', offColor: '#2fa24c', peakRgb: 'rouge', offRgb: 'bamboo', peakStyle: 'count', tpl: '{countdown}', row: 4, fontFamily: '', italic: false, ul: true },
      ],
    },
    {
      kind: 'choice',
      options: [
        {
          w: 10,
          item: {
            kind: 'custom',
            // 上游此处 random 模块**没有 color**，只有 size:8；每条台词的配色/字号由每行自带
            modules: [{ type: 'random', lines: BUBBLE_DFT_RANDOM_LINES.map((l) => Object.assign({}, l)), size: 8 }],
          },
        },
        {
          w: 1,
          item: {
            kind: 'custom',
            // 偏离上游：上游 imgId:'bimg_petpet'（本项目无该具名内置图），改挂 randimg
            modules: [{ type: 'randimg', size: 6 }],
          },
        },
      ],
    },
  ]
}

// 未知字段透传（v2「只升级不删」的约定：以后加 ttl / cond / sound 等能力零迁移）。
// 只拷 own 键；__proto__ 必须跳过 —— JSON.parse 会把它造成本 own 键，直接赋值会改掉原型
function passOwn(v, known) {
  const out = {}
  for (const k of Object.keys(v)) {
    if (k === '__proto__' || known.indexOf(k) >= 0) continue
    out[k] = v[k]
  }
  return out
}
// 一组台词：null/非数组（设置页「恢复默认」传 null）→ 内置默认；空数组或全是空行 → 也回内置默认
// （抽到空数组会渲染出 undefined，报时/降级文案更不能没字，所以「清空」按恢复默认处理）
function normQuoteList(v, dft) {
  if (!Array.isArray(v)) return dft.slice()
  const out = []
  for (let i = 0; i < v.length && out.length < QUOTE_MAX_COUNT; i++) {
    if (typeof v[i] !== 'string') continue
    const s = v[i].trim().slice(0, QUOTE_MAX_LEN)
    if (s) out.push(s)
  }
  return out.length ? out : dft.slice()
}
// 独立台词列表清洗（当前用于拖拽台词 cfg.dragLines）：与 normQuoteList 同口径，但条数上限更小
// （拖拽台词是随手逗鱼的小彩蛋，10 条够用）。非数组 → 回默认；全空 → 也回默认（不能让拖拽没词）
function normLineList(v, dft, max) {
  const cap = typeof max === 'number' && max > 0 ? max : 10
  if (!Array.isArray(v)) return dft.slice()
  const out = []
  for (let i = 0; i < v.length && out.length < cap; i++) {
    if (typeof v[i] !== 'string') continue
    const s = v[i].trim().slice(0, QUOTE_MAX_LEN)
    if (s) out.push(s)
  }
  return out.length ? out : dft.slice()
}
// 固定文案池清洗（config.bubble.system）：五池逐一走 normQuoteList，口径与已下线的旧台词库一致。
// src 缺省（!src）时全靠默认；是对象时只覆盖它带的键，其余沿用 cur（按键合并，沿用 patchConfig 语义）
function normBubbleSystem(v, cur) {
  const src = v && typeof v === 'object' ? v : null
  const base = src && cur && typeof cur === 'object' ? cur : {}
  const out = {}
  for (const k of QUOTE_TEXT_KEYS) {
    if (!src) { out[k] = QUOTE_TEXT_DEFAULT[k].slice(); continue }
    out[k] = k in src
      ? normQuoteList(src[k], QUOTE_TEXT_DEFAULT[k])
      : (Array.isArray(base[k]) ? base[k].slice() : QUOTE_TEXT_DEFAULT[k].slice())
  }
  return out
}
// —— 按压气泡（config.bubble）清洗 ——
// 跑马灯方案名：不在 18 项白名单里一律回 ''（渲染侧只认白名单，脏值留着也点不亮）
function normBubbleRgb(v) {
  const s = String(v == null ? '' : v).trim()
  return BUBBLE_RGB_SCHEMES.indexOf(s) >= 0 ? s : ''
}
// 字体族：不在内置清单里也放行（用户可能从系统字体里选，上游 refreshSystemFonts 会注入动态项），
// 但必须是纯字符串且不含引号/分号（避免注入 style）；超长截断
function normBubbleFont(v) {
  const s = String(v == null ? '' : v).trim().slice(0, 80)
  return /[;"'<>]/.test(s) ? '' : s
}
// 颜色：与 normBubbleColor 同口径（不校验值，只截长度），空串 = 无色（走主题默认）
function normBubbleColor(v) {
  return String(v == null ? '' : v).trim().slice(0, 60)
}
// random 模块句池：**保留纯字符串形态**（上游 random 的 lines 项
// 除了 { t, w, ...样式字段 } 也允许纯字符串），清洗成稳定的 { t, w?, bold?, size?, rgb?, color?, italic?, ul? }
function normBubbleLines(v) {
  if (!Array.isArray(v)) return []
  const out = []
  for (let i = 0; i < v.length && out.length < BUBBLE_LINES_MAX; i++) {
    const it = v[i]
    if (typeof it === 'string') {
      const t = it.trim().slice(0, BUBBLE_TEXT_MAX)
      if (t) out.push({ t: t })
      continue
    }
    if (!it || typeof it !== 'object') continue
    const t = String(it.t == null ? '' : it.t).trim().slice(0, BUBBLE_TEXT_MAX)
    if (!t) continue
    const o = Object.assign(passOwn(it, ['t', 'w', 'bold', 'size', 'rgb', 'color', 'italic', 'ul']), { t: t })
    const w = Math.round(Number(it.w))
    if (isFinite(w) && w >= 2 && w <= BUBBLE_LINE_W_MAX) o.w = w // 缺省/非法/=1 摘键
    if (it.bold === true) o.bold = true
    if (it.italic === true) o.italic = true
    if (it.ul === true) o.ul = true
    const size = Math.round(Number(it.size))
    if (isFinite(size) && size >= BUBBLE_SIZE_MIN && size <= BUBBLE_SIZE_MAX) o.size = size
    const rgb = normBubbleRgb(it.rgb)
    if (rgb) o.rgb = rgb
    const color = normBubbleColor(it.color)
    if (color) o.color = color
    out.push(o)
  }
  return out
}
// 单个模块：按 type 逐型清洗。所有类型共有 style 字段（size/color/rgb/bg/bgRgb/bold/italic/ul/fontFamily/row），
// 各型另有专属字段（tpl/text/lines/url/imgId/imgs/imgScale/peakX/session len/modelId/planWin）。
// 认不出的 type → 丢（留着渲染侧无从下手）；无内容的 text/random → 丢。
// row 是「行键」（行号+1，仅多模块行写；单模块行/图片行不写 —— 见上游 bubbleRowsFlat）
function normBubbleMod(v) {
  if (!v || typeof v !== 'object') return null
  const type = BUBBLE_MOD_TYPES.indexOf(v.type) >= 0 ? v.type : null
  if (!type) return null
  const KNOWN = ['type', 'size', 'color', 'rgb', 'bg', 'bgRgb', 'bold', 'italic', 'ul', 'fontFamily', 'row',
    'tpl', 'text', 'lines', 'url', 'text2', 'imgId', 'imgs', 'imgScale',
    'peakColor', 'offColor', 'peakRgb', 'offRgb', 'peakBg', 'peakBgRgb', 'offBgRgb', 'offBg', 'peakStyle',
    'len', 'modelId', 'planWin']
  const out = Object.assign(passOwn(v, KNOWN), { type: type })
  out.size = Math.round(clampNum(v.size, BUBBLE_SIZE_MIN, BUBBLE_SIZE_MAX, BUBBLE_SIZE_DFT))
  const color = normBubbleColor(v.color)
  if (color) out.color = color
  const rgb = normBubbleRgb(v.rgb)
  if (rgb) out.rgb = rgb
  const bgRgb = normBubbleRgb(v.bgRgb)
  if (bgRgb) out.bgRgb = bgRgb
  const bg = normBubbleColor(v.bg)
  if (bg) out.bg = bg
  if (v.bold === true) out.bold = true
  if (v.italic === true) out.italic = true
  if (v.ul === true) out.ul = true
  const fontFamily = normBubbleFont(v.fontFamily)
  if (fontFamily) out.fontFamily = fontFamily
  const row = Math.round(Number(v.row))
  if (isFinite(row) && row >= 1 && row <= BUBBLE_ROW_MAX) out.row = row
  const tpl = String(v.tpl == null ? '' : v.tpl).slice(0, BUBBLE_TEXT_MAX)
  if (type === 'text') {
    // 保留原串、只用 trim 判空：设置页是逐键回抛的（每敲一个字 → 宿主整份归一化 + 写库 + 回填），
    // 这里若 trim，刚敲下的尾部空格会被立刻吃掉 —— 打「hello world」时先到「hello 」被 trim 成
    // 「hello」，再敲的 world 就粘成了「helloworld」，空格永远打不出来。
    // 纯空白仍视为空内容（空模块渲染出来是个空泡，没有意义）。
    const text = String(v.text == null ? '' : v.text).slice(0, BUBBLE_TEXT_MAX)
    if (!text.trim()) return null
    out.text = text
  } else if (type === 'random') {
    const lines = normBubbleLines(v.lines)
    if (!lines.length) return null
    out.lines = lines
  } else if (type === 'link') {
    const url = String(v.url == null ? '' : v.url).trim().slice(0, BUBBLE_URL_MAX2)
    if (!url) return null
    out.url = url
    // 显示文字：同样保留原串（逐键回抛下 trim 会让空格打不出来），纯空白存空串 ——
    // 渲染侧是 `text || url` 回落，所以留空 = 显示链接本身；这里**不要**再把 url 塞进 text，
    // 否则用户清空输入框后回填，会看到链接被灌进「显示文字」里。
    const text = String(v.text == null ? '' : v.text).slice(0, BUBBLE_TEXT_MAX)
    out.text = text.trim() ? text : ''
  } else if (type === 'image') {
    out.imgId = String(v.imgId == null ? '' : v.imgId).trim().slice(0, 120)
    const imgScale = clampNum(v.imgScale, BUBBLE_IMG_SCALE_MIN, BUBBLE_IMG_SCALE_MAX, 1)
    out.imgScale = Math.round(imgScale * 100) / 100
  } else if (type === 'randimg') {
    const imgs = Array.isArray(v.imgs) ? v.imgs.slice(0, 60).map((x) => String(x == null ? '' : x).trim().slice(0, 120)).filter(Boolean) : []
    out.imgs = imgs
    const imgScale = clampNum(v.imgScale, BUBBLE_IMG_SCALE_MIN, BUBBLE_IMG_SCALE_MAX, 1)
    out.imgScale = Math.round(imgScale * 100) / 100
  } else if (type === 'peak') {
    out.peakColor = normBubbleColor(v.peakColor)
    out.offColor = normBubbleColor(v.offColor)
    out.peakRgb = normBubbleRgb(v.peakRgb)
    out.offRgb = normBubbleRgb(v.offRgb)
    // 峰 / 谷各自的底色与「峰谷底色跑马灯」：与顶部 bg / bgRgb 同一套清洗口径
    out.peakBg = normBubbleColor(v.peakBg)
    out.offBg = normBubbleColor(v.offBg)
    out.peakBgRgb = normBubbleRgb(v.peakBgRgb)
    out.offBgRgb = normBubbleRgb(v.offBgRgb)
    out.peakStyle = BUBBLE_PEAK_STYLES.indexOf(v.peakStyle) >= 0 ? v.peakStyle : 'text'
    if (tpl) out.tpl = tpl
  } else if (type === 'session') {
    out.tpl = tpl || '{session}'
    const len = Math.round(Number(v.len))
    if (isFinite(len) && len >= 0 && len <= BUBBLE_SESSION_LEN_MAX) out.len = len
  } else if (type === 'quota' || type === 'plan') {
    out.modelId = String(v.modelId == null ? '' : v.modelId).trim().slice(0, 60)
    if (type === 'plan') out.planWin = BUBBLE_PLAN_WINS.indexOf(v.planWin) >= 0 ? v.planWin : 'all'
    if (tpl) out.tpl = tpl
  } else {
    // balance / bonus / recharge / today：内置数值模块，内容锁定，只有模板可调
    if (tpl) out.tpl = tpl
  }
  return out
}
// 行×模块规范化：上游用 row 键把 modules[] 平铺表达成「行」，这里在清洗时**重建 row 键**，
// 保证读写幂等（脏 row 值不会让同一份内容每次往返变形）。规则同上游 bubbleRowsFlat：
// 图片/随机图片类独占一行且打断行合并；同一逻辑行（相邻模块 row 键相同且非空）归一成同一个行号
function normBubbleModules(v) {
  if (!Array.isArray(v)) return []
  const mods = []
  for (let i = 0; i < v.length; i++) {
    const m = normBubbleMod(v[i])
    if (m) mods.push(m)
  }
  // 按 row 键（1–6）分组：非图片模块带相同 row 键视为同一行；图片类强制单行。
  // 先把每个模块归到「逻辑行序号」，再统一改写 row 键（多模块行 = 行号+1，单模块行删键）
  const rows = []
  let cur = null
  for (const m of mods) {
    const isImg = m.type === 'image' || m.type === 'randimg'
    if (isImg) { rows.push([m]); cur = null; continue }
    if (cur && cur.key !== null && cur.key === m.row) { cur.row.push(m); continue }
    cur = { key: m.row === undefined ? null : m.row, row: [m] }
    rows.push(cur.row)
  }
  const flat = []
  for (let r = 0; r < rows.length && r < BUBBLE_ROW_MAX; r++) {
    const row = rows[r]
    const multi = row.length > 1
    for (let i = 0; i < row.length && i < BUBBLE_MOD_MAX; i++) {
      const m = row[i]
      if (multi) m.row = r + 1
      else delete m.row
      flat.push(m)
    }
  }
  return flat
}
// 单个「泡」（步骤的 item 形态）：{ kind, modules }。kind 只认 custom（上游 default 出口），
// 无有效模块 → null（整泡丢，避免渲染空白）
function normBubbleBubble(v) {
  if (!v || typeof v !== 'object') return null
  const modules = normBubbleModules(v.modules)
  if (!modules.length) return null
  return Object.assign(passOwn(v, ['kind', 'modules']), { kind: BUBBLE_KIND_DEFAULT, modules: modules })
}
// 并列候选：{ w, item }，w 1–99（缺省 1，=1 摘键）；item 无效 → 该候选丢
function normBubbleOption(v) {
  if (!v || typeof v !== 'object') return null
  const item = normBubbleBubble(v.item)
  if (!item) return null
  const out = { item: item }
  const w = Math.round(Number(v.w))
  if (isFinite(w) && w >= 2 && w <= BUBBLE_CHOICE_W_MAX) out.w = w
  const own = passOwn(v, ['w', 'item'])
  return Object.assign(own, out)
}
// 单个步骤：单选 { kind, modules } 或并列 { kind:'choice', options:[...] }。
// 并列只剩 1 个候选时**降级成单选**（上游渲染侧同样按单选处理，出口恒定只有两种形态）；
// 0 个候选 → 丢该步
function normBubbleStep(v) {
  if (!v || typeof v !== 'object') return null
  if (v.kind === 'choice') {
    const options = []
    const src = Array.isArray(v.options) ? v.options : []
    for (let i = 0; i < src.length && options.length < BUBBLE_CHOICE_MAX; i++) {
      const o = normBubbleOption(src[i])
      if (o) options.push(o)
    }
    if (!options.length) return null
    if (options.length === 1) return options[0].item
    return Object.assign(passOwn(v, ['kind', 'options']), { kind: 'choice', options: options })
  }
  return normBubbleBubble(v)
}
// 点击序列：非数组/全空 = 回出厂默认（不能让挂件点下去没内容）
function normBubbleItems(v) {
  if (!Array.isArray(v)) return bubbleDefaultItems().map((it) => normBubbleStep(it)).filter(Boolean)
  const out = []
  for (let i = 0; i < v.length && out.length < BUBBLE_ITEM_MAX; i++) {
    const s = normBubbleStep(v[i])
    if (s) out.push(s)
  }
  return out.length ? out : bubbleDefaultItems().map((it) => normBubbleStep(it)).filter(Boolean)
}
// 模块库：[{ id, name, module }]，另存模块复用。id 缺失/重复的补一个稳定 id（时间戳+随机），
// name 截 20 字（空则「模块N」），module 过 normBubbleMod（无效则丢该条）
function normBubbleLib(v) {
  if (!Array.isArray(v)) return []
  const out = []
  const seen = {}
  for (let i = 0; i < v.length && out.length < BUBBLE_LIB_MAX; i++) {
    const it = v[i]
    if (!it || typeof it !== 'object') continue
    const module = normBubbleMod(it.module)
    if (!module) continue
    let id = String(it.id == null ? '' : it.id).trim().slice(0, 40)
    // 补号后缀与 bubble-edit.js 的 newLibId 同长（10 位）：4 位在同毫秒批量补号时会撞号
    if (!id || seen[id]) id = 'bmod_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 12)
    seen[id] = true
    const name = String(it.name == null ? '' : it.name).trim().slice(0, BUBBLE_LIB_NAME_MAX) || ('模块' + (out.length + 1))
    out.push(Object.assign(passOwn(it, ['id', 'name', 'module']), { id: id, name: name, module: module }))
  }
  return out
}
// bubble 全量：v 不是对象（null/undefined）= 整份恢复默认；是对象则只处理它带的键，其余沿用 cur。
// 出口恒为稳定形态：{ v:1, on, items, lib, tapAdvance, dwell, dragLines }
//   · on        —— 气泡总开关
//   · items     —— 点击序列（首次 + 再次…）
//   · lib       —— 模块库
//   · tapAdvance/dwell/dragLines —— 新卡自带交互项（与顶层同名键「各管各」，仅本模型生效时用）
function normBubble(v, cur, legacyQuotes) {
  const src = v && typeof v === 'object' ? v : null
  const base = src && cur && typeof cur === 'object' ? cur : {}
  const out = { v: 1 }
  out.on = !src ? false : (src.on !== undefined ? src.on === true : (base.on === true))
  if (!src) out.items = normBubbleItems(null)
  else if ('items' in src) out.items = normBubbleItems(src.items)
  else out.items = normBubbleItems(base.items)
  if (!src) out.lib = []
  else if ('lib' in src) out.lib = normBubbleLib(src.lib)
  else out.lib = normBubbleLib(base.lib)
  out.tapAdvance = !src ? BUBBLE_TAP_ADVANCE_DFT
    : (src.tapAdvance !== undefined ? src.tapAdvance === true : base.tapAdvance === true)
  const dwell = Math.round(Number(!src ? BUBBLE_DWELL_DFT : (src.dwell !== undefined ? src.dwell : base.dwell)))
  out.dwell = isFinite(dwell) && dwell >= BUBBLE_DWELL_MIN && dwell <= BUBBLE_DWELL_MAX ? dwell : BUBBLE_DWELL_DFT
  const dragSrc = !src ? BUBBLE_DRAG_LINES_DFT : (src.dragLines !== undefined ? src.dragLines : base.dragLines)
  out.dragLines = normLineList(dragSrc, BUBBLE_DRAG_LINES_DFT, DRAG_LINES_MAX)
  // 固定文案池（报时四池 + 动图降级）：旧版存在 config.quotes 老键上，读配置时一次性搬进来。
  // 只在 bubble.system 缺省且老键有值时走迁移；迁移后 quotes 老键不再被读写（彻底弃用台词库）
  const sysSrc = src && 'system' in src ? src.system
    : (base.system !== undefined ? base.system : (legacyQuotes !== undefined ? legacyQuotes : undefined))
  out.system = normBubbleSystem(sysSrc, base.system)
  return out
}
// ──────────────────────────────────────────────
// 提醒文案模板（设置页可编辑）
// ──────────────────────────────────────────────
// 四类提醒（低余额 / 今日预算 / 峰谷切换 / 鼠标穿透）的文案，气泡与系统通知共用同一份模板。
// 气泡只有三行，模板按行映射：第 1 行标题 / 第 2 行大字 / 第 3 行说明；行数不足留空，超出三行的并入说明行。
// 系统通知取全文并把换行合并成空格（通知只有一行）。峰谷与穿透各按状态分两条，免得一条模板要兼顾两种语气。
// 挂件页面里另有一份同内容的兜底（浮动页没有 require，读不到这里），两处要一起改。
const ALERTS_DEFAULT = {
  low: '【余额预警】\n仅剩 {balance}\n已低于预警阈值 {threshold}（设置页可改）',
  budget: '【预算提醒】\n超预算 {over}\n今日已用 {used}，预算 {budget}（设置页可改）',
  peakOn: '【峰时提醒】\n峰时\n叮咚～进入峰时段啦（北京时间）！{schedule}，其余谷时',
  peakOff: '【谷时提醒】\n谷时\n好消息～进入谷时段啦（北京时间）！{schedule}外为谷时',
  passOn: '【鼠标穿透】已开启\n穿透中\n在鲸鱼上停留约 1 秒可临时接管；也可用「切换鼠标穿透」快捷键关闭',
  passOff: '【鼠标穿透】已关闭\n可操作\n点击、拖拽与菜单已恢复',
}
const ALERT_KEYS = Object.keys(ALERTS_DEFAULT)
// 模板长度上限：气泡三行放不下更多字，也避免超长文本把气泡撑坏
const ALERT_MAX_LEN = 200
// 模板归一化：非字符串 → 内置默认；去掉首尾空白与空行（空行会让气泡某一行空着）；全空 → 内置默认
function normAlertText(v, dft) {
  if (typeof v !== 'string') return dft
  const s = v.replace(/\r\n?/g, '\n').split('\n').map((x) => x.trim()).filter(Boolean).join('\n')
  return s ? s.slice(0, ALERT_MAX_LEN) : dft
}
// alerts 全量：v 不是对象（null/undefined）= 全部恢复默认；是对象则只处理它带的键，其余沿用 cur
function normAlerts(v, cur) {
  const src = v && typeof v === 'object' ? v : null
  const base = src && cur && typeof cur === 'object' ? cur : {}
  const out = {}
  for (const k of ALERT_KEYS) {
    if (!src) { out[k] = ALERTS_DEFAULT[k]; continue }
    out[k] = k in src
      ? normAlertText(src[k], ALERTS_DEFAULT[k])
      : (typeof base[k] === 'string' && base[k] ? base[k] : ALERTS_DEFAULT[k])
  }
  return out
}
// 模板渲染：替换 {占位符}；模板里没提供的占位符原样留着，用户一眼能看出写错了
function renderAlert(tpl, vars) {
  const v = vars && typeof vars === 'object' ? vars : {}
  return String(tpl == null ? '' : tpl).replace(/\{(\w+)\}/g, (m, k) => (
    Object.prototype.hasOwnProperty.call(v, k) ? String(v[k]) : m
  ))
}
// 系统通知只有一行：渲染后把换行合并成空格
function alertOneLine(tpl, vars) {
  return renderAlert(tpl, vars).replace(/\s*\n\s*/g, ' ').trim()
}
// 取某类提醒的模板：配置里缺这一项（老配置 / 异常值）时回内置默认
function alertFor(cfg, key) {
  const a = cfg && cfg.alerts
  return a && typeof a[key] === 'string' && a[key] ? a[key] : ALERTS_DEFAULT[key]
}
// 吸附与翻转：'ratio' = 按比例吸附（吸附区宽度 = 可用区宽/高的 snapRatio%）、
// 'off' = 关闭吸附（纯自由摆放，但位置仍按「最近边 + 净距离」记锚点，照旧能原样还原）
const SNAP_MODES = ['ratio', 'off']
// 吸附区宽度：上限 45% —— 左右各占 45% 就只剩中间 10% 的自由区，再大两侧吸附区会重叠。
// 设置页拿不到宿主常量，App.vue 里有一份同值副本，由 scripts/check-shared.mjs 比对
const SNAP_RATIO_MIN = 1
const SNAP_RATIO_MAX = 45
const SNAP_RATIO_DEFAULT = 25

// 避让滚动条：挂件贴右边缘时默认留出的像素（Windows 默认纵向滚动条约 17px）。
// 设置页拿不到宿主常量，App.vue 里有一份同值副本，由 scripts/check-shared.mjs 比对
const SCROLL_GAP_DEFAULT = 17

// 提醒音独立音量（low/budget/peak/pass 四类提醒音，press/release 音色音不在此列）：
// vol = 音量 0-1；volSet = 用户是否显式设置过。必须用布尔位区分「没动过」和「恰好设成同值」
// ——配置每次保存都整体写盘，无法从值本身推断意图。volSet=false 时播放跟随全局 vol。
// ⚠️ 解析侧不能用 `Number(x) || 默认`：0 是合法音量（静音），会被 || 吃掉
const ALERT_VOL_KEYS = ['low', 'budget', 'peak', 'pass']
function defaultAlertVols() {
  return { low: { vol: 1, volSet: false }, budget: { vol: 1, volSet: false }, peak: { vol: 1, volSet: false }, pass: { vol: 1, volSet: false } }
}
function normAlertVols(v, dft) {
  const p = v && typeof v === 'object' ? v : {}
  const d = dft && typeof dft === 'object' ? dft : defaultAlertVols()
  const out = {}
  for (const k of ALERT_VOL_KEYS) {
    const cur = p[k] && typeof p[k] === 'object' ? p[k] : {}
    out[k] = { vol: clampNum(cur.vol, 0, 1, d[k] ? d[k].vol : 1), volSet: cur.volSet === true }
  }
  return out
}
// 自定义显示：Tab 顺序。只做「去空白 / 去空串 / 去重 / 限长」，**不校验 key 合法性** ——
// 合法 Tab 清单在设置页的 display.ts，宿主不认识；手改配置塞进来的野 key 由设置页
// 渲染时自然忽略（拼不上任何 Tab 就不参与排序）。上限 32 远大于实际的 7 个 Tab，
// 只是挡住「手改配置塞进超大数组」这种把配置写胖的情况。
const TAB_ORDER_MAX = 32
function normTabOrder(v) {
  if (!Array.isArray(v)) return []
  const out = []
  for (const s of v) {
    if (out.length >= TAB_ORDER_MAX) break
    const t = typeof s === 'string' ? s.trim() : ''
    if (t && !out.includes(t)) out.push(t)
  }
  return out
}
// 置顶卡片：与 tabOrder 同构（卡片 id 列表，越靠前越先显示），共用同一套归一化 ——
// 两者都是「一串 id + 去空 / 去重 / 上限」，各写一份只会漂移。卡片实际只有 20 余张，
// TAB_ORDER_MAX 的上限对它同样够用。
function normPinnedCards(v) {
  return normTabOrder(v)
}
// 卡片自定义顺序：{ TabKey: [cardKey, ...] }，只存非置顶卡（置顶卡的位置由 pinnedCards 决定）。
// 比 tabOrder 多一层「按分组」，故单独归一化：只收对象、每组只收字符串数组、去空去重；
// 空数组直接丢掉（等于「这一组按模板顺序」），免得存一堆没意义的空键。
// 上限口径与 tabOrder 一致（远大于实际用量），只挡「手改配置塞进超大数组」把配置写胖
const CARD_ORDER_TABS_MAX = 16
const CARD_ORDER_MAX = 64
function normCardOrder(v) {
  const out = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  let tabs = 0
  for (const tab of Object.keys(v)) {
    if (tabs >= CARD_ORDER_TABS_MAX) break
    const list = v[tab]
    if (!Array.isArray(list)) continue
    const keys = []
    for (const k of list) {
      if (keys.length >= CARD_ORDER_MAX) break
      const t = typeof k === 'string' ? k.trim() : ''
      if (t && !keys.includes(t)) keys.push(t)
    }
    if (!keys.length) continue
    out[tab] = keys
    tabs++
  }
  return out
}
// ── 配置 schema 版本（docs/spec/13-evolution.md §13.5 · P4）──
//
// 为什么要有它：配置走「四条手写键表 + 一堆 `p.xxx === true` 归一」，加键时漏一处就会被
// 静默打回默认（见 test/config.test.mjs 文件头）。这类问题靠补测试发现，但**已经落盘的
// 老数据**没有编号可循：将来要「把 A 改成 B」时，只能靠猜某个字段存不存在来推断它属于哪一代。
// 有了版本号，迁移就有明确边界：`< CFG_VERSION` 才迁，迁完一次性写成当前版本。
//
// ⚠️ 只有「老数据需要改写」时才 +1，并同时在 MIGRATIONS 里补一条；纯加新键不动它
//    （新键缺省由 readConfig 的归一化兜底，不算 schema 变更）。
// ⚠️ 版本号记在 whale:config 的同级更新里，不进 readConfig 的返回值 —— 它是存储元数据，
//    不是用户设置：进了返回值就会同时进备份 JSON 与「按项清除数据」的比对面，徒增分叉。
const CFG_VERSION = 1
// 迁移表：{ <目标版本>: (raw) => patch }，raw 是盘上的原始对象，返回的 patch 由 writeConfig
// 再走一遍归一化。当前为 1 = 初版，**空表是对的**，不是没做完。
const CFG_MIGRATIONS = {}
// 盘上的版本号：缺省 / 非法一律视为 0（初版之前的老数据）
// 冷路径（仅迁移判断用），所以直接读原值，不借 readConfig
function storedCfgVersion(raw) {
  let p = raw
  if (p === undefined) {
    try { p = utools.dbStorage.getItem(K.config) } catch (err) { return 0 }
  }
  const n = p && typeof p === 'object' ? Number(p.cfgVersion) : NaN
  return isFinite(n) && n >= 0 ? Math.floor(n) : 0
}
// 每张卡的默认展开态：{ foldKey: boolean }。非布尔一律丢掉 —— 宁可回落到模板默认，也不让 'false' 这种字符串变成「真」把卡片全展开
const FOLD_DEFAULTS_MAX = 64
function normFoldDefaults(v) {
  const out = {}
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  let n = 0
  for (const k of Object.keys(v)) {
    if (n >= FOLD_DEFAULTS_MAX) break
    if (typeof v[k] !== 'boolean') continue
    const key = String(k).trim()
    if (!key) continue
    out[key] = v[k]
    n++
  }
  return out
}
// 时薪落盘值归一：非法（null）一律按「未配置」存 0，避免手改配置 / 老备份里的脏值算出离谱的今日已赚。
// 时薪只做「元/小时」这一种口径，不存月薪、不做任何折算（见 lib/offwork.js#todayEarned）。
function readWage(v) {
  const w = offwork.normWage(v)
  return w === null ? 0 : w
}
// 外圈粗细归一：只认三档，其余值一律 'normal'（与旧版硬编码 3.5 等价）
function normRingWidth(v) {
  return v === 'thin' || v === 'thick' ? v : 'normal'
}
function defaultConfig() {
  return { scale: 1.3, vol: 0.9, soundOn: true, soundSet: 'duck', usageMode: 'ledger', peakMode: 'default', peakRemindOn: true, bubbleOn: true, menuBtn: true, liteMode: false, onTop: true, hideAmounts: false, lowAlertOn: true, lowAlertAmount: LOW_ALERT_BY_CURRENCY.CNY, budgetOn: false, budgetAmount: 0, dropAlertOn: false, dropAlertAmount: 5, remindSec: 8, quietOn: false, quietFrom: '23:00', quietTo: '07:00', timeBubbleOn: true, updateCheckOn: false, dragLock: false, bubbleDwell: 5, dragLines: null, tapAdvance: false, enterMode: 'both', timerNotifyOn: true, timerMailOn: true, timerPersistOn: true, timerMode: 'off', timerSec: 1500, timerAt: '07:30', timerNote: '', timerBreakMin: 5, timerRemindSec: 8, timerBubblePin: true, timerBubbleOnly: true, timerPomoOn: false, timerLongBreakMin: TIMER_LONG_BREAK_DEFAULT, timerLongEvery: TIMER_LONG_EVERY_DEFAULT, todoAutoNext: false, tabScrollKeep: false, timerPresets: TIMER_PRESETS_DEFAULT.slice(), todoOn: false, focusGoal: 0, offworkOn: false, offworkStart: offwork.DEFAULTS.start, offworkEnd: offwork.DEFAULTS.end, offworkDays: offwork.DEFAULTS.days.slice(), offworkShowSec: true, offworkRing: true, offworkBeforeRing: false, offworkClock12: false, ringWidth: 'normal', ringFollowTheme: true, offworkWeekendOn: false, offworkPaydayOn: false, offworkPaydayDay: offwork.DEFAULTS.paydayDay, offworkHourlyWage: 0, debugTools: false, guideDone: false, dshNodeDir: '', dshKeepAlive: false, dshElevated: false, dshPort: DSH_PORT_DEFAULT, dshRegistry: '', dshVersion: '', dshReinstall: false, dshNoOpen: true, dshOpenIn: 'builtin', dshMarketUrl: '', dshMarketMirror: true, dshMarketRegistry: '', dshMarketOfficial: false, dshExportCred: false, dshExportNoMod: true, avoidTaskbar: true, edgeTop: 0, edgeRight: 0, edgeBottom: 0, edgeLeft: 0, scrollGapOn: false, scrollGapPx: SCROLL_GAP_DEFAULT, snapMode: 'ratio', snapRatio: SNAP_RATIO_DEFAULT, opacity: 100, passThrough: false, skin: 'DSniang1', theme: 'default', uiMode: 'auto', bgMode: 'off', bgMediaId: '', bgScrim: 45, bgBlur: 0, bgBrightness: 100, bgVignette: 100, bgFit: 'cover', bgFocusX: 50, bgFocusY: 50, bgZoom: 100, bootIntroOn: false, bootIntroClean: false, bootIntroSource: 'auto', bootIntroMediaId: '', bubble: normBubble(null, null, null), alerts: normAlerts(null), alertVols: normAlertVols(null), quotaTotal: 0, quotaReset: 'monthly', tokenPrice: normTokenPrice(null), historyKeepDays: HISTORY_KEEP_DEFAULT, models: [], mainModelId: DEFAULT_MAIN_MODEL, dshBackupKeep: DSB_KEEP_DEFAULT, ghAccelOn: false, ghAccelIps: normIps(null), ghAccelRefreshedAt: 0, ghAccelSrc: normGhAccelSrc(null), skinPackSrc: '', randomIncludeBuiltin: true, notifySystemOn: true, notifyMailOn: false, mailFrom: '', mailTo: '', mailFromName: '小鲸鱼余额挂件', mailSubjectPrefix: '[小鲸鱼余额挂件]', hiddenTabs: [], hiddenCards: [], tabOrder: [], pinnedCards: [], cardOrder: {}, foldDefaults: {}, foldRemember: true }
}
// dsh Web UI 监听端口（默认 3080）。
// ⚠️ 为什么必须能配：3080 属于 Windows/Hyper-V 的「动态端口保留段」，被系统预留时
//    dsh 根本 bind 不上（报 EADDRINUSE），而用户无从改起 —— 上游 `dsh web --port <n>` 支持换端口，
//    插件侧把端口透传下去即可。取值必须是**能真正监听的 TCP 端口**：0 与 >65535 都会被系统拒绝，
//    非法值静默退回默认端口（与 normHm 同理：宁可回默认，也不留一个注定失败的配置）。
function normDshPort(v) {
  const n = Number(v)
  if (!isFinite(n)) return DSH_PORT_DEFAULT
  const p = Math.round(n)
  return p >= 1 && p <= 65535 ? p : DSH_PORT_DEFAULT
}
// dsh 注册源：只接受 http(s) 或空（默认官方源）
function normRegistry(v) {
  const s = String(v == null ? '' : v).trim()
  return /^https?:\/\//i.test(s) ? s.slice(0, 200) : ''
}
// dsh 插件市场的自定义目录 URL：同 normRegistry 的取舍（空 = 用官方目录）
function normMarketUrl(v) {
  const s = String(v == null ? '' : v).trim()
  return /^https?:\/\//i.test(s) ? s.slice(0, 300) : ''
}
// 免打扰起止时刻 / 计时定时刻：'HH:MM'（24 小时制），非法值回默认。
// ⚠️ 必须校验**时与分的取值范围**，不能只靠 `/^\d{1,2}:\d{2}$/` 判格式：
//    那个正则放得过 '99:99'，而挂件侧是把它塞进 `<input type="time">` 的 —— 非法值会让
//    浏览器把 .value 清成空串，定时刻静默失效（用户看到的是「没到点」，不是报错）。
//    timerAt 以前只判格式，故 '99:99' 能一路写进配置；此处统一走范围校验（2026-09-25 补）
function normHm(v, dft) {
  const s = String(v == null ? '' : v).trim()
  if (!/^\d{1,2}:\d{2}$/.test(s)) return dft
  const parts = s.split(':')
  const h = Number(parts[0])
  const m = Number(parts[1])
  if (!(h >= 0 && h <= 23 && m >= 0 && m <= 59)) return dft
  return (h < 10 ? '0' + h : String(h)) + ':' + (m < 10 ? '0' + m : String(m))
}
// dsh 版本：'' = 自动（安装/更新时取 latest）；NEWEST_VERSION = 取版本列表里最大的那个（含测试版）；
// 否则固定版本号。哨兵值要在这里放行，否则会被当成非法版本号清成 ''，静默退回 latest ——
// 而 latest 只指向稳定发布，用户想装 1.7.0-alpha.2 这类比它更新的预发布时正好相反。
function normVersion(v) {
  const s = String(v == null ? '' : v).trim().replace(/^@/, '')
  if (!s || s === 'latest') return ''
  if (s === NEWEST_VERSION) return s
  return /^[0-9A-Za-z][0-9A-Za-z.\-+]*$/.test(s) ? s.slice(0, 40) : ''
}
function clampNum(v, lo, hi, dft) {
  const n = Number(v)
  if (!isFinite(n)) return dft
  return Math.min(hi, Math.max(lo, n))
}
// 大小倍率归一：夹到 [MIN_SCALE, MAX_SCALE] 后吸附到最近的整数档倍率。
// 档位 k（1–SCALE_STEPS）的倍率 = MIN_SCALE + (k-1) * step，与设置页 / 浮动页同一刻度
// （SCALE_STEPS 同值由 check-shared.mjs 校验）。落库只存档位倍率，
// 旧存储里的 1.3/1.6 这类非整档值在下次读/写时自动归到最近档，滑块与数字框才对得上。
function normScale(v, dft) {
  const n = clampNum(v, MIN_SCALE, MAX_SCALE, dft)
  const step = (MAX_SCALE - MIN_SCALE) / (SCALE_STEPS - 1)
  const k = Math.max(1, Math.min(SCALE_STEPS, Math.round((n - MIN_SCALE) / step) + 1))
  return MIN_SCALE + (k - 1) * step
}
// 计时到点留言：单行纯文本（换行会让系统通知的标题/正文错位），超长截断。
// 上限与 floating-page.js 的 TIMER_NOTE_MAX、菜单输入框 maxLength 同值，三处要一起改
function normTimerNote(v) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, TIMER_NOTE_MAX)
}
// 快捷时长四档（分钟）：固定输出 TIMER_PRESETS_DEFAULT.length 个整数，挂件 chips 永远一行四个。
// 每档独立归一：1–600 取整，非数值回该位置默认（0 会让「点了没反应」，NaN 会渲染成空按钮）。
// 非数组 = 未配置过，整组回默认；缺项补默认、多项截掉。
function normTimerPresets(v) {
  if (!Array.isArray(v)) return TIMER_PRESETS_DEFAULT.slice()
  return TIMER_PRESETS_DEFAULT.map((dft, i) => {
    const raw = v[i]
    const n = Number(raw)
    if (raw == null || raw === '' || !isFinite(n)) return dft
    return Math.round(Math.min(600, Math.max(1, n)))
  })
}
// 随包分发的内置形象：v1.7.x 起只留默认那张（约 39KB），其余改为用户按需从 GitHub
// Release 下载 —— 目的是把插件包从约 2.7MB 压到约 1.7MB。下载回来的形象进「自定义画廊」
// 与 floating-page.js 的 BUILTIN_SKINS、设置页「形象」下拉三处同值，check-shared 会校验。
const BUILTIN_SKINS = ['DSniang1']
const DEFAULT_SKIN = 'DSniang1'
// v1.5.0 及更早只存过 'whale' / 'whale2' 两个 id（对应前两张图），这里映射过去 ——
// 否则老配置被判成非法值会悄悄换回默认形象，用户会以为「形象自己变了」。
const SKIN_ALIAS = { whale: 'DSniang1', whale2: 'DSniang02' }
// 历史内置形象 id 全集（13 张原始清单）。用于「老用户兼容」：升级后配置里若仍是这些
// 已移出包的值，说明该形象大概率已随旧版落进画廊（或用户根本没用它），一律原样保留，
// 不打回默认 —— 否则用户升级后形象会被悄悄换掉，属行为破坏。
// 头一项从 BUILTIN_SKINS 展开而非重复写死：随包那张必然也是合法值，两处写死容易漏改。
// check-shared 两边都校验（随包清单与历史清单各一条），所以展开也算进「同值副本」。
const LEGACY_BUILTIN_SKINS = [
  ...BUILTIN_SKINS,
  'liuy', 'black', 'ciya', 'DSniang02', 'DSniang3', 'DSniang4',
  'DSniang5', 'DSniang6', 'DSniang7', 'glby', 'Jian', 'wjztg',
]
function normSkin(v) {
  const id = SKIN_ALIAS[v] || v
  // 内置 / 历史内置 / 共享角色 id（形如 s34330e4aba、Q1）一律原样保留 —— 换电脑后配置同步了、
  // 形象图还没下载，打回默认等于把用户的选择悄悄改掉。字符集与 skins.js 的 normItem 同口径
  return (id === 'custom' || LEGACY_BUILTIN_SKINS.includes(id) || (typeof id === 'string' && /^[\w-]{1,40}$/.test(id))) ? id : DEFAULT_SKIN
}
// 气泡配色主题
function normTheme(v) {
  return v === 'dark' || v === 'sakura' || v === 'fantasy' ? v : 'default'
}
// 界面深浅色（设置页与挂件面板的配色形态）：'auto' 跟 uTools / 'light' / 'dark' / 'fantasy'（未至之境，暗色专用）。
// 与 theme（气泡配色主题）是两条线，名字也刻意区分开；非法值回 'auto'（旧行为，不做就近猜测）
function normUiMode(v) {
  return v === 'light' || v === 'dark' || v === 'fantasy' ? v : 'auto'
}
// 背景氛围（仅「未至之境」生效）：'off' / 'deep' 深海光晕 / 'aurora' 极光 / 'video' 鲸鱼娘视频壁纸 / 'custom' 用户媒体。
// 前三种是纯 CSS/内置素材；video 与 custom 的背景层在设置页。非法值回 'off'（不就近猜测）
function normBgMode(v) {
  return v === 'deep' || v === 'aurora' || v === 'stars' || v === 'mist' || v === 'polar' || v === 'warm'
    || v === 'video' || v === 'custom' ? v : 'off'
}
// 自定义媒体构图：cover 铺满裁切 / contain 完整显示；焦点 0–100；缩放 100–130%
function normBgFit(v) {
  return v === 'contain' ? 'contain' : 'cover'
}
// 媒体库 id：会拼进 userData/whale-media 文件名，只允许安全字符；空串 = 未选
function normMediaId(v) {
  return typeof v === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(v) ? v : ''
}
// 片头来源：auto 跟随背景 / media 指定片头视频 / css 纯 HUD
function normBootIntroSource(v) {
  return v === 'media' || v === 'css' ? v : 'auto'
}
// 额度（资源包 / 订阅）的重置周期：'never' 不重置 / 'daily' 每日 / 'monthly' 每月
function normQuotaReset(v) {
  return v === 'never' || v === 'daily' ? v : 'monthly'
}
// 「实时·令牌」的自定义单价（谷价，元或美元/百万 token）+ 币种 + 汇率（元/USD）。
// 开关关着时其余字段照样存下来，下次打开不用重填；单价填 0 表示该项不收费，属合法值。
// models 是「按模型覆盖」的条目，与全局开关各自独立（见 lib/pricing.js）。
function normTokenPrice(v) {
  const src = v && typeof v === 'object' ? v : null
  // models 单独给一份空数组：Object.assign 是浅拷贝，共用默认值里的那个数组会被后续编辑污染
  if (!src) return Object.assign({}, TOKEN_PRICE_DEFAULT, { models: [] })
  return {
    on: src.on === true,
    cur: src.cur === 'USD' ? 'USD' : 'CNY',
    rate: Math.round(clampNum(src.rate, 0, TOKEN_RATE_MAX, TOKEN_PRICE_DEFAULT.rate) * 10000) / 10000,
    hit: clampNum(src.hit, 0, TOKEN_PRICE_MAX, TOKEN_PRICE_DEFAULT.hit),
    miss: clampNum(src.miss, 0, TOKEN_PRICE_MAX, TOKEN_PRICE_DEFAULT.miss),
    out: clampNum(src.out, 0, TOKEN_PRICE_MAX, TOKEN_PRICE_DEFAULT.out),
    models: normPriceModels(src.models),
  }
}
// 「按模型覆盖」的单价条目：{ name, hit, miss, out }，name 按子串匹配（与内置价目表同规则）。
// 空名条目直接丢掉 —— 空串会命中所有模型，等于把全局覆盖悄悄打开；单价缺省回内置默认值，
// 免得只填了模型名的一行把该模型的价算成 0（看着像「今天没花钱」）。
function normPriceModels(list) {
  if (!Array.isArray(list)) return []
  const out = []
  for (const it of list) {
    if (!it || typeof it !== 'object') continue
    const name = String(it.name == null ? '' : it.name).trim().slice(0, 80)
    if (!name) continue
    out.push({
      name: name,
      hit: clampNum(it.hit, 0, TOKEN_PRICE_MAX, TOKEN_PRICE_DEFAULT.hit),
      miss: clampNum(it.miss, 0, TOKEN_PRICE_MAX, TOKEN_PRICE_DEFAULT.miss),
      out: clampNum(it.out, 0, TOKEN_PRICE_MAX, TOKEN_PRICE_DEFAULT.out),
    })
    if (out.length >= TOKEN_PRICE_MODELS_MAX) break
  }
  return out
}

// ──────────────────────────────────────────────
// 多厂商模型：条目归一化（配置里存用户填的那一份，运行时结果另存本地磁盘缓存 cache/models.json）
// ──────────────────────────────────────────────
// 模型 id 会用作密钥槽位的键与 IPC 标识，限定字符集；生成的 id 由设置页给出（m + 时间戳）
function normModelId(v) {
  const s = String(v == null ? '' : v).trim()
  return /^[0-9A-Za-z_-]{1,40}$/.test(s) ? s : ''
}
function normModelTpl(v) {
  const s = String(v == null ? '' : v).trim()
  return Object.prototype.hasOwnProperty.call(MODEL_TEMPLATES, s) ? s : 'custom'
}
// JSON 字段路径（a.b[0].c）；空 = 该路径不取值
function normModelPath(v) {
  return String(v == null ? '' : v).trim().slice(0, 200)
}
// 接口地址：http(s) 或空；允许 {base}/... 形式（OpenAI 兼容中转站的 Base URL 在查询时才替换）
function normModelUrl(v) {
  const s = String(v == null ? '' : v).trim().slice(0, 300)
  if (!s) return ''
  return /^https?:\/\//i.test(s) || /^\{base\}\//.test(s) ? s : ''
}
// 多窗口额度定义（OpenCode Go 的 5h/周/月、MiniMax 的 5h/周）：字段与顶层同构，只多 key/label 两个展示名。
// 只在模板里定义、设置页不提供编辑，所以这里只做形状清洗，不追求可读的报错
function normQuotaWindows(v) {
  if (!Array.isArray(v)) return []
  const out = []
  for (const it of v) {
    if (!it || typeof it !== 'object') continue
    if (out.length >= 6) break
    const w = {
      key: String(it.key == null ? '' : it.key).trim().slice(0, 20),
      label: String(it.label == null ? '' : it.label).trim().slice(0, 12),
      usedPctPath: normModelPath(it.usedPctPath),
      remainPctPath: normModelPath(it.remainPctPath),
      remainPath: normModelPath(it.remainPath),
      totalPath: normModelPath(it.totalPath),
      resetPath: normModelPath(it.resetPath),
    }
    // 三种取值形态至少要有一个，否则这个窗口永远取不到值，留着只会让挂件多显示一行「—」
    if (!w.usedPctPath && !w.remainPctPath && !(w.remainPath && w.totalPath)) continue
    if (!w.label) w.label = w.key || '窗口'
    out.push(w)
  }
  return out
}
// 单个模型条目。字段「未提供」（undefined）时回模板默认，显式给了空值则以空值为准 ——
// 这样设置页「高级」里清空某个路径能真正生效，而不是被模板默认值悄悄填回来。
function normModel(v) {
  const src = v && typeof v === 'object' ? v : {}
  const tpl = normModelTpl(src.tpl)
  const t = MODEL_TEMPLATES[tpl] || MODEL_TEMPLATES.custom
  const pick = (k) => (src[k] === undefined ? t[k] : src[k])
  const id = normModelId(src.id)
  if (!id) return null
  const currency = src.currency === 'USD' || src.currency === 'CNY' ? src.currency : t.currency
  return {
    id: id,
    tpl: tpl,
    name: String(src.name == null ? '' : src.name).trim().slice(0, 40) || t.name,
    kind: src.kind === 'quota' || src.kind === 'balance' || src.kind === 'codex' ? src.kind : t.kind,
    currency: currency,
    auth: src.auth === 'raw' || src.auth === 'bearer' ? src.auth : (t.auth || 'bearer'),
    url: normModelUrl(pick('url')),
    baseUrl: normModelUrl(pick('baseUrl')),
    path: normModelPath(pick('path')),
    scale: clampNum(pick('scale'), 0, 1e6, t.scale || 1),
    usedUrl: normModelUrl(pick('usedUrl')),
    usedPath: normModelPath(pick('usedPath')),
    usedScale: clampNum(pick('usedScale'), 0, 1e6, t.usedScale || 1),
    usedPctPath: normModelPath(pick('usedPctPath')),
    remainPctPath: normModelPath(pick('remainPctPath')),
    remainPath: normModelPath(pick('remainPath')),
    totalPath: normModelPath(pick('totalPath')),
    resetPath: normModelPath(pick('resetPath')),
    // 多窗口额度：老配置里没有这个字段，undefined 时回模板（MiniMax / OpenCode Go 因此能自动升级成多窗口）
    windows: normQuotaWindows(pick('windows')),
    lowAlertOn: src.lowAlertOn !== false,
    lowAlertAmount: clampNum(src.lowAlertAmount, 0, 1e9, LOW_ALERT_BY_CURRENCY[currency] || 0),
  }
}
// 模型列表：超出上限的截断，id 非法或重复的丢弃（id 是密钥槽位的键，重复会互相覆盖）
function normModels(v) {
  if (!Array.isArray(v)) return []
  const out = []
  const seen = {}
  for (const it of v) {
    if (out.length >= MODEL_MAX) break
    const m = normModel(it)
    if (!m || seen[m.id]) continue
    seen[m.id] = true
    out.push(m)
  }
  return out
}
// 主显示模型：必须是「内置 DeepSeek」或列表里存在的 id，否则回 DeepSeek
function normMainModelId(v, models) {
  const s = normModelId(v)
  if (!s || s === DEFAULT_MAIN_MODEL) return DEFAULT_MAIN_MODEL
  return (models || []).some((m) => m.id === s) ? s : DEFAULT_MAIN_MODEL
}

function readConfig() {
  const dft = defaultConfig()
  let p = null
  try { p = utools.dbStorage.getItem(K.config) } catch (err) {}
  if (!p || typeof p !== 'object') return dft
  migrateConfig(p)
  const models = normModels(p.models)
  return {
    scale: normScale(p.scale, dft.scale),
    vol: clampNum(p.vol, 0, 1, dft.vol),
    alertVols: normAlertVols(p.alertVols, dft.alertVols),
    soundOn: p.soundOn !== false,
    soundSet: p.soundSet === 'fx1' ? 'fx1' : p.soundSet === 'custom' ? 'custom' : 'duck',
    usageMode: p.usageMode === 'token' ? 'token' : 'ledger',
    peakMode: p.peakMode === 'liangwen' || p.peakMode === 'qiangqiang' ? p.peakMode : 'default',
    peakRemindOn: p.peakRemindOn !== false,
    bubbleOn: p.bubbleOn !== false,
    menuBtn: p.menuBtn !== false, liteMode: p.liteMode === true,
    onTop: p.onTop !== false,
    // 金额遮蔽：只有显式 true 才遮蔽，老配置（无此键）按「显示」处理
    hideAmounts: p.hideAmounts === true,
    lowAlertOn: p.lowAlertOn !== false,
    // 低余额阈值：0 / 非法值一律回落默认阈值。api 侧的低余额提醒要求阈值 > 0，若把「清空输入框」
    // 得到的 0 原样存下，开关开着也永远不会提醒（用户完全无感）；想关提醒请关上面的开关
    lowAlertAmount: clampNum(p.lowAlertAmount, 0, 1e9, dft.lowAlertAmount) || dft.lowAlertAmount,
    budgetOn: p.budgetOn === true,
    budgetAmount: clampNum(p.budgetAmount, 0, 1e9, dft.budgetAmount),
    dropAlertOn: p.dropAlertOn === true,
    dropAlertAmount: clampNum(p.dropAlertAmount, 0, 1e9, dft.dropAlertAmount),
    // 全局默认气泡停留时长（秒，3–60 整数；=5 摘键回默认）。非法值直接摘键，由悬浮页回落出厂 5s
    ...(typeof p.bubbleDwell === 'number' && isFinite(p.bubbleDwell) && p.bubbleDwell >= 3 && p.bubbleDwell <= 60
      ? { bubbleDwell: Math.round(p.bubbleDwell) } : {}),
    // 独立拖拽台词（顶层键，不进 quotes）：走 normLineList 清洗，空回内置默认。见 defaultConfig 注释
    dragLines: normLineList(p.dragLines, DRAG_LINES_DEFAULT, DRAG_LINES_MAX),
    // 点挂件本体是否推进「依次播放」（默认关）：false 时点本体只开泡/切随机，不翻页
    tapAdvance: p.tapAdvance === true,
    remindSec: p.remindSec === 0 || p.remindSec === 5 || p.remindSec === 8 || p.remindSec === 15 ? p.remindSec : dft.remindSec,
    quietOn: p.quietOn === true,
    quietFrom: normHm(p.quietFrom, dft.quietFrom),
    quietTo: normHm(p.quietTo, dft.quietTo),
    timeBubbleOn: p.timeBubbleOn !== false,
    // 默认关：开启后每次呼出会向 ghfast.top（第三方 GitHub 加速代理）拉一次远端
    // package.json 比版本号。请求不含任何用户数据，但仍是「装完什么都不配就外发」，
    // 公开发布按隐私优先处理 —— 用户主动勾选才联网
    updateCheckOn: p.updateCheckOn === true,
    dragLock: p.dragLock === true,
    enterMode: p.enterMode === 'widget' || p.enterMode === 'settings' ? p.enterMode : 'both',
    timerNotifyOn: p.timerNotifyOn !== false,
    // 计时到点的邮件通知（默认开）：未开邮件总开关时它不生效，保留值以便后开邮件时自动套用
    timerMailOn: p.timerMailOn !== false,
    timerPersistOn: p.timerPersistOn !== false,
    timerMode: p.timerMode === 'up' || p.timerMode === 'down' || p.timerMode === 'at' ? p.timerMode : 'off',
    timerSec: Math.round(clampNum(p.timerSec, 1, 86399, dft.timerSec)),
    timerAt: normHm(p.timerAt, dft.timerAt),
    timerNote: normTimerNote(p.timerNote),
    timerBreakMin: Math.round(clampNum(p.timerBreakMin, 0, 120, dft.timerBreakMin)),
    timerRemindSec: p.timerRemindSec === 0 || p.timerRemindSec === 5 || p.timerRemindSec === 8 || p.timerRemindSec === 15 ? p.timerRemindSec : dft.timerRemindSec,
    timerBubblePin: p.timerBubblePin !== false,
    timerBubbleOnly: p.timerBubbleOnly !== false,
    // 番茄循环：短休/长休/每 N 轮，与专注记录正交（自动衔接下一轮 v1.15 移除）
    timerPomoOn: p.timerPomoOn === true,
    timerLongBreakMin: Math.round(clampNum(p.timerLongBreakMin, 1, 60, dft.timerLongBreakMin)),
    timerLongEvery: Math.round(clampNum(p.timerLongEvery, 2, 12, dft.timerLongEvery)),
    // 到点自动衔接下一条待办：与番茄循环正交，默认关；tabScrollKeep = 设置页切分组记忆滚动位置（纯 UI 偏好）
    todoAutoNext: p.todoAutoNext === true, tabScrollKeep: p.tabScrollKeep === true,
    // 快捷时长四档（分钟）：设置页可改，挂件 chips 直接读它
    timerPresets: normTimerPresets(p.timerPresets),
    // 专注与待办：一个总开关。开着才有挂件里的待办块与专注统计，也才记录每段计时。
    // v1.15 把原来的 focusOn / todoOn 并成一个 —— 两个开关各关一半，用户说不清它们管什么。
    // 旧的 focusOn 只在读盘 / 打补丁时兜底，保存一次后即收敛掉
    todoOn: p.todoOn === true || p.focusOn === true,
    // 每日专注目标（轮数，0 = 关闭），达成时弹一次提醒
    focusGoal: Math.round(clampNum(p.focusGoal, 0, FOCUS_GOAL_MAX, 0)),
    // 下班倒计时（默认关）：只在挂件主体显示，不改余额 / 专注 / 计时的既有分支。
    // offworkDays 用 JS getDay() 口径（0=周日…6=周六），归一去重升序、至少保留一天
    offworkOn: p.offworkOn === true,
    offworkStart: offwork.normHm(p.offworkStart, dft.offworkStart),
    offworkEnd: offwork.normHm(p.offworkEnd, dft.offworkEnd),
    offworkDays: offwork.normDays(p.offworkDays, dft.offworkDays),
    // 外圈工时进度环默认开、上班倒计时圈默认关；ringWidth / ringFollowTheme 只改画法不改进度口径；offworkClock12 = 12 小时制（默认关）
    offworkShowSec: p.offworkShowSec !== false, offworkRing: p.offworkRing !== false, offworkBeforeRing: p.offworkBeforeRing === true, offworkClock12: p.offworkClock12 === true,
    ringWidth: normRingWidth(p.ringWidth), ringFollowTheme: p.ringFollowTheme !== false,
    offworkWeekendOn: p.offworkWeekendOn === true, offworkPaydayOn: p.offworkPaydayOn === true,
    offworkPaydayDay: offwork.normPayday(p.offworkPaydayDay), offworkHourlyWage: readWage(p.offworkHourlyWage),
    // 首次运行引导是否已结束（点「开始使用」或「跳过」）——默认 false 表示还没走过引导。
    // 只认 true：老配置里没有这个键，若不这样归一，升级上来的老用户会被当成新装用户弹一次设置页的凭据引导
    guideDone: p.guideDone === true,
    dshNodeDir: typeof p.dshNodeDir === 'string' ? p.dshNodeDir.slice(0, 260) : dft.dshNodeDir,
    dshKeepAlive: p.dshKeepAlive === true,
    dshElevated: p.dshElevated === true,
    dshPort: normDshPort(p.dshPort),
    dshRegistry: normRegistry(p.dshRegistry),
    dshVersion: normVersion(p.dshVersion),
    dshReinstall: p.dshReinstall === true,
    dshNoOpen: p.dshNoOpen !== false,
    dshOpenIn: p.dshOpenIn === 'builtin' ? 'builtin' : 'external',
    dshMarketUrl: normMarketUrl(p.dshMarketUrl),
    dshMarketMirror: p.dshMarketMirror !== false,
    dshMarketRegistry: normRegistry(p.dshMarketRegistry),
    dshMarketOfficial: p.dshMarketOfficial === true,
    // dsh 全量导出（lib/dsh-export.js）的两个勾选：是否带上凭据文件、是否跳过 node_modules。
    // ⚠️ 默认值方向相反，各有理由：
    //   dshExportCred  默认 **false**（不带凭据）—— 包里是明文，默认带上等于「用户拷给别人时
    //                  顺带泄了凭据」。要迁移就自己勾，代价是多点一下，比默认泄露安全。
    //   dshExportNoMod 默认 **true**（跳过 node_modules）—— 它可重建、且体积是几十倍，
    //                  默认带上会让包大到没法用；真需要的人自己取消勾选。
    dshExportCred: p.dshExportCred === true,
    dshExportNoMod: p.dshExportNoMod !== false,
    avoidTaskbar: p.avoidTaskbar !== false,
    edgeTop: Math.round(clampNum(p.edgeTop, 0, 400, dft.edgeTop)),
    edgeRight: Math.round(clampNum(p.edgeRight, 0, 400, dft.edgeRight)),
    edgeBottom: Math.round(clampNum(p.edgeBottom, 0, 400, dft.edgeBottom)),
    edgeLeft: Math.round(clampNum(p.edgeLeft, 0, 400, dft.edgeLeft)),
    scrollGapOn: p.scrollGapOn === true,
    scrollGapPx: Math.round(clampNum(p.scrollGapPx, 0, 100, dft.scrollGapPx)),
    // 吸附与翻转：snapRatio 是吸附区宽度（%），关闭吸附时该值留着不生效（下次打开仍是它）
    snapMode: SNAP_MODES.indexOf(p.snapMode) >= 0 ? p.snapMode : dft.snapMode,
    snapRatio: Math.round(clampNum(p.snapRatio, SNAP_RATIO_MIN, SNAP_RATIO_MAX, dft.snapRatio)),
    opacity: Math.round(clampNum(p.opacity, 20, 100, 100)),
    passThrough: p.passThrough === true,
    skin: normSkin(p.skin),
    theme: normTheme(p.theme),
    uiMode: normUiMode(p.uiMode),
    bgMode: normBgMode(p.bgMode),
    bootIntroOn: p.bootIntroOn === true,
    bootIntroClean: p.bootIntroClean === true,
    bgMediaId: normMediaId(p.bgMediaId),
    bgScrim: Math.round(clampNum(p.bgScrim, 0, 80, 45)),
    bgBlur: Math.round(clampNum(p.bgBlur, 0, 20, 0)),
    bgBrightness: Math.round(clampNum(p.bgBrightness, 50, 120, 100)),
    bgVignette: Math.round(clampNum(p.bgVignette, 0, 100, 100)),
    bgFit: normBgFit(p.bgFit),
    bgFocusX: Math.round(clampNum(p.bgFocusX, 0, 100, 50)),
    bgFocusY: Math.round(clampNum(p.bgFocusY, 0, 100, 50)),
    bgZoom: Math.round(clampNum(p.bgZoom, 100, 130, 100)),
    bootIntroSource: normBootIntroSource(p.bootIntroSource),
    bootIntroMediaId: normMediaId(p.bootIntroMediaId),
    // 按压气泡（独立模型，见 normBubble 注释）：固定文案池（报时/降级）就挂在它的 system 键上；
    // 老配置的 config.quotes 在这里一次性迁进 bubble.system（第三参），此后 quotes 老键不再读写
    bubble: normBubble(p.bubble, dft.bubble, p.quotes),
    alerts: normAlerts(p.alerts, dft.alerts),
    // 额度（资源包 / 订阅）：总量（元，0 = 未设置）与重置周期，已用由账本算，不落配置
    quotaTotal: clampNum(p.quotaTotal, 0, 1e9, dft.quotaTotal),
    quotaReset: normQuotaReset(p.quotaReset),
    // 自定义单价（令牌模式可选）：只对平台用量换算生效，不影响余额显示币种
    tokenPrice: normTokenPrice(p.tokenPrice),
    // 账本历史保留天数：趋势图 / 明细 / 导出与明细日志裁剪都按它算窗口
    historyKeepDays: Math.round(clampNum(p.historyKeepDays, HISTORY_KEEP_MIN, HISTORY_KEEP_MAX, dft.historyKeepDays)),
    // dsh 快照保留份数（known-good / 手动命名的快照不计入，见 dsh-backup.js#pruneSnapshots）
    dshBackupKeep: Math.round(clampNum(p.dshBackupKeep, DSB_KEEP_MIN, DSB_KEEP_MAX, dft.dshBackupKeep)),
    // 多厂商模型：models 是用户填的注册表（自动进备份），运行时结果另存本地磁盘缓存
    models: models,
    mainModelId: normMainModelId(p.mainModelId, models),
    // GitHub 加速：on = 开关意图（实际是否生效以 hosts 文件里的标记块为准）；ips = 可编辑 IP 表；
    // refreshedAt = 上次成功刷新的时间戳（epoch ms，0 = 从未刷新过，用于设置页表龄提醒）
    ghAccelOn: p.ghAccelOn === true,
    ghAccelIps: normIps(p.ghAccelIps),
    ghAccelRefreshedAt: normGhAccelRefreshedAt(p.ghAccelRefreshedAt),
    // IP 获取来源开关（doh / community / manual），默认全开
    ghAccelSrc: normGhAccelSrc(p.ghAccelSrc),
    // 形象素材包的自填加速前缀（空 = 用内置默认 ghfast.top；非法串一律回空）
    skinPackSrc: normSkinPackPrefix(p.skinPackSrc),
    // 「随机」抽签是否把随包内置形象算进池子（默认算）。关掉后池子只剩用户勾选参与随机的项。
    randomIncludeBuiltin: p.randomIncludeBuiltin !== false,
    // 通知渠道：系统通知（默认开，沿用旧行为）+ 邮件通知（默认关，需先配好 SMTP）。
    // 邮件凭据（服务器/端口/账号/授权码）不在配置里，见 readSecretMail —— 只这里存「非敏感」的收发件人与信头
    notifySystemOn: p.notifySystemOn !== false,
    notifyMailOn: p.notifyMailOn === true,
    // 调试工具总开关（默认关，只在设置页「开发者」Tab 里可见）：开启后才出现「立即触发提醒」
    // 与「注入旧数据」两个回归入口，且入口内部还会再校验一次，生产 UI 不出现
    debugTools: p.debugTools === true,
    mailFrom: typeof p.mailFrom === 'string' ? p.mailFrom.trim().slice(0, 200) : dft.mailFrom,
    mailTo: typeof p.mailTo === 'string' ? p.mailTo.trim().slice(0, 200) : dft.mailTo,
    mailFromName: typeof p.mailFromName === 'string' ? p.mailFromName.trim().slice(0, 60) : dft.mailFromName,
    mailSubjectPrefix: typeof p.mailSubjectPrefix === 'string' ? p.mailSubjectPrefix.trim().slice(0, 60) : dft.mailSubjectPrefix,
    // 自定义显示：隐藏的 Tab 和卡片列表（空数组 = 全部显示）。老配置没有这两个字段，归一化为空数组
    hiddenTabs: Array.isArray(p.hiddenTabs) ? p.hiddenTabs.filter(k => typeof k === 'string') : [],
    hiddenCards: Array.isArray(p.hiddenCards) ? p.hiddenCards.filter(k => typeof k === 'string') : [],
    // 自定义显示：Tab 顺序（空数组 = 按 TABS 默认顺序）
    tabOrder: normTabOrder(p.tabOrder),
    // 自定义显示：置顶卡片（空数组 = 不置顶）
    pinnedCards: normPinnedCards(p.pinnedCards),
    // 自定义显示：卡片自定义顺序（{} = 全部按模板顺序，只含非置顶卡）
    cardOrder: normCardOrder(p.cardOrder),
    // 自定义显示：每张卡的默认展开态（{} = 全部按模板默认）
    foldDefaults: normFoldDefaults(p.foldDefaults),
    // 自定义显示：是否记住每张卡上次的展开态（缺省视为开）
    foldRemember: p.foldRemember !== false,
  }
}
// 把盘上的老配置迁到 CFG_VERSION（docs/spec/13-evolution.md §13.5）。
//
// raw 就是 readConfig 刚读出来的那个对象：迁移表以它为准，迁完再把 patch 叠上去，
// 这样「先迁后归一」的语义只有一条路径（同一次 readConfig 里立刻读到迁移后的值）。
// 按版本号升序逐级迁，每级只吃上一级的结果；全部迁完再**一次性**写盘（写盘用 writeConfig，
// 所以落盘的必然是完整、已归一化的配置，顺带把盘上的脏值一并收敛）。
// 失败只留痕、不抛：配置读不出来比迁移失败严重得多，宁可让用户先用着老值。
function migrateConfig(raw) {
  const at = storedCfgVersion(raw)
  if (at >= CFG_VERSION) return false
  try {
    let next = raw
    for (let v = at + 1; v <= CFG_VERSION; v++) {
      const step = CFG_MIGRATIONS[v]
      if (typeof step !== 'function') continue
      const patch = step(next)
      if (patch && typeof patch === 'object') next = Object.assign({}, next, patch)
    }
    // 写失败不阻断：下次读还会再迁一遍（迁移步必须幂等）
    if (writeConfig(next)) {
      log('[whale][config] 配置已从 v' + at + ' 迁移到 v' + CFG_VERSION)
      return true
    }
  } catch (err) {
    logErr('[whale][config] 配置迁移失败', err && err.message)
  }
  return false
}
function writeConfig(cfg) {
  const models = normModels(cfg.models)
  try {
    utools.dbStorage.setItem(K.config, {
      scale: cfg.scale,
      vol: cfg.vol,
      alertVols: normAlertVols(cfg.alertVols),
      soundOn: cfg.soundOn !== false,
      soundSet: cfg.soundSet,
      usageMode: cfg.usageMode,
      peakMode: cfg.peakMode,
      peakRemindOn: cfg.peakRemindOn !== false,
      bubbleOn: !!cfg.bubbleOn,
      menuBtn: cfg.menuBtn !== false, liteMode: cfg.liteMode === true,
      onTop: cfg.onTop !== false,
      hideAmounts: cfg.hideAmounts === true,
      lowAlertOn: cfg.lowAlertOn !== false,
      lowAlertAmount: cfg.lowAlertAmount,
      budgetOn: cfg.budgetOn === true,
      budgetAmount: cfg.budgetAmount,
      dropAlertOn: cfg.dropAlertOn === true,
      dropAlertAmount: cfg.dropAlertAmount,
      // 全局默认气泡停留时长（秒，3–60 整数；=5 出厂默认则摘键，保持存储干净）
      ...(typeof cfg.bubbleDwell === 'number' && isFinite(cfg.bubbleDwell) && cfg.bubbleDwell >= 3 && cfg.bubbleDwell <= 60
        ? { bubbleDwell: Math.round(cfg.bubbleDwell) } : {}),
      // 独立拖拽台词：与 quotes 同款清洗（空回内置默认），单列一个键
      dragLines: normLineList(cfg.dragLines, DRAG_LINES_DEFAULT, DRAG_LINES_MAX),
      tapAdvance: cfg.tapAdvance === true,
      remindSec: cfg.remindSec === 0 || cfg.remindSec === 5 || cfg.remindSec === 8 || cfg.remindSec === 15 ? cfg.remindSec : 8,
      quietOn: cfg.quietOn === true,
      quietFrom: normHm(cfg.quietFrom, '23:00'),
      quietTo: normHm(cfg.quietTo, '07:00'), timeBubbleOn: cfg.timeBubbleOn !== false,
      updateCheckOn: cfg.updateCheckOn === true, dragLock: cfg.dragLock === true,
      enterMode: cfg.enterMode === 'widget' || cfg.enterMode === 'settings' ? cfg.enterMode : 'both',
      timerNotifyOn: cfg.timerNotifyOn !== false, timerMailOn: cfg.timerMailOn !== false,
      timerPersistOn: cfg.timerPersistOn !== false,
      timerMode: cfg.timerMode === 'up' || cfg.timerMode === 'down' || cfg.timerMode === 'at' ? cfg.timerMode : 'off',
      timerSec: Math.round(clampNum(cfg.timerSec, 1, 86399, 1500)),
      timerAt: normHm(cfg.timerAt, '07:30'),
      timerNote: normTimerNote(cfg.timerNote),
      timerBreakMin: Math.round(clampNum(cfg.timerBreakMin, 0, 120, 5)),
      timerRemindSec: cfg.timerRemindSec === 0 || cfg.timerRemindSec === 5 || cfg.timerRemindSec === 8 || cfg.timerRemindSec === 15 ? cfg.timerRemindSec : 8,
      timerBubblePin: cfg.timerBubblePin !== false, timerBubbleOnly: cfg.timerBubbleOnly !== false,
      timerPomoOn: cfg.timerPomoOn === true,
      timerLongBreakMin: Math.round(clampNum(cfg.timerLongBreakMin, 1, 60, TIMER_LONG_BREAK_DEFAULT)),
      timerLongEvery: Math.round(clampNum(cfg.timerLongEvery, 2, 12, TIMER_LONG_EVERY_DEFAULT)),
      todoAutoNext: cfg.todoAutoNext === true, tabScrollKeep: cfg.tabScrollKeep === true, timerPresets: normTimerPresets(cfg.timerPresets),
      // 读盘同样吃旧键：老用户只有 focusOn=true 时也不能被当成「没开」
      todoOn: cfg.todoOn === true || cfg.focusOn === true,
      focusGoal: Math.round(clampNum(cfg.focusGoal, 0, FOCUS_GOAL_MAX, 0)),
      offworkOn: cfg.offworkOn === true,
      offworkStart: offwork.normHm(cfg.offworkStart, offwork.DEFAULTS.start),
      offworkEnd: offwork.normHm(cfg.offworkEnd, offwork.DEFAULTS.end),
      offworkDays: offwork.normDays(cfg.offworkDays),
      offworkShowSec: cfg.offworkShowSec !== false, offworkRing: cfg.offworkRing !== false, offworkBeforeRing: cfg.offworkBeforeRing === true, offworkClock12: cfg.offworkClock12 === true,
      ringWidth: normRingWidth(cfg.ringWidth), ringFollowTheme: cfg.ringFollowTheme !== false,
      offworkWeekendOn: cfg.offworkWeekendOn === true, offworkPaydayOn: cfg.offworkPaydayOn === true,
      offworkPaydayDay: offwork.normPayday(cfg.offworkPaydayDay), offworkHourlyWage: readWage(cfg.offworkHourlyWage),
      guideDone: cfg.guideDone === true,
      dshNodeDir: typeof cfg.dshNodeDir === 'string' ? cfg.dshNodeDir.slice(0, 260) : '',
      dshKeepAlive: cfg.dshKeepAlive === true,
      dshElevated: cfg.dshElevated === true,
      dshPort: normDshPort(cfg.dshPort),
      dshRegistry: normRegistry(cfg.dshRegistry),
      dshVersion: normVersion(cfg.dshVersion),
      dshReinstall: cfg.dshReinstall === true,
      dshNoOpen: cfg.dshNoOpen !== false,
      dshOpenIn: cfg.dshOpenIn === 'builtin' ? 'builtin' : 'external',
      dshMarketUrl: normMarketUrl(cfg.dshMarketUrl),
      dshMarketMirror: cfg.dshMarketMirror !== false,
      dshMarketRegistry: normRegistry(cfg.dshMarketRegistry),
      dshMarketOfficial: cfg.dshMarketOfficial === true,
      dshExportCred: cfg.dshExportCred === true,
      dshExportNoMod: cfg.dshExportNoMod !== false,
      avoidTaskbar: cfg.avoidTaskbar !== false,
      edgeTop: Math.round(clampNum(cfg.edgeTop, 0, 400, 0)),
      edgeRight: Math.round(clampNum(cfg.edgeRight, 0, 400, 0)),
      edgeBottom: Math.round(clampNum(cfg.edgeBottom, 0, 400, 0)),
      edgeLeft: Math.round(clampNum(cfg.edgeLeft, 0, 400, 0)),
      scrollGapOn: cfg.scrollGapOn === true,
      scrollGapPx: Math.round(clampNum(cfg.scrollGapPx, 0, 100, SCROLL_GAP_DEFAULT)),
      snapMode: SNAP_MODES.indexOf(cfg.snapMode) >= 0 ? cfg.snapMode : 'ratio',
      snapRatio: Math.round(clampNum(cfg.snapRatio, SNAP_RATIO_MIN, SNAP_RATIO_MAX, SNAP_RATIO_DEFAULT)),
      opacity: Math.round(clampNum(cfg.opacity, 20, 100, 100)),
      passThrough: cfg.passThrough === true,
      skin: normSkin(cfg.skin),
      theme: normTheme(cfg.theme),
      uiMode: normUiMode(cfg.uiMode),
      bgMode: normBgMode(cfg.bgMode),
      bootIntroOn: cfg.bootIntroOn === true,
      bootIntroClean: cfg.bootIntroClean === true,
      bgMediaId: normMediaId(cfg.bgMediaId),
      bgScrim: Math.round(clampNum(cfg.bgScrim, 0, 80, 45)),
      bgBlur: Math.round(clampNum(cfg.bgBlur, 0, 20, 0)),
      bgBrightness: Math.round(clampNum(cfg.bgBrightness, 50, 120, 100)),
      bgVignette: Math.round(clampNum(cfg.bgVignette, 0, 100, 100)),
      bgFit: normBgFit(cfg.bgFit),
      bgFocusX: Math.round(clampNum(cfg.bgFocusX, 0, 100, 50)),
      bgFocusY: Math.round(clampNum(cfg.bgFocusY, 0, 100, 50)),
      bgZoom: Math.round(clampNum(cfg.bgZoom, 100, 130, 100)),
      bootIntroSource: normBootIntroSource(cfg.bootIntroSource),
      bootIntroMediaId: normMediaId(cfg.bootIntroMediaId),
      bubble: normBubble(cfg.bubble),
      alerts: normAlerts(cfg.alerts),
      quotaTotal: clampNum(cfg.quotaTotal, 0, 1e9, 0),
      quotaReset: normQuotaReset(cfg.quotaReset),
      tokenPrice: normTokenPrice(cfg.tokenPrice),
      historyKeepDays: Math.round(clampNum(cfg.historyKeepDays, HISTORY_KEEP_MIN, HISTORY_KEEP_MAX, HISTORY_KEEP_DEFAULT)),
      dshBackupKeep: Math.round(clampNum(cfg.dshBackupKeep, DSB_KEEP_MIN, DSB_KEEP_MAX, DSB_KEEP_DEFAULT)),
      models: models,
      mainModelId: normMainModelId(cfg.mainModelId, models),
      ghAccelOn: cfg.ghAccelOn === true,
      ghAccelIps: normIps(cfg.ghAccelIps),
      ghAccelRefreshedAt: normGhAccelRefreshedAt(cfg.ghAccelRefreshedAt),
      ghAccelSrc: normGhAccelSrc(cfg.ghAccelSrc),
      skinPackSrc: normSkinPackPrefix(cfg.skinPackSrc),
      randomIncludeBuiltin: cfg.randomIncludeBuiltin !== false,
      notifySystemOn: cfg.notifySystemOn !== false,
      notifyMailOn: cfg.notifyMailOn === true,
      debugTools: cfg.debugTools === true,
      mailFrom: String(cfg.mailFrom || '').trim().slice(0, 200),
      mailTo: String(cfg.mailTo || '').trim().slice(0, 200),
      mailFromName: String(cfg.mailFromName || '').trim().slice(0, 60),
      mailSubjectPrefix: String(cfg.mailSubjectPrefix || '').trim().slice(0, 60),
      // 自定义显示：隐藏的 Tab 和卡片列表 + Tab 顺序
      hiddenTabs: Array.isArray(cfg.hiddenTabs) ? cfg.hiddenTabs.filter(k => typeof k === 'string') : [],
      hiddenCards: Array.isArray(cfg.hiddenCards) ? cfg.hiddenCards.filter(k => typeof k === 'string') : [],
      tabOrder: normTabOrder(cfg.tabOrder),
      pinnedCards: normPinnedCards(cfg.pinnedCards),
      cardOrder: normCardOrder(cfg.cardOrder),
      foldDefaults: normFoldDefaults(cfg.foldDefaults),
      foldRemember: cfg.foldRemember !== false,
      // 配置 schema 版本：与配置同一次落盘，缺了下次读又会被当成老数据重迁（见 CFG_VERSION 注释）
      cfgVersion: CFG_VERSION,
      updatedAt: new Date().toISOString(),
      })
  } catch (err) {
    // 保存失败必须留痕：dbStorage 写满/配额超限时 setItem 会抛，若让它裸抛到 IPC 层，
    // 设置页只会看到「保存中」不动，用户以为改了其实没落盘（旧配置继续生效）。
    logErr('[whale][config] 写配置失败', err && err.message)
    return false
  }
  return true
}
function patchConfig(patch) {
  const cfg = readConfig()
  const p = patch && typeof patch === 'object' ? patch : {}
  if (p.scale !== undefined) cfg.scale = normScale(p.scale, cfg.scale)
  if (p.vol !== undefined) cfg.vol = clampNum(p.vol, 0, 1, cfg.vol)
  if (p.alertVols !== undefined) cfg.alertVols = normAlertVols(p.alertVols, cfg.alertVols)
  if (p.soundOn !== undefined) cfg.soundOn = !!p.soundOn
  if (p.soundSet !== undefined) cfg.soundSet = (p.soundSet === 'fx1' || p.soundSet === 'custom') ? p.soundSet : 'duck'
  if (p.usageMode !== undefined) cfg.usageMode = p.usageMode === 'token' ? 'token' : 'ledger'
  if (p.peakMode !== undefined) cfg.peakMode = (p.peakMode === 'liangwen' || p.peakMode === 'qiangqiang') ? p.peakMode : 'default'
  if (p.peakRemindOn !== undefined) cfg.peakRemindOn = !!p.peakRemindOn
  if (p.bubbleOn !== undefined) cfg.bubbleOn = !!p.bubbleOn
  if (p.menuBtn !== undefined) cfg.menuBtn = !!p.menuBtn; if (p.liteMode !== undefined) cfg.liteMode = p.liteMode === true
  if (p.onTop !== undefined) cfg.onTop = !!p.onTop
  if (p.hideAmounts !== undefined) cfg.hideAmounts = !!p.hideAmounts
  if (p.lowAlertOn !== undefined) cfg.lowAlertOn = !!p.lowAlertOn
  // 低余额阈值：清空输入框会送来 0，此时保留原值（与 readConfig 的「0 回落默认」同口径），
  // 免得用户清一下数字，提醒就静默失效了
  if (p.lowAlertAmount !== undefined) cfg.lowAlertAmount = clampNum(p.lowAlertAmount, 0, 1e9, cfg.lowAlertAmount) || cfg.lowAlertAmount
  // 今日预算（0 = 未设置，不提醒）与「点按依次播放」台词
  if (p.budgetOn !== undefined) cfg.budgetOn = !!p.budgetOn
  if (p.budgetAmount !== undefined) cfg.budgetAmount = clampNum(p.budgetAmount, 0, 1e9, cfg.budgetAmount)
  // 余额大幅波动通知（单次下降 ≥ 阈值即通知；0 = 未设置，不通知）
  if (p.dropAlertOn !== undefined) cfg.dropAlertOn = !!p.dropAlertOn
  if (p.dropAlertAmount !== undefined) cfg.dropAlertAmount = clampNum(p.dropAlertAmount, 0, 1e9, cfg.dropAlertAmount)
  // 全局默认气泡停留时长（秒，3–60 整数）：非法值忽略（保留原值），不落脏数据
  if (p.bubbleDwell !== undefined) {
    const n = Number(p.bubbleDwell)
    if (isFinite(n) && n >= 3 && n <= 60) cfg.bubbleDwell = Math.round(n)
  }
  // 独立拖拽台词：走 normLineList 清洗（空数组按恢复默认处理）
  if (p.dragLines !== undefined) cfg.dragLines = normLineList(p.dragLines, DRAG_LINES_DEFAULT, DRAG_LINES_MAX)
  if (p.tapAdvance !== undefined) cfg.tapAdvance = !!p.tapAdvance
  // 提醒气泡停留秒数（0 = 常驻，手动点掉）与免打扰时段（时段内静默系统通知，气泡照常）
  if (p.remindSec !== undefined) {
    const n = Number(p.remindSec)
    if (n === 0 || n === 5 || n === 8 || n === 15) cfg.remindSec = n
  }
  if (p.quietOn !== undefined) cfg.quietOn = !!p.quietOn
  if (p.quietFrom !== undefined) cfg.quietFrom = normHm(p.quietFrom, cfg.quietFrom)
  if (p.quietTo !== undefined) cfg.quietTo = normHm(p.quietTo, cfg.quietTo)
  if (p.timeBubbleOn !== undefined) cfg.timeBubbleOn = !!p.timeBubbleOn
  if (p.updateCheckOn !== undefined) cfg.updateCheckOn = !!p.updateCheckOn
  if (p.dragLock !== undefined) cfg.dragLock = !!p.dragLock
  if (p.enterMode !== undefined) cfg.enterMode = p.enterMode === 'widget' || p.enterMode === 'settings' ? p.enterMode : 'both'
  if (p.timerNotifyOn !== undefined) cfg.timerNotifyOn = !!p.timerNotifyOn
  if (p.timerMailOn !== undefined) cfg.timerMailOn = !!p.timerMailOn
  if (p.timerPersistOn !== undefined) cfg.timerPersistOn = !!p.timerPersistOn
  if (p.timerMode !== undefined) cfg.timerMode = p.timerMode === 'up' || p.timerMode === 'down' || p.timerMode === 'at' ? p.timerMode : 'off'
  if (p.timerSec !== undefined) cfg.timerSec = Math.round(clampNum(p.timerSec, 1, 86399, cfg.timerSec))
  if (p.timerNote !== undefined) cfg.timerNote = normTimerNote(p.timerNote)
  if (p.timerBreakMin !== undefined) cfg.timerBreakMin = Math.round(clampNum(p.timerBreakMin, 0, 120, cfg.timerBreakMin))
  if (p.timerAt !== undefined) cfg.timerAt = normHm(p.timerAt, cfg.timerAt)
  if (p.timerRemindSec !== undefined) {
    const n = Number(p.timerRemindSec)
    if (n === 0 || n === 5 || n === 8 || n === 15) cfg.timerRemindSec = n
  }
  if (p.timerBubblePin !== undefined) cfg.timerBubblePin = !!p.timerBubblePin
  if (p.timerBubbleOnly !== undefined) cfg.timerBubbleOnly = !!p.timerBubbleOnly
  // 番茄循环：三个键，默认值方向与 defaultConfig 一致（自动衔接下一轮 v1.15 移除）
  if (p.timerPomoOn !== undefined) cfg.timerPomoOn = p.timerPomoOn === true
  if (p.timerLongBreakMin !== undefined) cfg.timerLongBreakMin = Math.round(clampNum(p.timerLongBreakMin, 1, 60, cfg.timerLongBreakMin))
  if (p.timerLongEvery !== undefined) cfg.timerLongEvery = Math.round(clampNum(p.timerLongEvery, 2, 12, cfg.timerLongEvery))
  // 待办到点自动接下一条（须显式 true；与番茄循环的自动衔接不是一回事）；tabScrollKeep 同理（默认关）
  if (p.todoAutoNext !== undefined) cfg.todoAutoNext = p.todoAutoNext === true; if (p.tabScrollKeep !== undefined) cfg.tabScrollKeep = p.tabScrollKeep === true
  // 非数组视为「没传」保持现值（与 tabOrder / pinnedCards 同一条坑：传字符串曾被当成空数组清掉）
  if (p.timerPresets !== undefined && Array.isArray(p.timerPresets)) cfg.timerPresets = normTimerPresets(p.timerPresets)
  // 专注与待办：唯一开关。旧键 focusOn 一并接受（老设置页 / 老脚本仍会发它），
  // 落盘只写 todoOn —— 下一次保存后配置里就不会再出现 focusOn
  if (p.todoOn !== undefined || p.focusOn !== undefined) {
    cfg.todoOn = (p.todoOn !== undefined ? p.todoOn : p.focusOn) === true
  }
  // 每日专注目标（轮数，0 = 关闭）
  if (p.focusGoal !== undefined) cfg.focusGoal = Math.round(clampNum(p.focusGoal, 0, FOCUS_GOAL_MAX, cfg.focusGoal))
  // 下班倒计时：时间非法回现值（不静默改用户已存的值），工作日至少保留一天
  if (p.offworkOn !== undefined) cfg.offworkOn = p.offworkOn === true
  if (p.offworkStart !== undefined) cfg.offworkStart = offwork.normHm(p.offworkStart, cfg.offworkStart)
  if (p.offworkEnd !== undefined) cfg.offworkEnd = offwork.normHm(p.offworkEnd, cfg.offworkEnd)
  if (p.offworkDays !== undefined) cfg.offworkDays = offwork.normDays(p.offworkDays, cfg.offworkDays)
  if (p.offworkShowSec !== undefined) cfg.offworkShowSec = p.offworkShowSec !== false
  if (p.offworkRing !== undefined) cfg.offworkRing = p.offworkRing !== false
  if (p.offworkBeforeRing !== undefined) cfg.offworkBeforeRing = p.offworkBeforeRing === true; if (p.offworkClock12 !== undefined) cfg.offworkClock12 = p.offworkClock12 === true
  if (p.ringWidth !== undefined) cfg.ringWidth = normRingWidth(p.ringWidth)
  if (p.ringFollowTheme !== undefined) cfg.ringFollowTheme = p.ringFollowTheme !== false
  if (p.offworkWeekendOn !== undefined) cfg.offworkWeekendOn = p.offworkWeekendOn === true
  if (p.offworkPaydayOn !== undefined) cfg.offworkPaydayOn = p.offworkPaydayOn === true
  if (p.offworkPaydayDay !== undefined) cfg.offworkPaydayDay = offwork.normPayday(p.offworkPaydayDay)
  // 时薪：非法值**保持现值**（不清空），只有明确的空 / 0 才表示「取消配置」。
  // 与 readWage 的差异是刻意的：读盘时脏值按未配置处理，写入时用户误填不能悄悄抹掉已配好的值
  if (p.offworkHourlyWage !== undefined) {
    const w = offwork.normWage(p.offworkHourlyWage)
    if (w !== null) cfg.offworkHourlyWage = w
  }
  // 首次运行引导只允许单向置为「已完成」：写回 undefined 之外的任何值都按 bool 处理，
  // 但不提供「重新弹出引导」的入口，免得误触让老用户再走一遍
  if (p.guideDone !== undefined) cfg.guideDone = p.guideDone === true
  if (p.dshNodeDir !== undefined) cfg.dshNodeDir = String(p.dshNodeDir || '').trim().slice(0, 260)
  if (p.dshKeepAlive !== undefined) cfg.dshKeepAlive = !!p.dshKeepAlive
  if (p.dshElevated !== undefined) cfg.dshElevated = !!p.dshElevated
  if (p.dshPort !== undefined) cfg.dshPort = normDshPort(p.dshPort)
  if (p.dshRegistry !== undefined) cfg.dshRegistry = normRegistry(p.dshRegistry)
  if (p.dshVersion !== undefined) cfg.dshVersion = normVersion(p.dshVersion)
  if (p.dshReinstall !== undefined) cfg.dshReinstall = !!p.dshReinstall
  if (p.dshNoOpen !== undefined) cfg.dshNoOpen = p.dshNoOpen !== false
    if (p.dshOpenIn !== undefined) cfg.dshOpenIn = p.dshOpenIn === 'builtin' ? 'builtin' : 'external'
  // 插件市场目录源（并发竞速，见 dsh-market.js 的 loadCatalog）：
  //   · dshMarketMirror   —— 是否让镜像源参赛（默认开）
  //   · dshMarketRegistry —— 参赛的 registry（空 = 用内置默认，即延迟最低的 npmmirror）
  //   · dshMarketOfficial —— 是否让官方源参赛。**默认关**：实测它 4.37MB 要 52–99s、
  //                          还常连不上，开着只会白占一个卡住的连接。要「官方最权威」可自行打开
  if (p.dshMarketUrl !== undefined) cfg.dshMarketUrl = normMarketUrl(p.dshMarketUrl)
  if (p.dshMarketMirror !== undefined) cfg.dshMarketMirror = p.dshMarketMirror !== false
  if (p.dshMarketRegistry !== undefined) cfg.dshMarketRegistry = normRegistry(p.dshMarketRegistry)
  if (p.dshMarketOfficial !== undefined) cfg.dshMarketOfficial = p.dshMarketOfficial === true
  // dsh 全量导出的两个勾选（默认值方向见 readConfig 里的说明）
  if (p.dshExportCred !== undefined) cfg.dshExportCred = p.dshExportCred === true
  if (p.dshExportNoMod !== undefined) cfg.dshExportNoMod = p.dshExportNoMod !== false
  if (p.avoidTaskbar !== undefined) cfg.avoidTaskbar = !!p.avoidTaskbar
  // 贴边间距（上/右/下/左，px）：0 = 紧贴该边（以系统当前可用区为准）
  if (p.edgeTop !== undefined) cfg.edgeTop = Math.round(clampNum(p.edgeTop, 0, 400, cfg.edgeTop))
  if (p.edgeRight !== undefined) cfg.edgeRight = Math.round(clampNum(p.edgeRight, 0, 400, cfg.edgeRight))
  if (p.edgeBottom !== undefined) cfg.edgeBottom = Math.round(clampNum(p.edgeBottom, 0, 400, cfg.edgeBottom))
  if (p.edgeLeft !== undefined) cfg.edgeLeft = Math.round(clampNum(p.edgeLeft, 0, 400, cfg.edgeLeft))
  // 避让滚动条：挂件贴右边缘时留出像素（默认 17px = Windows 滚动条宽度），避免盖住最大化窗口的纵向滚动条
  if (p.scrollGapOn !== undefined) cfg.scrollGapOn = !!p.scrollGapOn
  if (p.scrollGapPx !== undefined) cfg.scrollGapPx = Math.round(clampNum(p.scrollGapPx, 0, 100, cfg.scrollGapPx))
  // 吸附与翻转：mode = ratio 按比例吸附 / off 关闭吸附（关闭后不贴边，但仍按最近边记锚点）
  if (p.snapMode !== undefined) cfg.snapMode = SNAP_MODES.indexOf(p.snapMode) >= 0 ? p.snapMode : cfg.snapMode
  if (p.snapRatio !== undefined) cfg.snapRatio = Math.round(clampNum(p.snapRatio, SNAP_RATIO_MIN, SNAP_RATIO_MAX, cfg.snapRatio))
  // 窗口透明度（20–100%）与鼠标穿透总开关
  if (p.opacity !== undefined) cfg.opacity = Math.round(clampNum(p.opacity, 20, 100, cfg.opacity))
  if (p.passThrough !== undefined) cfg.passThrough = !!p.passThrough
  if (p.skin !== undefined) cfg.skin = normSkin(p.skin)
  if (p.theme !== undefined) cfg.theme = normTheme(p.theme)
  // 界面深浅色：auto 跟 uTools / light / dark（设置页与挂件面板共用这一个字段）
  if (p.uiMode !== undefined) cfg.uiMode = normUiMode(p.uiMode)
  // 背景氛围：off / deep / aurora / video（仅「未至之境」生效）
  if (p.bgMode !== undefined) cfg.bgMode = normBgMode(p.bgMode)
  // 设置页启动片头 + 背景/片头媒体：只影响设置页，默认关闭/未选；挂件不参与
  if (p.bootIntroOn !== undefined) cfg.bootIntroOn = p.bootIntroOn === true
  if (p.bootIntroClean !== undefined) cfg.bootIntroClean = p.bootIntroClean === true
  if (p.bgMediaId !== undefined) cfg.bgMediaId = normMediaId(p.bgMediaId)
  if (p.bgScrim !== undefined) cfg.bgScrim = Math.round(clampNum(p.bgScrim, 0, 80, cfg.bgScrim))
  if (p.bgBlur !== undefined) cfg.bgBlur = Math.round(clampNum(p.bgBlur, 0, 20, cfg.bgBlur))
  if (p.bgBrightness !== undefined) cfg.bgBrightness = Math.round(clampNum(p.bgBrightness, 50, 120, cfg.bgBrightness))
  if (p.bgVignette !== undefined) cfg.bgVignette = Math.round(clampNum(p.bgVignette, 0, 100, cfg.bgVignette))
  if (p.bgFit !== undefined) cfg.bgFit = normBgFit(p.bgFit)
  if (p.bgFocusX !== undefined) cfg.bgFocusX = Math.round(clampNum(p.bgFocusX, 0, 100, cfg.bgFocusX))
  if (p.bgFocusY !== undefined) cfg.bgFocusY = Math.round(clampNum(p.bgFocusY, 0, 100, cfg.bgFocusY))
  if (p.bgZoom !== undefined) cfg.bgZoom = Math.round(clampNum(p.bgZoom, 100, 130, cfg.bgZoom))
  if (p.bootIntroSource !== undefined) cfg.bootIntroSource = normBootIntroSource(p.bootIntroSource)
  if (p.bootIntroMediaId !== undefined) cfg.bootIntroMediaId = normMediaId(p.bootIntroMediaId)
  // 按压气泡（独立模型）：传对象 = 只改它带的键，其余沿用现值；传 null = 整份回内置默认。
  // 固定文案池（报时/降级）走它的 system 键；老配置若还有 quotes 老键，这里也当迁移源
  if (p.bubble !== undefined) cfg.bubble = normBubble(p.bubble, cfg.bubble, p.quotes)
  // 提醒文案模板：口径同固定文案池（传 null = 全部回内置默认）
  if (p.alerts !== undefined) cfg.alerts = normAlerts(p.alerts, cfg.alerts)
  // 额度（资源包 / 订阅）：总量 0 = 未设置（设置页不显示进度条）
  if (p.quotaTotal !== undefined) cfg.quotaTotal = clampNum(p.quotaTotal, 0, 1e9, cfg.quotaTotal)
  if (p.quotaReset !== undefined) cfg.quotaReset = normQuotaReset(p.quotaReset)
  // 自定义单价：整份替换（设置页每次提交完整对象，字段缺省时回内置默认值）
  if (p.tokenPrice !== undefined) cfg.tokenPrice = normTokenPrice(p.tokenPrice)
  // 账本历史保留天数（35–730）：调小不会立刻删历史，下一次记账/导入时才按新窗口裁剪
  if (p.historyKeepDays !== undefined) {
    cfg.historyKeepDays = Math.round(clampNum(p.historyKeepDays, HISTORY_KEEP_MIN, HISTORY_KEEP_MAX, cfg.historyKeepDays))
  }
  // dsh 快照保留份数（1–200）：调小不会立刻删，下一次建快照时才按新上限轮转
  if (p.dshBackupKeep !== undefined) {
    cfg.dshBackupKeep = Math.round(clampNum(p.dshBackupKeep, DSB_KEEP_MIN, DSB_KEEP_MAX, cfg.dshBackupKeep))
  }
  // 多厂商模型：models 先于 mainModelId 处理，否则「同时传两者」时新加的 id 还没进列表，主显示会被判为失效
  if (p.models !== undefined) cfg.models = normModels(p.models)
  if (p.mainModelId !== undefined) cfg.mainModelId = normMainModelId(p.mainModelId, cfg.models)
  // GitHub 加速：开关意图（hosts 实际状态由 hosts.js 读文件现算）与可编辑 IP 表
  if (p.ghAccelOn !== undefined) cfg.ghAccelOn = !!p.ghAccelOn
  if (p.ghAccelIps !== undefined) cfg.ghAccelIps = normIps(p.ghAccelIps)
  if (p.ghAccelRefreshedAt !== undefined) cfg.ghAccelRefreshedAt = normGhAccelRefreshedAt(p.ghAccelRefreshedAt)
  // 来源开关与顺序：只覆盖显式传入的键，未传入的保持原值（前端可能只改其中一项）
  if (p.ghAccelSrc !== undefined) {
    const s = p.ghAccelSrc && typeof p.ghAccelSrc === 'object' ? p.ghAccelSrc : {}
    cfg.ghAccelSrc = normGhAccelSrc({
      doh: s.doh === undefined ? cfg.ghAccelSrc.doh : s.doh,
      community: s.community === undefined ? cfg.ghAccelSrc.community : s.community,
      manual: s.manual === undefined ? cfg.ghAccelSrc.manual : s.manual,
      sources: s.sources === undefined ? cfg.ghAccelSrc.sources : s.sources,
      order: s.order === undefined ? cfg.ghAccelSrc.order : s.order,
      customSources: s.customSources === undefined ? cfg.ghAccelSrc.customSources : s.customSources,
    })
  }
  // 形象素材包自填加速前缀：空串是合法值（= 回落到内置默认），故不能用 `!== undefined` 之外的真值判断，
  // 这里显式接受字符串（含空串）
  if (p.skinPackSrc !== undefined) cfg.skinPackSrc = normSkinPackPrefix(p.skinPackSrc)
  if (p.randomIncludeBuiltin !== undefined) cfg.randomIncludeBuiltin = p.randomIncludeBuiltin !== false
  // 通知渠道开关 + 邮件的非敏感字段（SMTP 服务器/授权码走 saveMailSecrets，不经这里）
  if (p.notifySystemOn !== undefined) cfg.notifySystemOn = !!p.notifySystemOn
  if (p.notifyMailOn !== undefined) cfg.notifyMailOn = !!p.notifyMailOn
  if (p.debugTools !== undefined) cfg.debugTools = p.debugTools === true
  if (p.mailFrom !== undefined) cfg.mailFrom = String(p.mailFrom || '').trim().slice(0, 200)
  if (p.mailTo !== undefined) cfg.mailTo = String(p.mailTo || '').trim().slice(0, 200)
  if (p.mailFromName !== undefined) cfg.mailFromName = String(p.mailFromName || '').trim().slice(0, 60)
  if (p.mailSubjectPrefix !== undefined) cfg.mailSubjectPrefix = String(p.mailSubjectPrefix || '').trim().slice(0, 60)
  // 自定义显示：隐藏的 Tab 和卡片列表（数组，非法值忽略保留原值）
  if (p.hiddenTabs !== undefined) cfg.hiddenTabs = Array.isArray(p.hiddenTabs) ? p.hiddenTabs.filter(k => typeof k === 'string') : cfg.hiddenTabs
  if (p.hiddenCards !== undefined) cfg.hiddenCards = Array.isArray(p.hiddenCards) ? p.hiddenCards.filter(k => typeof k === 'string') : cfg.hiddenCards
  // 非数组视作「没给」保留原值 —— 与上面 hiddenTabs / hiddenCards 同一口径
  if (p.tabOrder !== undefined && Array.isArray(p.tabOrder)) cfg.tabOrder = normTabOrder(p.tabOrder)
  if (p.pinnedCards !== undefined && Array.isArray(p.pinnedCards)) cfg.pinnedCards = normPinnedCards(p.pinnedCards)
  // 卡片顺序 / 折叠默认值：非对象（含数组）视作「没给」保留原值；「清空」请显式传 {}。
  // 折叠记忆开关只认布尔 —— 传 'false' 这类字符串不算关（否则手改配置的半个真值会静默生效）
  if (p.cardOrder !== undefined && p.cardOrder && typeof p.cardOrder === 'object' && !Array.isArray(p.cardOrder)) cfg.cardOrder = normCardOrder(p.cardOrder)
  if (p.foldDefaults !== undefined && p.foldDefaults && typeof p.foldDefaults === 'object' && !Array.isArray(p.foldDefaults)) cfg.foldDefaults = normFoldDefaults(p.foldDefaults)
  if (typeof p.foldRemember === 'boolean') cfg.foldRemember = p.foldRemember
  // 写失败必须让调用方知道：writeConfig 是**返回 false 而不抛错**（见上面的注释），
  // 早先这里直接忽略返回值，于是全项目 13 个 patchConfig 调用点（设置页保存、hosts 表龄、
  // 保留份数…）都拿不到「没落盘」这件事 —— writeConfig 里辛苦加的 logErr 只落到了日志里，
  // 用户侧依然看到「保存成功」、重启后又变回去。这里抛出去，交给各调用点的 try/catch 统一处理。
  if (!writeConfig(cfg)) throw new Error('写配置失败（存储可能已满或被拒绝）')
  return cfg
}

// ──────────────────────────────────────────────
// 账本
// ──────────────────────────────────────────────
function todayKey() {
  const d = new Date()
  const p2 = (n) => String(n).padStart(2, '0')
  return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate())
}
// 记账防误判阈值（判据在桌面端被真实事故验证过：赠送额度 271 元整块到期曾被误记为用量）
const USAGE_JUMP_LIMIT = 20 // 元：间隔再短，一次下降超过 20 元即判为非消费
const USAGE_JUMP_RATE = 5   // 元/小时：距上次采样越久，容忍上限越宽
// 异常变动 / 校准明细的保留上限（条数）。两条日志都跨天保留（设置页要按日展开明细），
// 按保留天数裁剪之外再加一层条数兜底，避免某天频繁触发时无限膨胀。
const DETAIL_LOG_KEEP = 100
// 历史用量保留天数（设置页可调，默认 365）。下限 35 是因为「本月汇总」在 31 号那天要回溯到 1 号，
// 窗口再小就会缺月初的数据；上限 730 是为了兜住「一天一条」的量级，不至于让账本无限长下去。
const HISTORY_KEEP_DEFAULT = 365
const HISTORY_KEEP_MIN = 35
const HISTORY_KEEP_MAX = 730
// dsh 快照保留份数（设置页可调，默认 20）。上限 200 是「不至于让快照目录无限长」的兜底；
// 下限 1 是因为 0 等于「每次写入前建的快照立刻被自己删掉」，回滚就没了。known-good
// 与手动命名的快照不计入轮转，所以实际留在盘上的可能多于这个数（见 dsh-backup.js#isPinned）。
const DSB_KEEP_DEFAULT = 20
const DSB_KEEP_MIN = 1
const DSB_KEEP_MAX = 200
// 直接读原始配置而不走 readConfig()：readLedger() 每次刷新都会调 pruneDetailLog()，
// 而 readConfig() 要把 models / quotes / alerts 全套归一化一遍，这里只需要一个数字。
function historyKeepDays() {
  let p = null
  try { p = utools.dbStorage.getItem(K.config) } catch (err) {}
  const n = p && typeof p === 'object' ? Number(p.historyKeepDays) : NaN
  if (!isFinite(n)) return HISTORY_KEEP_DEFAULT
  return Math.round(Math.min(HISTORY_KEEP_MAX, Math.max(HISTORY_KEEP_MIN, n)))
}

// 明细日志裁剪：只留最近 historyKeepDays() 天内、最多 DETAIL_LOG_KEEP 条。
// 读账本时统一走一遍，老账本里超期的记录也会被自然清掉。
function pruneDetailLog(list) {
  const cutoff = Date.now() - historyKeepDays() * 86400000
  const arr = (Array.isArray(list) ? list : []).filter((e) => {
    const t = Date.parse(e && e.at)
    return isFinite(t) ? t >= cutoff : true
  })
  return arr.length > DETAIL_LOG_KEEP ? arr.slice(-DETAIL_LOG_KEEP) : arr
}

function round4(n) {
  return Math.round((Number(n) || 0) * 10000) / 10000
}
// API Key 指纹：只留 sha1 前 8 位用于判断「是不是同一本账」，不落任何可还原密钥的信息
function keyFingerprint(key) {
  const s = String(key || '')
  if (!s) return ''
  try {
    return require('crypto').createHash('sha1').update(s, 'utf8').digest('hex').slice(0, 8)
  } catch (err) { return '' }
}
function freshLedger() {
  return {
    date: todayKey(), lastBalance: null, lastCurrency: '', todayUsage: 0, history: {},
    // 赠送/充值分项余额与上次采样时间：识别赠送额度整块到期用
    lastGranted: null, lastToppedUp: null, lastSampleAt: '',
    // 当前账本绑定的 Key 指纹：换 Key 只重置基准，不把两边差额记成用量
    lastKeyId: '',
    // 判定为「非消费」的余额变动：今日合计 + 明细（at/amount/why）；calibrateLog = 手动校准记录
    todayAdjust: 0, adjustLog: [], lastAdjustWhy: '', lastAdjustAt: '', calibrateLog: [],
    // 今日预算 / 低余额 / 专注目标达成三类提醒各自「已发过通知的日期」（YYYY-MM-DD；空 = 今天还没提醒）
    budgetNotifiedOn: '', lowNotifiedOn: '', focusGoalNotifiedOn: '',
    // 额度「不重置」口径的累计已用：跨天归档时把当天用量并入，账本滚动删除历史也不影响它
    quotaUsed: 0,
  }
}
function readLedger() {
  let raw = null
  try {
    const led = utools.dbStorage.getItem(K.ledger)
    if (led && typeof led === 'object' && typeof led.date === 'string') raw = led
  } catch (err) {
    // 读失败回落空账本本身是预期分支，但**必须留痕**：账本读不出来会让今日用量 / 历史
    // 看起来「凭空清零」，用户只会当成数据丢了。日志能区分「真没数据」与「读炸了」
    logErr('[whale][ledger] 读账本失败，按空账本处理', err && err.message)
  }
  if (!raw) return freshLedger()
  const numOr = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d)
  return {
    date: String(raw.date),
    lastBalance: typeof raw.lastBalance === 'number' ? raw.lastBalance : null,
    lastCurrency: typeof raw.lastCurrency === 'string' ? raw.lastCurrency : '',
    todayUsage: numOr(raw.todayUsage, 0),
    history: raw.history && typeof raw.history === 'object' ? raw.history : {},
    lastGranted: typeof raw.lastGranted === 'number' ? raw.lastGranted : null,
    lastToppedUp: typeof raw.lastToppedUp === 'number' ? raw.lastToppedUp : null,
    lastSampleAt: typeof raw.lastSampleAt === 'string' ? raw.lastSampleAt : '',
    lastKeyId: typeof raw.lastKeyId === 'string' ? raw.lastKeyId : '',
    todayAdjust: numOr(raw.todayAdjust, 0),
    adjustLog: pruneDetailLog(raw.adjustLog),
    lastAdjustWhy: typeof raw.lastAdjustWhy === 'string' ? raw.lastAdjustWhy : '',
    lastAdjustAt: typeof raw.lastAdjustAt === 'string' ? raw.lastAdjustAt : '',
    calibrateLog: pruneDetailLog(raw.calibrateLog),
    budgetNotifiedOn: typeof raw.budgetNotifiedOn === 'string' ? raw.budgetNotifiedOn : '',
    lowNotifiedOn: typeof raw.lowNotifiedOn === 'string' ? raw.lowNotifiedOn : '',
    focusGoalNotifiedOn: typeof raw.focusGoalNotifiedOn === 'string' ? raw.focusGoalNotifiedOn : '',
    // 老账本没有 quotaUsed：用现存历史之和做起点，避免「不重置」的累计反而小于「本月累计」
    quotaUsed: typeof raw.quotaUsed === 'number' && isFinite(raw.quotaUsed)
      ? raw.quotaUsed
      : Object.keys(raw.history && typeof raw.history === 'object' ? raw.history : {})
        .reduce((a, k) => a + round4(raw.history[k]), 0),
  }
}
// 余额下降是否「不像用掉的」：1) 赠送额度整块消失（到期/平台收回）；2) 短时间异常大跳变。
// 返回原因字符串；'' 表示正常消费，计入今日已用。
function balanceDropReason(led, delta, granted, gapSec) {
  const pg = typeof led.lastGranted === 'number' ? led.lastGranted : null
  if (pg !== null && granted !== null && delta >= 0.5) {
    const gone = pg - granted
    if (gone > 0 && gone >= delta - 0.05 && granted <= Math.max(0.05, pg * 0.02)) {
      return '赠送额度到期/被收回'
    }
  }
  const limit = Math.max(USAGE_JUMP_LIMIT, USAGE_JUMP_RATE * Math.max(0, gapSec) / 3600)
  if (delta > limit) return '余额下降超过可信上限'
  return ''
}
// 记账：余额正差值累计当天用量；跨天归档（保留 HISTORY_KEEP 天）；换币种/换 Key 只重置基准不记差值。
// extra = { granted, toppedUp, keyId }：赠送/充值分项与 Key 指纹，用于防误判。
// 返回 { ledger, adjust, drop }；adjust 非空表示本轮下降未计入用量（气泡向用户解释）；
// drop 是本轮余额下降总额（计不计入用量都算），供宿主做「大幅波动」通知。
// 跨天/换币种/换 Key 三种情况下两边余额不可比，drop 恒为 0，不会误报波动。
function recordLedgerUsage(currentBalance, currency, extra) {
  const ex = extra && typeof extra === 'object' ? extra : {}
  const granted = isFinite(Number(ex.granted)) && Number(ex.granted) >= 0 ? round4(Number(ex.granted)) : null
  const toppedUp = isFinite(Number(ex.toppedUp)) && Number(ex.toppedUp) >= 0 ? round4(Number(ex.toppedUp)) : null
  const keyId = ex.keyId ? String(ex.keyId) : ''
  const nowIso = new Date().toISOString()

  const t = todayKey()
  const led = readLedger()
  const cur = String(currency || '')
  const currencyChanged =
    led.lastCurrency !== '' && cur !== '' && led.lastCurrency !== cur
  const keyChanged = !!(led.lastKeyId && keyId && led.lastKeyId !== keyId)
  let adjust = null
  let drop = 0

  if (led.date !== t) {
    if (led.date) led.history[led.date] = led.todayUsage
    // 归档前把当天用量并进「不重置」口径的累计（顺序不能反，下面就把 todayUsage 清零了）
    led.quotaUsed = round4((led.quotaUsed || 0) + (typeof led.todayUsage === 'number' ? led.todayUsage : 0))
    led.date = t
    led.todayUsage = 0
    led.todayAdjust = 0
    // adjustLog 不随跨天清空：设置页的账本明细要能按日回看「哪天的余额变动没计入用量」，
    // 由 pruneDetailLog 按天数裁剪；todayAdjust 仍是「今日合计」，必须归零
    led.lastAdjustWhy = ''
    led.lastAdjustAt = ''
    led.lastBalance = currentBalance
    led.lastCurrency = cur
  } else if (currencyChanged || keyChanged) {
    // 换币种/换 Key：两边余额不可比，只重置基准
    led.lastBalance = currentBalance
    led.lastCurrency = cur
  } else if (typeof currentBalance === 'number' && isFinite(currentBalance)) {
    const prev = typeof led.lastBalance === 'number' ? led.lastBalance : null
    if (prev !== null && currentBalance < prev) {
      const delta = round4(prev - currentBalance)
      drop = delta
      // 老账本没有采样时间，按一轮刷新间隔（60s）从严判定
      let gap = 60
      if (led.lastSampleAt) {
        const g = (Date.parse(nowIso) - Date.parse(led.lastSampleAt)) / 1000
        if (isFinite(g) && g >= 0) gap = g
      }
      const why = balanceDropReason(led, delta, granted, gap)
      if (why) {
        led.todayAdjust = round4((led.todayAdjust || 0) + delta)
        led.adjustLog.push({ at: nowIso, amount: delta, why: why })
        led.adjustLog = pruneDetailLog(led.adjustLog)
        led.lastAdjustWhy = why
        led.lastAdjustAt = nowIso
        adjust = { amount: delta, why: why }
      } else {
        led.todayUsage = round4((led.todayUsage || 0) + delta)
      }
    }
    led.lastBalance = currentBalance
    led.lastCurrency = cur
  }
  // 分项余额/Key 指纹/采样时间无论计不计差都更新，作为下一轮比较基准
  if (granted !== null) led.lastGranted = granted
  if (toppedUp !== null) led.lastToppedUp = toppedUp
  if (keyId) led.lastKeyId = keyId
  led.lastSampleAt = nowIso

  const keys = Object.keys(led.history).sort()
  const keep = historyKeepDays()
  while (keys.length > keep) delete led.history[keys.shift()]
  // 写失败要如实告诉调用方：账本没落盘时「今日已用」只活到重启，早先只 logErr、上层当成功，
  // 用户看到的是个不会留存也不会报错的数字（用 ok:false 而非布尔三元：正常路径不新增字段）
  const r = { ledger: led, adjust: adjust, drop: drop }
  try { utools.dbStorage.setItem(K.ledger, led) } catch (err) { logErr('[whale][ledger] 写账本失败', err && err.message); r.ok = false }
  return r
}
// 手动校准今日已用：只改当天累计值，不动余额基准（后续记账仍按真实余额差值累加）。
// 令牌模式下平台今日总量是权威值、会覆盖校准结果，因此该入口只对记账模式有意义。
function calibrateTodayUsage(amount) {
  const n = Number(amount)
  if (!isFinite(n) || n < 0) return { ok: false, error: '请输入不小于 0 的金额' }
  const led = readLedger()
  const from = round4(led.todayUsage || 0)
  const to = round4(n)
  if (to === from) return { ok: true, from: from, to: to, todayAdjust: led.todayAdjust || 0 }
  led.todayUsage = to
  led.calibrateLog = Array.isArray(led.calibrateLog) ? led.calibrateLog : []
  led.calibrateLog.push({ at: new Date().toISOString(), from: from, to: to })
  led.calibrateLog = pruneDetailLog(led.calibrateLog)
  try { utools.dbStorage.setItem(K.ledger, led) } catch (err) {
    logErr('[whale][ledger] 校准写账本失败', err && err.message)
    return { ok: false, error: '校准写入失败：' + errMsg(err) }
  }
  return { ok: true, from: from, to: to, todayAdjust: led.todayAdjust || 0 }
}
// 导入：把 [{ date, usage }] 合并进账本历史（同日覆盖），按日期升序只保留最近保留期内的天数。
// 当天（led.date）需同步写入 todayUsage，否则趋势图的当天柱仍取实时累计值，导入的当天行会被忽略；
// lastBalance/lastCurrency 基准不动，实时记账仍在其上累加。
function mergeLedgerHistory(entries) {
  const led = readLedger()
  const hist = led.history && typeof led.history === 'object' ? led.history : {}
  let imported = 0
  for (const e of entries || []) {
    if (!e || typeof e.date !== 'string' || !isFinite(Number(e.usage))) continue
    const v = Math.max(0, Number(e.usage))
    hist[e.date] = v
    if (e.date === led.date) led.todayUsage = v
    imported++
  }
  // 只保留最近 historyKeepDays() 天（history 按日期字符串升序即时间升序）
  const all = Object.keys(hist).sort()
  const keep = historyKeepDays()
  for (let i = 0; i < all.length - keep; i++) delete hist[all[i]]
  led.history = hist
  let ok = true
  try { utools.dbStorage.setItem(K.ledger, led) } catch (err) {
    logErr('[whale][ledger] 导入写账本失败', err && err.message)
    ok = false
  }
  const kept = Object.keys(hist).sort()
  return { imported, kept: kept.length, from: kept[0] || '', to: kept[kept.length - 1] || '', ok }
}

// 令牌模式：平台返回的今日总量是权威值，直接写入账本当天用量。
// 不写的话趋势图/导出仍取记账累计值，会与挂件显示的「今日已用」对不上。
function setTodayUsage(amount) {
  const led = readLedger()
  led.todayUsage = Math.max(0, Number(amount) || 0)
  try { utools.dbStorage.setItem(K.ledger, led) } catch (err) {
    // 落盘失败也要返回账本本身（本次显示仍对），由调用方另判 .ok 决定要不要提示未保存
    logErr('[whale][ledger] 写今日用量失败', err && err.message)
    led.ok = false
  }
  return led
}

// ──────────────────────────────────────────────
// 计时状态（正计时/倒计时/定时）
// ──────────────────────────────────────────────
// 由悬浮窗在开始/停止/到点时上报；宿主只做落库，重建挂件后回推给页面恢复。
// 传 null 表示清除（用户关掉「计时保存」开关时）。
function readTimer() {
  const dft = { mode: 'off', running: false, paused: false, startAt: 0, endAt: 0, elapsed: 0, remain: 0, arg: '', isBreak: false, back: 0, cycle: 0, cycleDate: '', span: 0, reported: false, notified: false }
  try {
    const t = utools.dbStorage.getItem(K.timer)
    if (t && typeof t === 'object') {
      return {
        mode: t.mode === 'up' || t.mode === 'down' || t.mode === 'at' ? t.mode : 'off',
        running: t.running === true,
        paused: t.paused === true,
        startAt: isFinite(Number(t.startAt)) ? Number(t.startAt) : 0,
        endAt: isFinite(Number(t.endAt)) ? Number(t.endAt) : 0,
        elapsed: isFinite(Number(t.elapsed)) ? Math.max(0, Number(t.elapsed)) : 0,
        remain: isFinite(Number(t.remain)) ? Math.max(0, Number(t.remain)) : 0,
        arg: typeof t.arg === 'string' ? t.arg : '',
        // 休息轮必须一起存：重载后恢复成专注轮会把休息记成专注，且「继续专注」会按休息时长重启
        isBreak: t.isBreak === true,
        back: isFinite(Number(t.back)) ? Math.max(0, Number(t.back)) : 0,
        // 番茄循环：cycle = 本轮是第几个番茄（0 = 未开始/非番茄模式），cycleDate = 记录 cycle 的日期（YYYY-MM-DD，跨日归零）；
        // span = 「定时」模式的总跨度（毫秒），挂件环形进度条用它算比例（定时没有固定秒数可当总量）
        cycle: isFinite(Number(t.cycle)) ? Math.max(0, Math.round(Number(t.cycle))) : 0,
        cycleDate: typeof t.cycleDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.cycleDate) ? t.cycleDate : '',
        span: isFinite(Number(t.span)) ? Math.max(0, Math.round(Number(t.span))) : 0,
        reported: t.reported === true, notified: t.notified === true, // 幂等位：看门狗代发后写回，避免重开重复
      }
    }
  } catch (err) {}
  return dft
}
function writeTimer(state) {
  try { utools.dbStorage.setItem(K.timer, state); return true } catch (err) {
    logErr('[whale][timer] 写计时状态失败', err && err.message)
    return false
  }
}
function clearTimer() {
  try { utools.dbStorage.removeItem(K.timer) } catch (err) { logErr('[whale][timer] 清除计时状态失败', err && err.message) }
}

// ──────────────────────────────────────────────
// 待办清单
// ──────────────────────────────────────────────
// 结构：{ items: [{ id, text, done, at, doneAt }], focusId }。
// 增删改只在设置页做，挂件页只做「勾选完成 / 设为当前专注」两种轻操作 ——
// 悬浮窗没有好的输入环境（见 floating-page.js 的同类注释），把编辑留在设置页。
// focusId 指向的条目被删除或勾完成后自动清空，不留悬空指针（挂件据此显示「当前任务」）。
function normTodoText(v) {
  return String(v == null ? '' : v).replace(/\s+/g, ' ').trim().slice(0, TODO_TEXT_MAX)
}
function normTodoId(v) {
  return String(v == null ? '' : v).trim().slice(0, 40)
}
function normTodoItem(it, fallbackAt) {
  if (!it || typeof it !== 'object') return null
  const text = normTodoText(it.text)
  const id = normTodoId(it.id)
  if (!text || !id) return null
  const at = isFinite(Number(it.at)) && Number(it.at) > 0 ? Math.round(Number(it.at)) : fallbackAt
  const done = it.done === true
  // doneAt 只在「已完成」时有意义；从完成改回未完成时一律归零，免得统计拿到脏时间
  const doneAt = done && isFinite(Number(it.doneAt)) && Number(it.doneAt) > 0 ? Math.round(Number(it.doneAt)) : 0
  // 预估番茄轮数（est）与实际完成轮数（rounds）：默认 0 = 未设置。est 由用户在设置页填，
  // rounds 是会话明细的派生缓存，由 syncTodoRounds 回填，不在这里自己累加。
  // 两者都 clamp 到 0–99：避免脏数据撑爆显示区，且与 FOCUS_GOAL_MAX 同量级便于对齐
  const est = isFinite(Number(it.est)) ? Math.max(0, Math.min(99, Math.round(Number(it.est)))) : 0
  const rounds = isFinite(Number(it.rounds)) ? Math.max(0, Math.min(99, Math.round(Number(it.rounds)))) : 0
  // 每条待办自己的计时方式（学番茄 todo）：'down' 倒计时 / 'up' 正计时 / '' 不计时。
  // 老数据没有这两个字段时按「倒计时 25 分钟」（标准番茄）补，不写回 —— 用户不改就一直是默认。
  // mins 只在倒计时时有意义，仍按 1–600 clamp：脏数据别把计时器撑成几小时
  const tm = it.tm === 'up' || it.tm === '' ? it.tm : 'down'
  const mins = isFinite(Number(it.mins)) ? Math.max(1, Math.min(600, Math.round(Number(it.mins)))) : 25
  const remind = reminders.normRemind(it)
  const remindedRaw = Math.round(Number(it.remindedFor))
  const remindedFor = Number.isFinite(remindedRaw) && remindedRaw > 0 ? remindedRaw : 0
  // 两套幂等位：notifiedFor = 系统通知/邮件已处理；remindedFor = 挂件气泡已真正展示。
  // 老数据只有 remindedFor，那时的语义是「整轮已完成」—— 同时当通知位用，否则升级后
  // 每条历史提醒都会被系统通知重发一遍（scanDue 里也有一层同样的 max 兜底）。
  const notifiedRaw = Math.round(Number(it.notifiedFor))
  const notifiedFor = Math.max(Number.isFinite(notifiedRaw) && notifiedRaw > 0 ? notifiedRaw : 0, remindedFor)
  return {
    id, text, done, at, doneAt, est, rounds, tm, mins,
    remindOn: remind.remindOn,
    remindKind: remind.remindKind,
    remindAt: remind.remindAt,
    remindDow: remind.remindDow,
    remindedFor,
    notifiedFor,
  }
}
function readTodo() {
  const dft = { items: [], focusId: '' }
  let raw = null
  try { raw = utools.dbStorage.getItem(K.todo) } catch (err) {}
  if (!raw || typeof raw !== 'object') return dft
  const list = Array.isArray(raw.items) ? raw.items : []
  const now = Date.now()
  const items = []
  const seen = new Set()
  for (const it of list) {
    const one = normTodoItem(it, now)
    if (!one || seen.has(one.id)) continue // 重复 id 只留第一条：id 是勾选/专注的唯一凭据
    seen.add(one.id)
    items.push(one)
    if (items.length >= TODO_MAX) break
  }
  // 悬空指针清空：专注目标必须是一条「还没完成」的现存条目
  const fid = normTodoId(raw.focusId)
  const focusId = fid && items.some((x) => x.id === fid && !x.done) ? fid : ''
  return { items, focusId }
}
function writeTodo(state) {
  try { utools.dbStorage.setItem(K.todo, state); return true } catch (err) {
    logErr('[whale][todo] 写待办失败', err && err.message)
    return false
  }
}
function clearTodo() {
  try { utools.dbStorage.removeItem(K.todo) } catch (err) { logErr('[whale][todo] 清除待办失败', err && err.message) }
}

// ──────────────────────────────────────────────
// 专注记录（会话明细 = 唯一事实源，天表由它派生）
// ──────────────────────────────────────────────
// 结构：{ v: 2, days: { 'YYYY-MM-DD': { r, m } }, sessions: [{ id, d, s, t, m, k, b?, a?, todoId?, todoText? }] }
//   r = 合格轮（倒计时、非休息、非放弃）、m = 专注分钟；days 只是画图的聚合视图，
//   sessions 才是事实本身（设置页记录列表、待办轮数、备份回放都从它来）。
// 老形状（v1 的 {d,t,m} 明细 + 自己累加的 days）由 focus.normSessions / deriveDays 在读盘时升级，
// 不需要单独跑一遍迁移写盘：读出来就是新形状，写回去自然带上 v: 2。
// 与「计时状态」不同：这是用户的长期记录，**进备份**（丢了等于抹掉专注历史）。
// 裁剪窗口固定在 lib/focus.js 里做（FOCUS_KEEP_DAYS），这里只负责「进出存储都过一遍派生」，
// 保证存储里的天表不可能自己漂出来跟明细对不上。
const { withDerived, roundsByTodo } = require('./focus')
function readFocus() {
  let raw = null
  try { raw = utools.dbStorage.getItem(K.focus) } catch (err) {}
  return withDerived(raw)
}
function writeFocus(state) {
  // 写前再派生一次：备份恢复、老版本写过的数据都走这里，不给「自己算天表」留第二条路
  try { utools.dbStorage.setItem(K.focus, withDerived(state)); return true } catch (err) {
    logErr('[whale][focus] 写专注统计失败', err && err.message)
    return false
  }
}
function clearFocus() {
  try { utools.dbStorage.removeItem(K.focus) } catch (err) { logErr('[whale][focus] 清除专注统计失败', err && err.message) }
}

// 待办上的「N 轮」= 会话明细的派生缓存（不是第三条账）。
// 早前是「完成一轮就 rounds +1」：那个计数器与会话各记各的，任务裁剪、恢复备份、
// 写盘失败都不会回头修正，设置页与挂件的数字迟早对不上明细列表。
// 但覆盖只能是「往上补」：rounds 语义是**终身累计**，而明细只保留 90 天、还会被
// 备份恢复 / 任务裁剪改变。v1 用户的历史轮数没有明细可依据，一旦该任务出现第一条新明细，
// 整值覆盖会把 9 轮清成 1 轮 —— 所以取 max(历史, 派生)，宁高不低。
// 回 false 表示「没变化或写失败」，调用方据此决定要不要重推待办，不假报成功。
function syncTodoRounds() {
  const st = readTodo()
  const byTodo = roundsByTodo(readFocus())
  let changed = false
  for (const it of st.items) {
    if (!Object.prototype.hasOwnProperty.call(byTodo, it.id)) continue
    const derived = Math.max(0, Math.min(99, Math.round(Number(byTodo[it.id]) || 0)))
    const legacy = Math.max(0, Math.min(99, Math.round(Number(it.rounds) || 0)))
    const r = Math.max(derived, legacy)
    if (it.rounds !== r) { it.rounds = r; changed = true }
  }
  if (!changed) return false
  return writeTodo(st)
}

// ──────────────────────────────────────────────
// 多厂商模型的运行时状态
// ──────────────────────────────────────────────
// 结构：{ [模型 id]: { at, balance, currency, todayUsage, usedPct, resetAt, error, keyId } }。
// keyId 是该模型密钥的指纹，用于换 Key 时只重置基准、不把两边余额差记成用量。
// 只用于展示与预警、不参与记账，所以不进备份（备份里的 config.models 才是用户填的那份）。
// uTools 审核 1.16.0：落本地磁盘缓存文件（cache/models.json），不塞同步库。
function readModelState() {
  try {
    const s = diskCache.readCache('models')
    if (s && typeof s === 'object') return s
  } catch (err) {}
  return {}
}
// 返回是否落盘：状态只是展示缓存（刷新失败下次会重拉），但删除模型时清不掉会让它「复活」，那个入口必须据此报失败
function writeModelState(state) {
  const ok = diskCache.writeCache('models', state && typeof state === 'object' ? state : {})
  if (!ok) logErr('[whale][models] 写模型状态失败')
  return ok
}
// 删除模型时清掉它的运行时状态（密钥槽位由 settings.js 一并删）。返回是否清干净
function dropModelState(id) {
  const st = readModelState()
  if (!Object.prototype.hasOwnProperty.call(st, id)) return true
  delete st[id]
  return writeModelState(st)
}

// ──────────────────────────────────────────────
// 窗口锚点
// ──────────────────────────────────────────────
function defaultAnchor() {
  return { hAnchor: 'right', hDist: 0, vAnchor: 'bottom', vDist: 0 }
}
// 内存缓存：拖动滑块/拖拽时每帧都会读锚点，避免高频同步 dbStorage 读取
let anchorCache = null
function readAnchor() {
  if (anchorCache) return anchorCache
  const dft = defaultAnchor()
  try {
    const a = utools.dbStorage.getItem(K.win)
    if (a && typeof a === 'object' &&
        (a.hAnchor === 'left' || a.hAnchor === 'right') && typeof a.hDist === 'number' &&
        (a.vAnchor === 'top' || a.vAnchor === 'bottom') && typeof a.vDist === 'number') {
      anchorCache = { hAnchor: a.hAnchor, hDist: Math.max(0, Math.round(a.hDist)),
                      vAnchor: a.vAnchor, vDist: Math.max(0, Math.round(a.vDist)) }
      return anchorCache
    }
  } catch (err) {}
  anchorCache = dft
  return dft
}
function writeAnchor(a) {
  anchorCache = a
  try { utools.dbStorage.setItem(K.win, a); return true } catch (err) {
    logErr('[whale][anchor] 写窗口锚点失败', err && err.message)
    return false
  }
}
// 清除锚点内存缓存（clearAllData 后重新从存储读取）
function resetAnchorCache() { anchorCache = null }

module.exports = {
  readSecrets,
  sanitizeKey,
  writeSecrets,
  defaultConfig,
  clampNum,
  normScale,
  readConfig,
  writeConfig,
  patchConfig,
  // 配置 schema 版本：配置内的版本元数据不进返回值，故这两项供文档口径 / 运维核对使用
  CFG_VERSION,
  storedCfgVersion,
  renderAlert,
  alertOneLine,
  alertFor,
  todayKey,
  historyKeepDays,
  readLedger,
  recordLedgerUsage,
  calibrateTodayUsage,
  keyFingerprint,
  mergeLedgerHistory,
  setTodayUsage,
  readTimer,
  writeTimer,
  clearTimer,
  readTodo,
  writeTodo,
  clearTodo,
  normTodoText,
  readFocus,
  writeFocus,
  clearFocus,
  syncTodoRounds,
  readModelState,
  writeModelState,
  dropModelState,
  normModel,
  normModelId,
  defaultAnchor,
  readAnchor,
  writeAnchor,
  resetAnchorCache,
  // 纯函数，仅导出给单测：归一化写错不会抛错，只会让填的值悄悄变形（见 test/store.test.mjs）
  normTokenPrice,
  normTheme,
  normUiMode,
  normBgMode,
  // GitHub 加速 IP 表归一化：hosts.js 写块 / 刷新结果与 store 配置共用
  normIps,
  // dsh 快照保留份数的边界（设置页输入框与 dsh-backup.js 的兜底共用同一组数字）
  DSB_KEEP_DEFAULT,
  DSB_KEEP_MIN,
  DSB_KEEP_MAX,
  // 固定文案池清洗（config.bubble.system）：仅导出给单测
  normBubbleSystem,
  // 按压气泡（config.bubble，独立模型）：归一化 + 常量，导出给宿主 API / 渲染侧 / 单测
  normBubble,
  normBubbleMod,
  normBubbleModules,
  normBubbleStep,
  normBubbleLib,
  bubbleDefaultItems,
  BUBBLE_MOD_TYPES,
  BUBBLE_RGB_SCHEMES,
  BUBBLE_FONT_FAMILIES,
  BUBBLE_PEAK_STYLES,
  BUBBLE_PLAN_WINS,
  BUBBLE_ROW_MAX,
  BUBBLE_MOD_MAX,
  BUBBLE_CHOICE_MAX,
  BUBBLE_ITEM_MAX,
  BUBBLE_SIZE_MIN,
  BUBBLE_SIZE_MAX,
  BUBBLE_DWELL_DFT,
  BUBBLE_DRAG_LINES_DFT,
  // 报时四池的键名顺序（悬浮页 timeLabel 按它选池）与拖拽台词默认值（check-shared 钉两处字面量一致）
  QUOTE_TEXT_KEYS,
  DRAG_LINES_DEFAULT,
  normLineList,
}

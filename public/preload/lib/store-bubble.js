/**
 * 台词池与「按压气泡」的常量 + 归一化（从 store.js 拆出）。
 *
 * 为什么独立成文件：store.js 撞了单文件 2280 行的棘轮（scripts/file-size-allowlist.json 的基线），
 * 而这一整块（固定文案池默认值 / 台词池常量 / 气泡模型常量 + passOwn + normBubble 全家）自成一套、
 * 零存储调用、零日志，整体搬走不改变任何行为。store.js 仍把这些名字原样转出，调用方无需改 require。
 *
 * 依赖方向：只依赖 util 的 clampNum（数值收敛，两个归一化域共用同一份口径）。
 * 不要为了「方便」require store.js —— 会成环。
 */
const { clampNum } = require('./util')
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

module.exports = {
  QUOTE_TEXT_DEFAULT,
  QUOTE_TEXT_KEYS,
  DRAG_LINES_DEFAULT,
  DRAG_LINES_MAX,
  QUOTE_MAX_LEN,
  QUOTE_MAX_COUNT,
  BUBBLE_KIND_DEFAULT,
  BUBBLE_CHOICE_MAX,
  BUBBLE_CHOICE_W_MAX,
  BUBBLE_ROW_MAX,
  BUBBLE_MOD_MAX,
  BUBBLE_ITEM_MAX,
  BUBBLE_LIB_MAX,
  BUBBLE_LIB_NAME_MAX,
  BUBBLE_TEXT_MAX,
  BUBBLE_URL_MAX2,
  BUBBLE_SIZE_MIN,
  BUBBLE_SIZE_MAX,
  BUBBLE_SIZE_DFT,
  BUBBLE_IMG_SCALE_MIN,
  BUBBLE_IMG_SCALE_MAX,
  BUBBLE_LINES_MAX,
  BUBBLE_LINE_W_MAX,
  BUBBLE_SESSION_LEN_MAX,
  BUBBLE_MOD_TYPES,
  BUBBLE_PEAK_STYLES,
  BUBBLE_PLAN_WINS,
  BUBBLE_RGB_SCHEMES,
  BUBBLE_FONT_FAMILIES,
  BUBBLE_TAP_ADVANCE_DFT,
  BUBBLE_DWELL_DFT,
  BUBBLE_DWELL_MIN,
  BUBBLE_DWELL_MAX,
  BUBBLE_DRAG_LINES_DFT,
  BUBBLE_DFT_RANDOM_LINES,
  bubbleDefaultItems,
  passOwn,
  normQuoteList,
  normLineList,
  normBubbleSystem,
  normBubbleRgb,
  normBubbleFont,
  normBubbleColor,
  normBubbleLines,
  normBubbleMod,
  normBubbleModules,
  normBubbleBubble,
  normBubbleOption,
  normBubbleStep,
  normBubbleItems,
  normBubbleLib,
  normBubble,
}

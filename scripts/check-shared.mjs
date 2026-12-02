/*
 * 跨文件副本一致性校验
 *
 * 同一份常量在宿主 / 设置页 / 浮动页 / 样式表里各留了一份副本，这些副本消不掉：
 *   - preload 不参与 Vite 打包，设置页拿不到宿主 constants
 *   - 浮动页没有 require，读不到宿主常量
 *   - 窗口留白是 CSS 变量，宿主读不到
 * 改一处忘另一处只会静默不一致（挂件与设置页显示不同的默认台词、阈值、留白…），
 * 因此这里逐对比对，不一致直接让构建失败。
 *
 * 由 npm run build 的 prebuild 钩子自动执行，也可手动执行：node scripts/check-shared.mjs
 * 自检：test/check-shared.test.mjs 经 CS_ROOT / CS_CHECKS 注入样本，反向证明「两侧都读失败
 *       不得被判成一致」（见末尾 failed.length 分支的注释）。
 */
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.resolve(
  process.env.CS_ROOT || path.join(path.dirname(fileURLToPath(import.meta.url)), '..'),
)
const read = (rel) => readFileSync(path.join(root, rel), 'utf8')

// 从 marker 之后第一个 { 或 [ 开始，取括号配平的整段字面量，再压掉空白便于比对。
// 只处理本仓库里这些简单字面量：字符串用引号跟踪跳过，行注释整段丢弃。
function jsLiteral(marker) {
  return (src, file) => {
    const at = src.indexOf(marker)
    if (at < 0) throw new Error(`${file} 里找不到「${marker}」`)
    const rest = src.slice(at + marker.length)
    const off = rest.search(/[[{]/)
    if (off < 0) throw new Error(`${file} 里「${marker}」后面没有对象/数组字面量`)
    const from = at + marker.length + off
    const open = src[from]
    const close = open === '{' ? '}' : ']'
    let depth = 0
    let quote = ''
    for (let i = from; i < src.length; i++) {
      const ch = src[i]
      if (quote) {
        if (ch === '\\') { i++; continue }
        if (ch === quote) quote = ''
        continue
      }
      if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue }
      if (ch === '/' && src[i + 1] === '/') {
        const nl = src.indexOf('\n', i)
        if (nl < 0) break
        i = nl
        continue
      }
      if (ch === open) depth++
      else if (ch === close && --depth === 0) {
        return src.slice(from, i + 1).replace(/\s+/g, '')
      }
    }
    throw new Error(`${file} 里「${marker}」的括号没有配平`)
  }
}

// JS 里的数字常量（如 const WIN_PAD = 200）
function jsNumber(marker) {
  return (src, file) => {
    const m = src.match(new RegExp(marker + '\\s*=\\s*(-?[\\d.]+)'))
    if (!m) throw new Error(`${file} 里找不到「${marker}」`)
    return m[1]
  }
}

// JS 里「有值就取值、没值回落默认」形态的兜底数字（如 var port = s.port || 3080）。
// 不能用 jsNumber：它的 `=\s*数字` 要求等号后紧跟数字，而这里等号后是 `s.port || 3080`，
// 取不到会直接抛「找不到 marker」，把一条真实存在的副本报成缺失。
function jsFallbackNumber(marker) {
  return (src, file) => {
    const m = src.match(new RegExp(marker + '\\s*=\\s*[^|\\n]*\\|\\|\\s*(-?[\\d.]+)'))
    if (!m) throw new Error(`${file} 里找不到「${marker}」的 || 回落值`)
    return m[1]
  }
}

// CSS 变量（如 --whale-pad: 200px），比对时去掉单位
function cssPx(name) {
  return (src, file) => {
    const m = src.match(new RegExp('--' + name + '\\s*:\\s*([^;}]+)'))
    if (!m) throw new Error(`${file} 里找不到 --${name}`)
    return m[1].trim().replace(/px$/i, '')
  }
}

// 字符串常量（如 const DEFAULT_SKIN = 'DSniang1'）
function jsString(marker) {
  return (src, file) => {
    const m = src.match(new RegExp(marker + '\\s*=\\s*[\'"]([^\'"]*)[\'"]'))
    if (!m) throw new Error(`${file} 里找不到「${marker}」`)
    return m[1]
  }
}

// 内置形象清单三处副本的**形态不同**：挂件页是「id → 相对路径」对象，宿主与设置页是 id 数组。
// 这里统一抽成「排序后逗号连接」的 id 列表再比对 —— 比对的是 id 集合与个数，不含路径与顺序。
function skinIdsFromObject(marker) {
  return (src, file) => {
    const body = jsLiteral(marker)(src, file)
    const ids = [...body.matchAll(/(?:^|[{,])(?:'([^']*)'|"([^"]*)"|([A-Za-z_$][\w$]*))\s*:/g)]
      .map((m) => m[1] ?? m[2] ?? m[3])
    if (!ids.length) throw new Error(`${file} 里「${marker}」没解析出任何 id`)
    return ids.sort().join(',')
  }
}
function skinIdsFromArray(marker) {
  return (src, file) => {
    const body = jsLiteral(marker)(src, file)
    const ids = [...body.matchAll(/'([^']*)'|"([^"]*)"/g)].map((m) => m[1] ?? m[2])
    if (!ids.length) throw new Error(`${file} 里「${marker}」没解析出任何 id`)
    return ids.sort().join(',')
  }
}
// 共享角色清单 / 可下载形象清单：宿主是 `[{ id: 'x', name: '中文名', sha256: ... }, ...]`，
// 设置页副本是 `[{ id, name }, ...]`（或只有 id）。抽成 `id:name` 逐项排序连接 —— 只比 id 与
// 展示名（sha256 / 体积 / 文件扩展名不该跨文件比对，那些由宿主单侧说了算）。
//
// name 缺失时抽成空串而不是整项丢弃：当前「可下载形象」那 1 张就没有 name。这样「只有一边
// 补了中文名」会拼成 `id:中文` vs `id:`，整体不等、闸门报警；若改成丢弃，两边都会被丢空、
// 反而漏掉这次漂移（试过一版，闸门报「没解析出任何 id/name」，正是丢空的表现）。
function sharedSkinIds(marker) {
  return (src, file) => {
    const body = jsLiteral(marker)(src, file)
    // 按 `}` 切项，逐项分别抠 id 与 name —— 不能用 `[^}]*?name` 这种跨字段正则，
    // 没有 name 的项会直接匹配不上、被整条丢掉
    const items = body.split('}')
      .map((part) => {
        const id = part.match(/id\s*:\s*['"]([^'"]+)['"]/)
        if (!id) return null
        const name = part.match(/name\s*:\s*['"]([^'"]*)['"]/)
        return id[1] + ':' + (name ? name[1] : '')
      })
      .filter(Boolean)
    if (!items.length) throw new Error(`${file} 里「${marker}」没解析出任何 id`)
    return items.sort().join(',')
  }
}

// 音效实播槽位清单：宿主 sounds.js 的 PLAY_ROLES（决定能往哪几个槽位写文件、哪些槽位参与播放）
// 与设置页的 SOUND_ROLES（决定界面列出哪几个槽位可导入）必须同值。改一处忘另一处会出现
// 「界面能导入、宿主不认这个 role」或「宿主能播、界面没入口」的静默割裂。两处都是纯字符串数组，
// 抽 `'x'` 排序连接即可；只比实播六槽位，shared（素材库落地槽）不进比对 —— 它不该出现在设置页的实播清单里。
function soundRoleList(marker) {
  return (src, file) => {
    const at = src.indexOf(marker)
    if (at < 0) throw new Error(`${file} 里找不到「${marker}」`)
    const rest = src.slice(at + marker.length)
    const m = rest.match(/=\s*\[/)
    if (!m) throw new Error(`${file} 里「${marker}」后面没有数组字面量`)
    const from = at + marker.length + m.index + m[0].length - 1
    const body = balanced(src, from, file, marker)
    const roles = [...body.matchAll(/['"]([^'"]+)['"]/g)].map((x) => x[1])
    if (!roles.length) throw new Error(`${file} 里「${marker}」没解析出任何 role`)
    return roles.sort().join(',')
  }
}

// 账本历史保留天数的**形态不同**：宿主是三个数字常量（HISTORY_KEEP_DEFAULT / _MIN / _MAX），
// 设置页是一个对象（HISTORY_KEEP = { DEFAULT, MIN, MAX }）。两边都抽成「默认,下限,上限」再比对。
function historyKeepFromConstants(src, file) {
  const one = (marker) => {
    const m = src.match(new RegExp(marker + '\\s*=\\s*(-?[\\d.]+)'))
    if (!m) throw new Error(`${file} 里找不到「${marker}」`)
    return m[1]
  }
  return [one('const HISTORY_KEEP_DEFAULT'), one('const HISTORY_KEEP_MIN'), one('const HISTORY_KEEP_MAX')].join(',')
}
function historyKeepFromObject(marker) {
  return (src, file) => {
    const body = jsLiteral(marker)(src, file)
    const one = (key) => {
      const m = body.match(new RegExp(key + '\\s*:\\s*(-?[\\d.]+)'))
      if (!m) throw new Error(`${file} 里「${marker}」没有 ${key}`)
      return m[1]
    }
    return [one('DEFAULT'), one('MIN'), one('MAX')].join(',')
  }
}

// 下班倒计时默认值三处副本：offwork.js 的 DEFAULTS（宿主 / 构建源）、App.vue 的
// OFFWORK_DEFAULTS（设置页归一用）、floating-page.js 的 OFFWORK_DEFAULTS（OffworkCore
// 缺失时的兜底）。三处形态几乎一致，唯一差异是 offwork.js 用 Object.freeze 包住 days
// 数组，故统一抠成「start,end,days,showSec,weekendOn,paydayOn,paydayDay」再比对。
function offworkDefaults(marker) {
  return (src, file) => {
    const body = jsLiteral(marker)(src, file)
    const str = (key) => {
      const m = body.match(new RegExp(key + "\\s*:\\s*'([^']*)'")) ||
        body.match(new RegExp(key + '\\s*:\\s*"([^"]*)"'))
      if (!m) throw new Error(`${file} 里「${marker}」没有 ${key}`)
      return m[1]
    }
    const num = (key) => {
      const m = body.match(new RegExp(key + '\\s*:\\s*(-?[\\d.]+)'))
      if (!m) throw new Error(`${file} 里「${marker}」没有 ${key}`)
      return m[1]
    }
    const bool = (key) => {
      const m = body.match(new RegExp(key + '\\s*:\\s*(true|false)'))
      if (!m) throw new Error(`${file} 里「${marker}」没有 ${key}`)
      return m[1]
    }
    // days 在 offwork.js 里是 `Object.freeze([...])`，另两处是裸数组
    const days = body.match(/days\s*:\s*(?:Object\.freeze\()?\[([^\]]*)\]\)?/)
    if (!days) throw new Error(`${file} 里「${marker}」没有 days`)
    return [str('start'), str('end'), days[1], bool('showSec'), bool('weekendOn'), bool('paydayOn'), num('paydayDay')].join(',')
  }
}

// 内置音色两组（按压 / 释放）的文件路径同样是两份副本：挂件页是 `SOUND_FILES` 对象（真正播放用），
// 设置页「挂件外观 → 音色」的试听用 `BUILTIN_SOUND_FILES` 数组（落在 App.vue，以 prop 下传 LookView）。
// 两边形态不同，统一抽成「排序后逗号连接」的 ./whale/*.mp3 路径再比对 —— 改一处忘另一处会让试听
// 与挂件实际播的不是同一个文件。
function whaleMp3Paths(marker) {
  return (src, file) => {
    const at = src.indexOf(marker)
    if (at < 0) throw new Error(`${file} 里找不到「${marker}」`)
    // 从「= 之后的第一个括号」起算：设置页那份带 TS 类型注解（`Array<{...}> = [`），
    // 直接取 marker 之后的第一个括号会落在类型注解上。因此 marker 只写到变量名、**不要带 `=`**，
    // 否则会在后面正文里再找一个「= {」当成赋值。
    const rest = src.slice(at + marker.length)
    const m = rest.match(/=\s*([[{])/)
    if (!m) throw new Error(`${file} 里「${marker}」后面没有赋值字面量`)
    const from = at + marker.length + m.index + m[0].length - 1
    const body = balanced(src, from, file, marker)
    const paths = [...body.matchAll(/['"](\.\/whale\/[^'"]+\.mp3)['"]/g)].map((x) => x[1])
    if (!paths.length) throw new Error(`${file} 里「${marker}」没解析出任何内置音效路径`)
    return paths.sort().join(',')
  }
}

// 气泡三行字号（label / amount / period）外加 hint：CSS 里是**未缩小时的默认值**（字号写在
// .dshwv-xxx 规则里），floating-page.js 的 BUBBLE_FONT 是**超框缩小时的基准**。两份值必须相等，
// 否则「内容超框」前后字号会跳变（页面写行内 calc(var(--dshw-u) * N) 覆盖 CSS，基准不一样就断层）。
// 两边形态不同：JS 是对象字面量、CSS 是四条独立规则，统一抽成「label,amount,period,hint」再比对。
function bubbleFontFromJs(marker) {
  return (src, file) => {
    const at = src.indexOf(marker)
    if (at < 0) throw new Error(`${file} 里找不到「${marker}」`)
    // 取到本行结尾即可：BUBBLE_FONT 是单行对象字面量
    const line = src.slice(at, src.indexOf('\n', at))
    const one = (key) => {
      const m = line.match(new RegExp("'" + key + "'\\s*:\\s*(\\d+)"))
      if (!m) throw new Error(`${file} 里「${marker}」没有 ${key}`)
      return m[1]
    }
    return [one('dshwv-label'), one('dshwv-amount'), one('dshwv-period'), one('dshwv-hint')].join(',')
  }
}
function bubbleFontFromCss(src, file) {
  const one = (cls) => {
    const m = src.match(new RegExp(
      '\\.' + cls + "\\s*\\{[^}]*font-size\\s*:\\s*calc\\(var\\(--dshw-u\\)\\s*\\*\\s*(\\d+)\\)"
    ))
    if (!m) throw new Error(`${file} 里 .${cls} 没有 calc(var(--dshw-u) * N) 字号`)
    return m[1]
  }
  return [one('dshwv-label'), one('dshwv-amount'), one('dshwv-period'), one('dshwv-hint')].join(',')
}

// 气泡配色的**默认主题**：floating-page.js 的 THEMES.default 是换主题时**会写**的值，
// floating.css 里 var(--dshwv-xxx, #兜底) 的兜底色是「JS 没来得及写变量」时的显示值。
// 两者必须一致，否则首帧（主题未应用）与常态颜色不同。取 THEMES.default 与 CSS 四个兜底色比对。
function themeDefaultFromJs(marker) {
  return (src, file) => {
    const at = src.indexOf(marker)
    if (at < 0) throw new Error(`${file} 里找不到「${marker}」`)
    const m = src.slice(at).match(/default\s*:\s*\{([^}]*)\}/)
    if (!m) throw new Error(`${file} 里「${marker}」没有 default 主题`)
    const one = (key) => {
      const x = m[1].match(new RegExp(key + "\\s*:\\s*'([^']+)'"))
      if (!x) throw new Error(`${file} 里 default 主题没有 ${key}`)
      return x[1].toUpperCase()
    }
    return [one('text'), one('hint'), one('fill'), one('stroke')].join(',')
  }
}
function themeDefaultFromCss(src, file) {
  const one = (v) => {
    const m = src.match(new RegExp('var\\(--' + v + "\\s*,\\s*(#[0-9A-Fa-f]{6})\\)"))
    if (!m) throw new Error(`${file} 里 var(--${v}, #...) 没有兜底色`)
    return m[1].toUpperCase()
  }
  return [one('dshwv-text'), one('dshwv-hint'), one('dshwv-fill'), one('dshwv-stroke')].join(',')
}

// 气泡字号单位 u = 挂件基准 / 1026：除数在 CSS 的 --dshw-u 定义里，floating-page.js 只在
// BUBBLE_FONT **上方的注释块**里记了同一个 1026（注释在声明前一行，不是同一行）。
// 这是「注释 vs 代码」的比对 —— 看着弱，但除数一改（如 /1024）而不动另一边，
// 字号基准就整体错位且**无任何报错**，故值得钉住。
function uDivisorFromCss(src, file) {
  const m = src.match(/--dshw-u\s*:\s*calc\(var\(--dshw-base\)\s*\/\s*(\d+)\)/)
  if (!m) throw new Error(`${file} 里 --dshw-u 不是 calc(var(--dshw-base) / N)`)
  return m[1]
}
// 取 marker **之前**最近的一段连续行注释里出现的「/ N」，即「单位 u = 挂件基准 / 1026」那句
function uDivisorFromJsComment(marker) {
  return (src, file) => {
    const at = src.indexOf(marker)
    if (at < 0) throw new Error(`${file} 里找不到「${marker}」`)
    const before = src.slice(0, at)
    const start = before.lastIndexOf('\n\n')
    const block = before.slice(start < 0 ? 0 : start)
    const m = block.match(/\/\s*(\d{3,5})\s*[,，；;）)]?\s*(?:与|$|\n)/)
    if (!m) throw new Error(`${file} 里「${marker}」上方注释没有「单位 u = 挂件基准 / N」`)
    return m[1]
  }
}
// 注：这三个取数函数原本只认 `const X =` 开头的声明（常量当时在渲染器里、未导出）。
// 常量已挪到 bubble-metrics.js 并带 export，调用处的 marker 也随之带上 `export ` 前缀，
// 函数体本身不依赖前缀，无需改动。

// uTools 功能指令名（全局快捷键绑的就是这个字符串）：
//   设置页侧 → src/constants/commands.ts 里的 `export const CMD_XXX = '中文指令名'`
//   宿主侧   → public/plugin.json 的 cmds 数组
// 这不是「两边同值」的比对，而是「commands.ts 的每个值都必须出现在 plugin.json 的 cmds 里」：
// 指令名在 plugin.json 里改名 / 删除，界面上「复制指令名」「新增快捷键」仍用旧词，
// 用户绑到一个不存在的指令上 —— 不报错、点了也没反应，是最难排查的一类故障。
// 这里用 JSON.parse 解析 plugin.json（它是严格 JSON；解析失败要给出可读报错，不要把
// 语法错误误报成「指令名不一致」）。
function cmdNamesFromTs(src, file) {
  const names = [...src.matchAll(/export\s+const\s+CMD_[A-Z0-9_]+\s*=\s*['"]([^'"]+)['"]/g)].map((m) => m[1])
  if (!names.length) throw new Error(`${file} 里没解析出任何 export const CMD_XXX = '...'`)
  return names.sort()
}
function cmdNamesFromPluginJson(src, file) {
  let json
  try {
    json = JSON.parse(src)
  } catch (err) {
    throw new Error(`${file} 不是合法 JSON：${err.message}`, { cause: err })
  }
  const feats = Array.isArray(json.features) ? json.features : []
  if (!feats.length) throw new Error(`${file} 里没有 features 数组`)
  const names = feats.flatMap((f) => (Array.isArray(f.cmds) ? f.cmds : []))
  if (!names.length) throw new Error(`${file} 里没有 feature 的任何 cmds`)
  return names
}
// 「commands.ts 的每个值都在 plugin.json 的 cmds 里」—— 子集判定，不是全集相等：
// plugin.json 允许有多条指令（同一功能的多个搜索词），设置页只引用其中一部分。
function cmdsSubset(tsSrc, tsFile, jsonSrc, jsonFile) {
  const wanted = cmdNamesFromTs(tsSrc, tsFile)
  const have = cmdNamesFromPluginJson(jsonSrc, jsonFile)
  const missing = [...new Set(wanted)].filter((n) => !have.includes(n))
  if (missing.length) {
    throw new Error(
      `设置页引用的指令名在 plugin.json 的 cmds 里不存在：${missing.map((m) => `「${m}」`).join('、')}`,
    )
  }
  return 'ok'
}

// 从 openAt 处的括号起取配平整段（字符串 / 行注释跳过），压掉空白便于比对
function balanced(src, openAt, file, marker) {
  const open = src[openAt]
  const close = open === '{' ? '}' : ']'
  let depth = 0
  let quote = ''
  for (let i = openAt; i < src.length; i++) {
    const ch = src[i]
    if (quote) {
      if (ch === '\\') { i++; continue }
      if (ch === quote) quote = ''
      continue
    }
    if (ch === "'" || ch === '"' || ch === '`') { quote = ch; continue }
    if (ch === '/' && src[i + 1] === '/') {
      const nl = src.indexOf('\n', i)
      if (nl < 0) break
      i = nl
      continue
    }
    if (ch === open) depth++
    else if (ch === close && --depth === 0) return src.slice(openAt, i + 1).replace(/\s+/g, '')
  }
  throw new Error(`${file} 里「${marker}」的括号没有配平`)
}

const CONSTANTS = 'public/preload/lib/constants.js'
const FLOATING_PAGE = 'public/floating-page.js'
const FLOATING_CSS = 'public/floating.css'
const FLOATING_BUBBLE_CSS = 'public/floating-bubble.css'
// 气泡的纯参数层（体积棘轮从渲染器拆出）：BUBBLE_FONT / THEMES / 单位除数注释都住在这里。
// 渲染器只 import 再导出，所以取数必须指向本文件，指回渲染器会让三条副本校验全部失效
const BUBBLE_METRICS = 'src/bubble/bubble-metrics.js'
const STORE = 'public/preload/lib/store.js'
// 台词池默认值 / 拖拽台词 / 气泡模型常量随「按压气泡」整块搬到 store-bubble.js（store.js 只是转出），
// 取数要指向真正声明它们的文件，指回 store.js 会读不到。
const STORE_BUBBLE = 'public/preload/lib/store-bubble.js'
const APP_VUE = 'src/App.vue'
// 吸附区宽度上下限随「挂件窗口」卡一起抽到了 WindowView（默认值仍在 App.vue：被 cfg 默认
// 值与 applyConfig 回填消费），所以这两项的抠取路径指向子组件
const WINDOW_VIEW = 'src/views/WindowView.vue'
// 缩放三常量（MIN_SCALE / MAX_SCALE / SCALE_STEPS）随档位换算整段沉到了
// src/composables/useWidgetScale.ts（P2 设置页去枢纽化），故抠取路径指向该文件；
// 宿主 constants.js 与浮动页 floating-page.js 两份副本不变
const USE_WIDGET_SCALE = 'src/composables/useWidgetScale.ts'
// dsh 一族的设置页常量随整套逻辑抽到了 useDsh composable（见 src/composables/useDsh.ts）。
// ⚠️ 常量会跟着所属代码段搬家：MAX_BATCH 已随 E3 隔离段进了 dsh/useDshIsolate.ts，
//    NEWEST_VERSION 仍在 useDsh.ts；DEFAULT_DSH_PORT 留 App.vue（cfg 初始化消费）。
//    搬走带跨文件副本常量的段时，务必同步改对应项的抠取路径，否则单测直接红。
const USE_DSH = 'src/composables/useDsh.ts'
// 「今日已赚」的时薪上限在宿主纯函数、设置页回填、设置页输入校验三处各有一份副本：
// 宿主 offwork.js（判定 / 文案都靠它）、App.vue（applyConfig 回填归一）、OffworkView.vue（输入校验）
const OFFWORK_JS = 'public/preload/lib/offwork.js'
const OFFWORK_VIEW = 'src/views/OffworkView.vue'
// 计时到点留言的上限副本随「到点提醒」控件一起从 App.vue 搬进了 NotifyView
// （设置页输入框 maxLength 在那边，父级不再下传）
const NOTIFY_VIEW = 'src/views/NotifyView.vue'
// 挂件待办编辑面板（改名输入框 + 提交截断的长度副本）已从 floating-page.js 抽出
const FLOATING_TODO_EDIT = 'public/floating-todo-edit.js'
// 专注会话文本截断副本（focus.js 刻意不引 constants，保留纯函数叶子）
const FOCUS_JS = 'public/preload/lib/focus.js'

// uTools 审核 1.16.0 的**安全不变量**（三条必须整改 / 建议整改的防回退断言）。
// 与上面那些「两处副本同值」不同：这里验的是「某段代码**允许/不允许**出现某种形态」，
// 不属于跨文件一致性，但同样只该靠构建期硬拦 —— 事后靠人回忆「上次是怎么收紧的」必漏。
// 返回 ok 或抛错；pick 直通原文，由各判定函数自己解析。
//
// 为什么放在 check-shared 而不是新开脚本：它已经在 `npm run build` 的 prebuild 与
// test/check-shared.test.mjs 里有执行与自检链路，新增一条判定不需要再铺一套入口；
// 而它本身就叫「校验」，拦回退正是它存在的意义。
const SETTINGS_JS = 'public/preload/lib/settings.js'
// openDir 已沉到 settings/open-dir.js（P1 宿主切面）：门禁跟着实现走
const OPEN_DIR_JS = 'public/preload/lib/settings/open-dir.js'
const DSH_EXPORT_JS = 'public/preload/lib/dsh-export.js'
const SECRET_VIEW_JS = 'public/preload/lib/secret-view.js'
const MEDIA_JS = 'public/preload/lib/media.js'
const SKINS_JS = 'public/preload/lib/skins.js'
// 门禁 1：导出落点只认一次性票。dsh-export.exportAll 的入参若再出现「直接读 opts.outPath 当路径用」
// 的形态（如 String(o.outPath)），任意写盘的洞就回来了
function dshExportNeedsTicket(src, file) {
  const at = src.indexOf('function exportAll(')
  if (at < 0) throw new Error(`${file} 里找不到 function exportAll(`)
  const body = src.slice(at, at + 4000)
  if (!/ticket\.consume\('dsh-export'/.test(body)) {
    throw new Error(`${file} 的 exportAll 没有经 ticket.consume('dsh-export', ...) 取落点 —— 又接受裸路径了`)
  }
  if (/String\(\s*o\.outPath\s*\)/.test(body)) {
    throw new Error(`${file} 的 exportAll 把 o.outPath 当路径用了 —— 落点必须只认票号`)
  }
  return 'ok'
}
// 门禁 2：openDir 只收枚举键。出现 path.resolve / path.join(o.key) 之类的「把入参拼成路径」即判红
function openDirTakesKeyOnly(src, file) {
  // 只认「方法 / 函数定义」行；允许行首任意缩进与可选 function 前缀
  // （装配层是两空格缩进的方法，域文件是顶层 `function openDir(`）
  const m = src.match(/(^|\n)\s*(?:function\s+)?openDir\(/)
  if (!m) throw new Error(`${file} 里找不到 openDir(`)
  const at = m.index + m[1].length
  // 方法体到下一个顶层方法（两个空格缩进 + 名字 + `(`）为止
  const rest = src.slice(at)
  const end = rest.search(/\n {2}[a-zA-Z_$][\w$]*\(/)
  const body = end < 0 ? rest : rest.slice(0, end)
  if (!/const dirs = \{/.test(body)) {
    throw new Error(`${file} 的 openDir 不再经 dirs 枚举表取目录 —— 入参可能又被当成路径了`)
  }
  if (/path\.(resolve|join|normalize)\(\s*key\b/.test(body)) {
    throw new Error(`${file} 的 openDir 把入参拼进了路径 —— 入参只能是枚举键`)
  }
  return 'ok'
}
// 门禁 3：getSecrets 不得把明文密钥回传给渲染层。secret-view 是唯一出口，
// 判定它里面不能出现 `password` / `apiKey` 这类的**直接透传**（`s.password` 这种取值）
function secretViewNoPlain(src, file) {
  // 允许出现字段名（它要判断有没有、取末四位），不允许「原样塞回返回对象」
  const bad = [
    /(\w+)\s*:\s*s\.(password|apiKey|token|pass)\b/,
    /(\w+)\s*:\s*sec\.(password|apiKey|token|pass)\b/,
  ]
  for (const re of bad) {
    const m = src.match(re)
    if (m) throw new Error(`${file} 里有明文透传：${m[0].trim()}`)
  }
  return 'ok'
}

// 门禁 4：素材导入只认一次性票。审核 1.16.0 点名的原案（mediaImport / importSkinFromPath
// 采信页面传来的 filePath）是最该防回退的一处，却反而没有闸门。判定两条底层导入函数：
// 必须经 ticket.consume('<用途>', ...) 取路径，且入参里不许再出现 `o.filePath` 一类的裸路径。
// 上层 settings.js 只做薄转交（参数名可以叫 filePath，但实参是票号），故只判底层。
// 例外的 data URL 入口（importBubbleFromData / importSkinFromData）不在此列：它们根本不收路径。
function mediaImportNeedsTicket(src, file) {
  const at = src.search(/(^|\n)function importFile\(/)
  if (at < 0) throw new Error(`${file} 里找不到 function importFile(`)
  const rest = src.slice(at + (src[at] === '\n' ? 1 : 0))
  const end = rest.search(/\nfunction\s/)
  const body = end < 0 ? rest : rest.slice(0, end)
  if (!/ticket\.consume\('media'/.test(body)) {
    throw new Error(`${file} 的 importFile 没有经 ticket.consume('media', ...) 取路径 —— 又采信页面传来的路径了`)
  }
  if (/\bo\.filePath\b/.test(body)) {
    throw new Error(`${file} 的 importFile 把 o.filePath 当路径用了 —— 路径必须只认票号`)
  }
  return 'ok'
}
function skinImportNeedsTicket(src, file) {
  const at = src.search(/(^|\n)function importSkinFromPath\(/)
  if (at < 0) throw new Error(`${file} 里找不到 function importSkinFromPath(`)
  const rest = src.slice(at + (src[at] === '\n' ? 1 : 0))
  const end = rest.search(/\nfunction\s/)
  const body = end < 0 ? rest : rest.slice(0, end)
  if (!/ticket\.consume\('skin'/.test(body)) {
    throw new Error(`${file} 的 importSkinFromPath 没有经 ticket.consume('skin', ...) 取路径 —— 又采信页面传来的路径了`)
  }
  // 形参第一位就必须是票号：别新增一个「文件路径」形参绕过票（tk 是票号，filePath 是 consume 结果）
  if (!/function importSkinFromPath\(\s*tk\b/.test(body.slice(0, 120))) {
    throw new Error(`${file} 的 importSkinFromPath 第一个形参不再是票号 —— 可能又接受裸路径了`)
  }
  return 'ok'
}

// profile 路径拼接、registry/prefix 进 fetch、IPC 外链入口的三个收敛面（2026-12-02 补）：
// 白名单是纯函数，单测只证明「函数有效」，证明不了「每个入口都还穿着它」。
// 这里按文件清单逐处核对，少一处就红 —— 防止下次改路径时顺手把 validProfile / safeWebUrl 抹掉。
const PROFILE_PATH_FILES = [
  'public/preload/lib/settings/dsh-patch.js',
  'public/preload/lib/dsh-backup.js',
  'public/preload/lib/dsh-dump.js',
  'public/preload/lib/diagnostics.js',
  'public/preload/lib/settings/market-compat.js',
  'public/preload/lib/settings/market-pnpm.js',
]
const REGISTRY_FETCH_FILES = [
  'public/preload/lib/dsh-host-compat.js',
  'public/preload/lib/dsh-market.js',
]
const PREFIX_URL_FILES = [
  'public/preload/lib/assets-packs.js',
  'public/preload/lib/skin-packs.js',
]
const IPC_URL_FILES = [
  'public/preload/lib/ipc.js',
]
function profilePathsUseWhitelist() {
  for (const rel of PROFILE_PATH_FILES) {
    if (!/validProfile\s*\(/.test(read(rel))) {
      throw new Error(`${rel} 的 profile 路径拼接点丢了 validProfile 白名单（路径穿越回归）`)
    }
  }
  return 'ok'
}
function registryFetchUsesWhitelist() {
  for (const rel of REGISTRY_FETCH_FILES) {
    if (!/safeWebUrl\s*\(\s*o\.registry\s*\)/.test(read(rel))) {
      throw new Error(`${rel} 的 registry 进 fetch 前丢了 safeWebUrl 白名单（任意 URL 请求回归）`)
    }
  }
  for (const rel of PREFIX_URL_FILES) {
    if (!/safeWebUrl\s*\(\s*prefix\s*\)/.test(read(rel))) {
      throw new Error(`${rel} 的自定义下载前缀进 fetch 前丢了 safeWebUrl 白名单`)
    }
  }
  // open-builtin / open-external 是两个独立入口：只数一处会漏掉「修一个忘一个」，
  // 所以要求两处都出现同一白名单调用，不靠行号或注释位置。
  for (const rel of IPC_URL_FILES) {
    const hits = (read(rel).match(/safeWebUrl\s*\(\s*data\s*&&\s*data\.url\s*\)/g) || []).length
    if (hits < 2) {
      throw new Error(`${rel} 的 open-builtin / open-external 两处外链入口没有都过 safeWebUrl 白名单（当前 ${hits} 处）`)
    }
  }
  return 'ok'
}

// 自检：安全不变量本身必须**真挂在 CHECKS 上**并能在真实文件上真跑通。
// 为什么需要这条：下面 7 个判定函数即使还在，只要有人把某条从 CHECKS 数组里删掉 / 注释掉 /
// 写错文件名，构建门禁就静默少一道 —— 单测只喂坏样本证明「函数本身有效」，证明不了「它还挂着」。
// 这里反过来：在真实仓库上逐条把判定函数真跑一遍（真读文件、真解析），任何一条抛错即判红；
// 「有没有挂在 CHECKS 上」由 test/check-shared.test.mjs 读本文件源码核对（见该测试）。
const SECURITY_GATES = [
  { fn: dshExportNeedsTicket, file: DSH_EXPORT_JS, label: 'dsh-export' },
  { fn: openDirTakesKeyOnly, file: OPEN_DIR_JS, label: 'settings.openDir' },
  { fn: secretViewNoPlain, file: SECRET_VIEW_JS, label: 'secret-view' },
  { fn: mediaImportNeedsTicket, file: MEDIA_JS, label: 'media.importFile' },
  { fn: skinImportNeedsTicket, file: SKINS_JS, label: 'skins.importSkinFromPath' },
  { fn: profilePathsUseWhitelist, file: PROFILE_PATH_FILES[0], label: 'profile-path-whitelist' },
  { fn: registryFetchUsesWhitelist, file: REGISTRY_FETCH_FILES[0], label: 'fetch-url-input-whitelist' },
]
function securityGatesWired(_src, _file) {
  const broken = []
  for (const g of SECURITY_GATES) {
    try {
      g.fn(read(g.file), g.file)
    } catch (err) {
      broken.push(`${g.label}：${err.message}`)
    }
  }
  if (broken.length) throw new Error(`真实仓库上有 ${broken.length} 条安全不变量不通过：\n    ` + broken.join('\n    '))
  return 'ok'
}

// 可被 CS_CHECKS 按名字调起的自定义判定。只放**单文件安全不变量**那几条 ——
// 自检必须能喂坏样本（把 `ticket.consume` 删掉 / 把 `const dirs = {` 改掉 / 塞回明文密钥 /
// 把票号换回 filePath），否则闸门「坏了也会绿」这件事永远暴露不出来。
const INJECTED = {
  dshExportNeedsTicket: (src, file) => dshExportNeedsTicket(src, file),
  openDirTakesKeyOnly: (src, file) => openDirTakesKeyOnly(src, file),
  secretViewNoPlain: (src, file) => secretViewNoPlain(src, file),
  mediaImportNeedsTicket: (src, file) => mediaImportNeedsTicket(src, file),
  skinImportNeedsTicket: (src, file) => skinImportNeedsTicket(src, file),
  profilePathsUseWhitelist: (src, file) => profilePathsUseWhitelist(src, file),
  registryFetchUsesWhitelist: (src, file) => registryFetchUsesWhitelist(src, file),
  securityGatesWired: (_src, _file) => securityGatesWired(_src, _file),
}
// 注入样本只服务于自检（test/check-shared.test.mjs），故 pick 只支持三种简单取法 + `raw`：
// raw 表示「原文直通」，供单文件不变量那种「由 compare 自己解析全文」的判定使用 ——
// 否则自定义 compare 拿不到整份源码，自检根本没法喂坏样本。
const PICK = { literal: jsLiteral, number: jsNumber, string: jsString, raw: () => (src) => src }
const CHECKS = process.env.CS_CHECKS
  ? JSON.parse(process.env.CS_CHECKS).map((c) => ({
      name: c.name,
      // CS_CHECKS 走 JSON 传不进函数，故自定义判定只给名字、从下面的 INJECTED 里取
      compare: c.compare ? INJECTED[c.compare] : undefined,
      parts: c.parts.map((p) => ({
        file: p.file,
        pick: PICK[p.pick](p.marker),
      })),
    }))
  : [
  {
    name: '峰谷时段表',
    parts: [
      { file: CONSTANTS, pick: jsLiteral('const PEAK_HOURS =') },
      { file: FLOATING_PAGE, pick: jsLiteral('var PEAK_HOURS =') },
    ],
  },
  {
    name: '币种前缀 MODEL_MONEY_PREFIX',
    parts: [
      { file: CONSTANTS, pick: jsLiteral('const MODEL_MONEY_PREFIX =') },
      { file: FLOATING_PAGE, pick: jsLiteral('var MODEL_MONEY_PREFIX =') },
    ],
  },
  {
    name: '低余额阈值 LOW_ALERT_BY_CURRENCY',
    parts: [
      { file: CONSTANTS, pick: jsLiteral('const LOW_ALERT_BY_CURRENCY =') },
      { file: APP_VUE, pick: jsLiteral('LOW_ALERT_DEFAULT') },
    ],
  },
  // 时薪上限：填入超过这个值一律视为非法（防误填，不参与任何折算）。
  // 三处任何一处漏改，都会出现「设置页能存、宿主却按非法丢弃」或反过来的静默不一致。
  {
    name: '时薪上限 WAGE_MAX',
    parts: [
      { file: OFFWORK_JS, pick: jsNumber('const WAGE_MAX') },
      { file: 'src/composables/useConfigApply.ts', pick: jsNumber('const OFFWORK_WAGE_MAX') },
      { file: OFFWORK_VIEW, pick: jsNumber('const WAGE_MAX') },
    ],
  },
  // 下班倒计时默认值（见 offworkDefaults 注释）。三处都改才算改：设置页归一、页面兜底、
  // 宿主/构建源任何一处漏改，都会让「新装 / 升级 / OffworkCore 加载失败」三种路径显示不同的默认上下班时间。
  {
    name: '下班倒计时默认值 OFFWORK_DEFAULTS',
    parts: [
      { file: 'public/preload/lib/offwork.js', pick: offworkDefaults('const DEFAULTS =') },
      { file: APP_VUE, pick: offworkDefaults('const OFFWORK_DEFAULTS =') },
      { file: FLOATING_PAGE, pick: offworkDefaults('var OFFWORK_DEFAULTS =') },
    ],
  },
  {
    name: '固定文案池默认值 QUOTE_TEXT_DEFAULT',
    parts: [
      { file: STORE_BUBBLE, pick: jsLiteral('const QUOTE_TEXT_DEFAULT =') },
      { file: FLOATING_PAGE, pick: jsLiteral('var QUOTES =') },
    ],
  },
  // 拖拽台词内置默认两份：宿主 store-bubble.js 的 DRAG_LINES_DEFAULT（清洗回默认用）与挂件页的
  // DRAG_LINES（浮动页没有 require，读不到宿主常量）。不一致会让「清空拖拽台词」后两边回默认不同。
  // 新卡自带的 bubbleDragLines 默认（BUBBLE_DRAG_LINES_DFT）同源同值，这里用同一份比对兜住。
  {
    name: '拖拽台词默认值 DRAG_LINES_DEFAULT',
    parts: [
      { file: STORE_BUBBLE, pick: jsLiteral('const DRAG_LINES_DEFAULT =') },
      { file: FLOATING_PAGE, pick: jsLiteral('var DRAG_LINES =') },
    ],
  },
  {
    name: '提醒文案模板 ALERTS_DEFAULT',
    parts: [
      { file: STORE, pick: jsLiteral('const ALERTS_DEFAULT =') },
      { file: FLOATING_PAGE, pick: jsLiteral('var ALERTS =') },
    ],
  },
  {
    name: '自定义单价默认值 TOKEN_PRICE_DEFAULT',
    parts: [
      { file: CONSTANTS, pick: jsLiteral('const TOKEN_PRICE_DEFAULT =') },
      { file: APP_VUE, pick: jsLiteral('const TOKEN_PRICE_DEFAULT =') },
    ],
  },
  {
    name: '窗口留白 WIN_PAD',
    parts: [
      { file: CONSTANTS, pick: jsNumber('const WIN_PAD') },
      { file: FLOATING_CSS, pick: cssPx('whale-pad') },
    ],
  },
  // 缩放范围与档位数有三份同值副本：宿主判定上下限/落库归一、挂件菜单滑块、设置页滑块与数字框。
  // 档位数 SCALE_STEPS 决定「整数档 ↔ 倍率」的换算（numToScale 的分母是 SCALE_STEPS - 1），
  // 三处必须同值，否则设置页数字框与滑块会映射到不同倍率（曾出现 20 档 vs 15 档并存）。
  {
    name: '缩放下限 MIN_SCALE',
    parts: [
      { file: CONSTANTS, pick: jsNumber('const MIN_SCALE') },
      { file: FLOATING_PAGE, pick: jsNumber('MIN_SCALE') },
      { file: USE_WIDGET_SCALE, pick: jsNumber('const MIN_SCALE') },
    ],
  },
  {
    name: '缩放上限 MAX_SCALE',
    parts: [
      { file: CONSTANTS, pick: jsNumber('const MAX_SCALE') },
      { file: FLOATING_PAGE, pick: jsNumber('MAX_SCALE') },
      { file: USE_WIDGET_SCALE, pick: jsNumber('const MAX_SCALE') },
    ],
  },
  {
    name: '大小档位数 SCALE_STEPS',
    parts: [
      { file: CONSTANTS, pick: jsNumber('const SCALE_STEPS') },
      { file: FLOATING_PAGE, pick: jsNumber('SCALE_STEPS') },
      { file: USE_WIDGET_SCALE, pick: jsNumber('const SCALE_STEPS') },
    ],
  },
  {
    name: '避让滚动条默认留白 SCROLL_GAP_DEFAULT',
    parts: [
      { file: STORE, pick: jsNumber('const SCROLL_GAP_DEFAULT') },
      { file: APP_VUE, pick: jsNumber('const SCROLL_GAP_DEFAULT') },
    ],
  },
  // 番茄循环默认值：长休时长（分钟）与每 N 轮进长休。宿主 constants.js 与设置页 App.vue 各一份，
  // 改一处忘另一处会出现「设置页默认值与宿主不一致」的静默错位
  {
    name: '番茄循环长休时长默认 TIMER_LONG_BREAK_DEFAULT',
    parts: [
      { file: CONSTANTS, pick: jsNumber('const TIMER_LONG_BREAK_DEFAULT') },
      { file: APP_VUE, pick: jsNumber('const TIMER_LONG_BREAK_DEFAULT') },
    ],
  },
  {
    name: '番茄循环每 N 轮长休默认 TIMER_LONG_EVERY_DEFAULT',
    parts: [
      { file: CONSTANTS, pick: jsNumber('const TIMER_LONG_EVERY_DEFAULT') },
      { file: APP_VUE, pick: jsNumber('const TIMER_LONG_EVERY_DEFAULT') },
    ],
  },
  // 快捷时长四档默认值：宿主 constants / 设置页 / 挂件页各一份数组副本。
  // 任一文件漏改，用户看到的默认 chips 就会和宿主归一化结果不一致
  {
    name: '快捷时长四档默认 TIMER_PRESETS_DEFAULT',
    parts: [
      { file: CONSTANTS, pick: jsLiteral('const TIMER_PRESETS_DEFAULT') },
      { file: APP_VUE, pick: jsLiteral('const TIMER_PRESETS_DEFAULT') },
      { file: FLOATING_PAGE, pick: jsLiteral('var TIMER_PRESETS_DEFAULT') },
    ],
  },
  // 吸附区宽度（可用区宽/高的百分比）范围与默认值：宿主 store.js 与设置页各一份，
  // 设置页那份同时用在滑块上下限（:min / :max）上，改一处忘另一处会出现
  // 「滑块拖得到、宿主被 clamp」这类静默不一致
  {
    name: '吸附区宽度下限 SNAP_RATIO_MIN',
    parts: [
      { file: STORE, pick: jsNumber('const SNAP_RATIO_MIN') },
      { file: WINDOW_VIEW, pick: jsNumber('const SNAP_RATIO_MIN') },
    ],
  },
  {
    name: '吸附区宽度上限 SNAP_RATIO_MAX',
    parts: [
      { file: STORE, pick: jsNumber('const SNAP_RATIO_MAX') },
      { file: WINDOW_VIEW, pick: jsNumber('const SNAP_RATIO_MAX') },
    ],
  },
  {
    name: '吸附区宽度默认值 SNAP_RATIO_DEFAULT',
    parts: [
      { file: STORE, pick: jsNumber('const SNAP_RATIO_DEFAULT') },
      { file: APP_VUE, pick: jsNumber('const SNAP_RATIO_DEFAULT') },
    ],
  },
  // 随包内置形象清单（挂件页对象 / 宿主数组 / 设置页数组）三份同值。v1.7.x 起随包只留
  // DEFAULT_SKIN 一张，所以这里实际只比对「一个 id」—— 但保留比对结构，将来再加随包形象时
  // 仍能兜住「加一处忘另一处」。
  {
    name: '随包内置形象清单 BUILTIN_SKINS',
    parts: [
      { file: FLOATING_PAGE, pick: skinIdsFromObject('var BUILTIN_SKINS =') },
      { file: STORE, pick: skinIdsFromArray('const BUILTIN_SKINS =') },
      { file: APP_VUE, pick: skinIdsFromArray('const BUILTIN_SKINS =') },
    ],
  },
  // 历史内置形象 id 全集（13 张原始清单）：宿主 store.js 用它做老用户兼容（normSkin 原样
  // 保留已移出包的值），设置页用它把老配置里的值也算合法，避免升级后形象被打回默认。
  // 两处同值，改一处忘另一处会出现「宿主认、设置页不认」的静默不一致。
  {
    name: '历史内置形象清单 LEGACY_BUILTIN_SKINS',
    parts: [
      { file: STORE, pick: skinIdsFromArray('const LEGACY_BUILTIN_SKINS =') },
      { file: APP_VUE, pick: skinIdsFromArray('const LEGACY_BUILTIN_SKINS =') },
    ],
  },
  // 可下载形象清单（v1.8.0 起精简为 1 张）：曾有一份设置页字面量副本（`{ id, size }` 数组）
  // 与宿主 constants 的 SKIN_PACK_SKINS 同值比对。合并后的「形象」卡整组改由宿主
  // listSkinPacks() 的运行时清单渲染，设置页那份副本已删，故这条比对不再需要 ——
  // 宿主 constants.js 的 SKIN_PACK_SKINS 是唯一真源（决定下载落盘时的 id 校验）。
  {
    name: '默认形象 DEFAULT_SKIN',
    parts: [
      { file: FLOATING_PAGE, pick: jsString('var DEFAULT_SKIN') },
      { file: STORE, pick: jsString('const DEFAULT_SKIN') },
      { file: APP_VUE, pick: jsString('const DEFAULT_SKIN') },
    ],
  },
  // 「按模型覆盖」的条目数上限：宿主 constants 与设置页各一份，改一处忘另一处会出现
  // 「设置页能加、宿主被截断」这类静默不一致
  {
    name: '按模型覆盖上限 TOKEN_PRICE_MODELS_MAX',
    parts: [
      { file: CONSTANTS, pick: jsNumber('const TOKEN_PRICE_MODELS_MAX') },
      { file: APP_VUE, pick: jsNumber('const PRICE_MODEL_MAX') },
    ],
  },
  {
    name: '账本历史保留天数 HISTORY_KEEP',
    parts: [
      { file: STORE, pick: historyKeepFromConstants },
      { file: APP_VUE, pick: historyKeepFromObject('const HISTORY_KEEP =') },
    ],
  },
  {
    name: '内置音效文件 SOUND_FILES',
    parts: [
      { file: FLOATING_PAGE, pick: whaleMp3Paths('var SOUND_FILES') },
      { file: APP_VUE, pick: whaleMp3Paths('const BUILTIN_SOUND_FILES') },
    ],
  },
  // 音效实播槽位清单：宿主 sounds.js 的 PLAY_ROLES 决定「能往哪几个槽位写文件、哪些槽位参与播放」，
  // 设置页 SOUND_ROLES 决定「界面列出哪几个槽位可导入」。改一处忘另一处会出现
  // 「界面能导入、宿主不认这个 role」或「宿主能播、界面没入口」的静默割裂（见 soundRoleList 注释）。
  {
    name: '音效实播槽位清单 SOUND_ROLES',
    parts: [
      { file: 'public/preload/lib/sounds.js', pick: soundRoleList('const PLAY_ROLES') },
      { file: 'src/composables/useSounds.ts', pick: soundRoleList('const SOUND_ROLES') },
    ],
  },
  // 一键隔离的单次写入上限：宿主 dsh-isolate.js 拿它做准入判断（超限直接拒绝），
  // 设置页拿它做勾选量的提前拦截。两边不一致会出现「界面放行、宿主拒绝」的割裂，
  // 或更糟的「界面拦下了宿主其实能写的条数」。
  {
    name: '一键隔离写入上限 MAX_BATCH',
    parts: [
      { file: 'public/preload/lib/dsh-isolate.js', pick: jsNumber('const MAX_BATCH') },
      { file: 'src/composables/dsh/useDshIsolate.ts', pick: jsNumber('const DSH_ISOLATE_MAX_BATCH') },
    ],
  },
  // 「最新（含测试版）」哨兵值：宿主 constants.js 与设置页各一份 ——
  // 设置页要按它算「更新会装到哪个版本」的提示文案（含下拉选项的 value），宿主拿它决定实际装什么。
  // 字面量写错会出现「选得到、装不到」或「提示说要装 X、实际装了 Y」这类静默不一致。
  // 版本比较口径（isNewer / dshVerNewer）是表达式、没法在这里比对，改一处务必同步另一处。
  {
    name: '最新版哨兵值 NEWEST_VERSION',
    parts: [
      { file: CONSTANTS, pick: jsString('const NEWEST_VERSION') },
      { file: USE_DSH, pick: jsString('const NEWEST_VERSION') },
    ],
  },
  // dsh Web UI 的默认监听端口：宿主 constants.js 与设置页各一份 ——
  // 设置页拿它当输入框的默认值与非法值兜底，宿主拿它决定 spawn dsh 时 `--port` 的默认值。
  // 写错会出现「界面显示 3080、实际监听别的端口」这类静默不一致（诊断卡的目标端口也跟着错）。
  // 挂件页还有第三份：状态行取快照的 s.port，只在快照缺 port 时回落到这个字面量 ——
  // 它是条兜底路径，正常拿不到快照里没有 port，正因如此漏了就很难被人工发现，必须一起纳入校验。
  {
    name: 'dsh 默认端口 DSH_PORT_DEFAULT',
    parts: [
      { file: CONSTANTS, pick: jsNumber('const DSH_PORT_DEFAULT') },
      { file: APP_VUE, pick: jsNumber('const DEFAULT_DSH_PORT') },
      { file: FLOATING_PAGE, pick: jsFallbackNumber('var port') },
    ],
  },
  // 气泡字号基准：CSS 的四条 font-size 是未缩小时默认值，bubble-metrics.js 的 BUBBLE_FONT 是
  // 超框缩小时的基准。两边不等会让「内容超框」前后字号跳变。
  {
    name: '气泡字号基准 BUBBLE_FONT',
    parts: [
      { file: BUBBLE_METRICS, pick: bubbleFontFromJs('export const BUBBLE_FONT =') },
      { file: FLOATING_BUBBLE_CSS, pick: bubbleFontFromCss },
    ],
  },
  // 气泡配色默认主题：bubble-metrics.js 的 THEMES.default（会写入）与 CSS 的 var(--dshwv-xxx, #兜底)
  // （首帧兜底）必须一致，否则主题应用前后的颜色不同。
  {
    name: '气泡默认配色 THEMES.default',
    parts: [
      { file: BUBBLE_METRICS, pick: themeDefaultFromJs('export const THEMES =') },
      { file: FLOATING_BUBBLE_CSS, pick: themeDefaultFromCss },
    ],
  },
  // 气泡字号单位 u 的除数：CSS 的 --dshw-u 定义 vs bubble-metrics.js 里 BUBBLE_FONT 上方的注释。
  // 除数改动而不动另一边会让字号基准整体错位且无任何报错。
  {
    name: '气泡字号单位除数 --dshw-u',
    parts: [
      { file: FLOATING_BUBBLE_CSS, pick: uDivisorFromCss },
      { file: BUBBLE_METRICS, pick: uDivisorFromJsComment('export const BUBBLE_FONT =') },
    ],
  },
  // 到点留言长度上限三处副本：宿主 constants（清洗用）、挂件页（菜单输入框取用）、
  // 设置页（输入框 maxLength，控件在 NotifyView）。改一处忘另一处会出现「界面能敲进去、宿主悄悄截掉」。
  {
    name: '到点留言长度上限 TIMER_NOTE_MAX',
    parts: [
      { file: CONSTANTS, pick: jsNumber('const TIMER_NOTE_MAX') },
      { file: FLOATING_PAGE, pick: jsNumber('var TIMER_NOTE_MAX') },
      { file: NOTIFY_VIEW, pick: jsNumber('const TIMER_NOTE_MAX') },
    ],
  },
  // 待办单条字数上限四处副本：宿主 constants（清洗截断）、挂件页添加框、挂件页改名面板、
  // 专注会话文本（focus.js）。改一处忘另一处会「界面能敲进去、宿主悄悄截掉」，或专注明细里
  // 标题被截得比待办本身还短。
  {
    name: '待办字数上限 TODO_TEXT_MAX',
    parts: [
      { file: CONSTANTS, pick: jsNumber('const TODO_TEXT_MAX') },
      { file: FLOATING_PAGE, pick: jsNumber('todoAddInput.maxLength') },
      { file: FLOATING_TODO_EDIT, pick: jsNumber('nameInput.maxLength') },
      { file: FOCUS_JS, pick: jsNumber('const SESSION_TEXT_MAX') },
    ],
  },
  // FOCUS_STATS_DAYS / FOCUS_KEEP_DAYS 的校验已于 v1.16 移除：专注统计层（柱图、明细、
  // 保留天数说明）整层下线，设置页已无 STAT_DAYS / KEEP_DAYS 副本，宿主 constants 里的
  // 两个常量仍留给 focus.js 裁剪用，不再有跨文件一致性可言
  // 共享角色清单（36 张）：宿主 constants.js 的 SHARED_SKIN_PACK_SKINS（对象数组，含 sha256）
  // 与设置页字面量副本（`{ id, name }` 数组）同值。两边不一致会出现「设置页列了这张、宿主下不下来」
  // 或「下载成功但设置页认不出是哪个已装」。
  {
    name: '共享角色清单 SHARED_SKIN_PACK_SKINS',
    parts: [
      { file: CONSTANTS, pick: sharedSkinIds('const SHARED_SKIN_PACK_SKINS =') },
      { file: APP_VUE, pick: sharedSkinIds('const SHARED_SKIN_PACK_SKINS =') },
    ],
  },
  // 配置存储键（首帧深浅色预涂用）：index.html 的内联预涂脚本同步读 dbStorage 拿 uiMode，
  // 跑在 bundle 之前、拿不到 constants，键名只能是裸字面量。constants 的 K.config 改了这里不跟，
  // 预涂读空对象、深浅回退 auto 判定 —— 不报错但首帧主题错，正是这类门禁要拦的静默不一致。
  {
    name: '配置存储键 K.config',
    parts: [
      // K 是冒号形态的对象字面量，jsString（要求 `= '...'`）用不上，就地抠值。
      // constants.js 里 `config:` 只此一处（grep 证实），带词界防将来撞上别的 XxxConfig
      { file: CONSTANTS, pick: (src, file) => {
        const m = src.match(/\bconfig\s*:\s*'([^']+)'/)
        if (!m) throw new Error(`${file} 里找不到 config: '...'`)
        return m[1]
      } },
      { file: 'index.html', pick: (src, file) => {
        const m = src.match(/dbStorage\.getItem\('([^']+)'\)/)
        if (!m) throw new Error(`${file} 里找不到 dbStorage.getItem('...') 预涂读取`)
        return m[1]
      } },
    ],
  },
  // uTools 功能指令名：设置页的「复制指令名 / 新增快捷键」用 constants/commands.ts 的值，
  // 而全局快捷键真正绑定的是 plugin.json 的 cmds。两者漂移 = 用户绑到一个不存在的指令，
  // 无报错、无反应。子集判定（commands.ts ⊆ cmds）由 compare 自己实现；此处两侧的 pick
  // 都需要读原始全文（TS 用正则抽常量、JSON 用 JSON.parse），故 pick 直通、不用 all。
  {
    name: '功能指令名 commands.ts ⊆ plugin.json 的 cmds',
    parts: [
      { file: 'src/constants/commands.ts', pick: (src) => src },
      { file: 'public/plugin.json', pick: (src) => src },
    ],
    compare: cmdsSubset,
  },
  // ── 安全不变量（uTools 审核 1.16.0 防回退，见上方各判定函数的注释）──
  // 这三条不是「两边同值」，而是「单文件里不许出现某种形态」，故用 compare 单边判定、
  // 第二个 part 只作占位（compare 只读第一个）—— 结构上沿用同一套循环，不另开分支
  {
    name: '安全不变量：dsh 导出落点只认一次性票',
    parts: [
      { file: DSH_EXPORT_JS, pick: (src) => src },
      { file: DSH_EXPORT_JS, pick: (src) => src },
    ],
    compare: (src, file) => dshExportNeedsTicket(src, file),
  },
  {
    name: '安全不变量：openDir 只收枚举键',
    parts: [
      { file: OPEN_DIR_JS, pick: (src) => src },
      { file: OPEN_DIR_JS, pick: (src) => src },
    ],
    compare: (src, file) => openDirTakesKeyOnly(src, file),
  },
  {
    name: '安全不变量：getSecrets 不返回明文密钥',
    parts: [
      { file: SECRET_VIEW_JS, pick: (src) => src },
      { file: SECRET_VIEW_JS, pick: (src) => src },
    ],
    compare: (src, file) => secretViewNoPlain(src, file),
  },
  {
    name: '安全不变量：素材导入只认一次性票（媒体）',
    parts: [
      { file: MEDIA_JS, pick: (src) => src },
      { file: MEDIA_JS, pick: (src) => src },
    ],
    compare: (src, file) => mediaImportNeedsTicket(src, file),
  },
  {
    name: '安全不变量：素材导入只认一次性票（形象）',
    parts: [
      { file: SKINS_JS, pick: (src) => src },
      { file: SKINS_JS, pick: (src) => src },
    ],
    compare: (src, file) => skinImportNeedsTicket(src, file),
  },
  {
    name: '安全不变量：profile 路径拼接点全过白名单',
    parts: [
      { file: PROFILE_PATH_FILES[0], pick: (src) => src },
      { file: PROFILE_PATH_FILES[0], pick: (src) => src },
    ],
    compare: (src, file) => profilePathsUseWhitelist(src, file),
  },
  {
    name: '安全不变量：页面 URL 入参进 fetch / 外链全过白名单',
    parts: [
      { file: REGISTRY_FETCH_FILES[0], pick: (src) => src },
      { file: REGISTRY_FETCH_FILES[0], pick: (src) => src },
    ],
    compare: (src, file) => registryFetchUsesWhitelist(src, file),
  },
  {
    // 上面 7 条「还挂着且真能跑」的自检：真实仓库上逐条跑判定函数，任何一条抛错即判红。
    // 单测（test/check-shared.test.mjs）另核「SECURITY_GATES 里的每条都出现在了 CHECKS 里」。
    name: '安全不变量：7 条闸门在真实仓库上全通过',
    parts: [
      { file: SETTINGS_JS, pick: (src) => src },
      { file: SETTINGS_JS, pick: (src) => src },
    ],
    compare: (src, file) => securityGatesWired(src, file),
  },
]

let bad = 0
for (const c of CHECKS) {
  const vals = c.parts.map((p) => {
    try {
      return { file: p.file, v: p.pick(read(p.file), p.file), part: p }
    } catch (err) {
      // ⚠️ 读失败必须**独立计为坏**，不能混进下面那套「取值是否全等」的比较：
      //    两侧都读失败时错误串完全相同，`new Set(...).size === 1` 会把它判成「一致」，
      //    构建门禁就被绕过了（marker 写错 → 两处都抛同一条 → 静默放行）。
      return { file: p.file, v: null, err: err.message, part: p }
    }
  })
  const failed = vals.filter((x) => x.err)
  if (failed.length) {
    bad++
    console.error(`[check-shared] ${c.name} 读取失败：`)
    for (const x of failed) console.error(`  ${x.file}\n    读取失败：${x.err}`)
    continue
  }
  // 自定义比较器（如子集判定）：pick 返回原始文本，由 compare 自行解析并判定
  if (c.compare) {
    try {
      c.compare(vals[0].v, vals[0].file, vals[1].v, vals[1].file)
      console.log(`[check-shared] ${c.name} 一致`)
    } catch (err) {
      bad++
      console.error(`[check-shared] ${c.name} 不一致：`)
      console.error(`  ${err.message}`)
    }
    continue
  }
  if (new Set(vals.map((x) => x.v)).size === 1) {
    console.log(`[check-shared] ${c.name} 一致`)
    continue
  }
  bad++
  console.error(`[check-shared] ${c.name} 不一致：`)
  for (const x of vals) console.error(`  ${x.file}\n    ${x.v}`)
}

if (bad) {
  console.error(`[check-shared] ${bad} 处副本不一致，请同步后再构建`)
  process.exit(1)
}
console.log('[check-shared] 全部副本一致')

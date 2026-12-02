// public/preload/lib/dsh-market-pure.js
/*
 * dsh 插件市场的**纯函数**部分（CommonJS，零依赖叶子）。
 *
 * 为什么单独成文件（v1.19.0，uTools 审核 1.18.0 建议整改第 1 条）：
 * 审核指出「市场目录归一与筛选这类纯逻辑写在 preload 里」既让 preload 越滚越大，
 * 也让渲染层失去独立校验的能力。这一段确实是纯计算 —— 目录条目归一、筛选排序、
 * 已装匹配、版本比对、install spec 解析 —— 一行 fs / fetch / utools 都没有，
 * 拆出来后可以零桩单测（test/dsh-market-pure.test.mjs），dsh-market.js 只留抓取与缓存。
 *
 * ⚠️ 本文件**不得** require 任何东西（连 log 都不要）：它是叶子，任何依赖都会把
 *    「纯函数可无桩测试」这条唯一的价值弄丢。
 */
// ── 日志钩子（保持本模块零依赖）──
// 目录里有坏条目该留痕（否则用户只看到「少了几条」），但本模块不许 require log
// （一旦 require 就不再是叶子，无桩单测的价值也就没了）。改为由主模块加载时注入
// setLog()；未注入时静默 —— 纯函数单测本来也不该产生日志。
let warn = function () {}
function setLog(fn) { warn = typeof fn === 'function' ? fn : function () {} }
// 源码页链接推导钩子（同上：零依赖 + 主模块注入）。默认返回空串
let sourceWebOf = function () { return '' }
function setSourceWeb(fn) { sourceWebOf = typeof fn === 'function' ? fn : function () { return '' } }
// ── 纯函数：安装 spec 解析 ──

// 目录的 install 字段是 `dsh plugin --profile <p> add <spec>` 形式的完整命令。
// 本函数只负责把末尾的 <spec> 剥出来、去掉 shell 引号 —— **不做安全性判断**
// （白名单在 dsh.js 的 validPkgSpec，那边才是进命令行的关口）。
// 为什么不直接用 npm 字段拼：npm 为 null 的条目（近半数）根本没有 npm 名可拼。
// install 是目录作者写的原话，且实测与 npm 字段零冲突，用它更忠实。
function parseInstallSpec(install) {
  const s = String(install == null ? '' : install).trim()
  if (!s) return ''
  // 取最后一个空白分隔的片段（spec 本身不含空格；带空格的都是非法串，会被白名单挡下）
  const parts = s.split(/\s+/)
  let spec = parts[parts.length - 1] || ''
  // 裸 spec 会带 shell 引号：`"https://…/x.tgz"` / `'…'`。引号是 shell 层的，必须剥掉，
  // 否则传给 npm 的是一段带引号的地址，会 404
  if (spec.length >= 2) {
    const a = spec.charAt(0)
    const b = spec.charAt(spec.length - 1)
    if ((a === '"' && b === '"') || (a === "'" && b === "'")) spec = spec.slice(1, -1)
  }
  return spec.trim()
}

// 判定 spec 类型。三种：npm 包名 / github / tarball。
//   · npm      —— 常规包名，npm 与 pnpm 都能直接装（`@scope/name` 也算）
//   · github   —— `github:owner/repo`，靠 prepare 脚本构建，pnpm 需 allowBuilds 放行
//   · tarball  —— 远端 .tgz 地址，同样可能需要构建（GitHub Releases 的包多数是预构建的，
//                 但 pnpm 仍会对带 prepare 的包拦构建，所以同归「需构建」一档更保守）
//   · ''       —— 认不出来（目录给的是我们没见过的形态），界面按「不支持」处理并禁用按钮
//
// ⚠️ 为什么不把 tarball 与 github 分开处理：两者在「pnpm 构建拦截」这件事上表现一致，
//    分开只是让界面多一种文案，而处置动作（加 allowBuilds 再重试）完全相同。
function specKindOf(spec) {
  const s = String(spec || '').trim()
  if (!s) return ''
  if (/^github:/i.test(s)) return 'github'
  if (/^https?:\/\//i.test(s)) return 'tarball'
  if (/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(s)) return 'npm'
  return ''
}

// 该 spec 是否「需要构建才能用」—— 只有 github / tarball 会走 prepare 脚本。
// 界面据此提前说明「可能要先允许构建」，而不是等它失败一次才解释。
function specNeedsBuild(kind) {
  return kind === 'github' || kind === 'tarball'
}

// 外链判定与「源码」入口的推导在 market-link.js（纯函数叶子，单独成文件是为了不撑大本模块的棘轮基线）

// ── 纯函数：归一 ──

// 把一条原始插件条目归一成界面要用的形状。坏条目返回 null（调用方过滤掉）。
//
// 刻意**不做**「猜字段」的兜底：目录是我们唯一的数据源，字段名变了应该表现为
// 「条目被丢掉」并可被日志看到，而不是靠猜把错误的值填进界面。
function normPlugin(raw) {
  const p = raw && typeof raw === 'object' ? raw : {}
  const name = String(p.name == null ? '' : p.name).trim()
  if (!name) return null
  const d = p.description && typeof p.description === 'object' ? p.description : {}
  const npm = String(p.npm == null ? '' : p.npm).trim()
  const install = String(p.install == null ? '' : p.install).trim()
  // 安装以目录给的 install 为准（详见文件头注释）。spec 为空或形态不认得时
  // specKind 也是 ''，界面由此禁用按钮 —— 而不是拿 npm 字段硬拼一个可能错的 spec
  const spec = parseInstallSpec(install)
  const specKind = specKindOf(spec)
  return {
    name: name,
    owner: String(p.owner == null ? '' : p.owner).trim(),
    // 条目名可能带 `#子包` 后缀（实测 `dsh-gungnir#dsh-plugin`，共 443 条），
    // 而 install 的 spec 是干净的 —— 展示用 name，安装一律用 spec
    url: String(p.url == null ? '' : p.url).trim(),
    page: String(p.page == null ? '' : p.page).trim(),
    category: String(p.category == null ? '' : p.category).trim(),
    descZh: String(d.zh == null ? '' : d.zh).trim(),
    descEn: String(d.en == null ? '' : d.en).trim(),
    npm: npm,
    version: String(p.version == null ? '' : p.version).trim(),
    stars: Number.isFinite(Number(p.stars)) ? Number(p.stars) : 0,
    downloads: Number.isFinite(Number(p.downloads)) ? Number(p.downloads) : 0,
    install: install,
    added: String(p.added == null ? '' : p.added).trim(),
    screenshots: Array.isArray(p.screenshots) ? p.screenshots.filter((s) => typeof s === 'string') : [],
    // ⚠️ 安装能力三件套（取代旧的 `installable: !!npm`）：
    //   · spec      —— 真正要交给安装命令的串（github:owner/repo 或 https://…/x.tgz 或裸包名）
    //   · specKind  —— 'npm' / 'github' / 'tarball' / ''（认不出来）
    //   · needsBuild—— github / tarball 靠 prepare 脚本构建，pnpm 会先拦一次
    // 旧实现只看 npm 字段，等于把 48.6% 的目录判成「装不了」并禁用按钮 —— 实测那 2033 条
    // 只是换了个 spec 形态，pnpm 原生支持。按钮该给，只是要提前说明「需构建」
    spec: spec,
    // sourceWeb（源码页链接）刻意不用数据字段：它要经过 market-link 的白名单推导，
    // 而本模块必须零依赖。改为在读取时才求值的 getter —— 由主模块注入推导函数
    // （见 dsh-market.js 的 setSourceWeb）。未注入时返回 ''，界面按空处理。
    get sourceWeb() { return sourceWebOf(spec) },
    specKind: specKind,
    needsBuild: specNeedsBuild(specKind),
    // 「源码」入口：目录没写 page/url 的条目靠它给一个可读仓库的地址（空串 = 不渲染）
  }
}

// 归一整份目录。返回 { ok, plugins, categories, updated, count, error? }
// 容错口径：plugins 不是数组 / 为空 → ok:false（不能把「空目录」当成「没有插件」展示，
// 那会让用户以为市场是空的）
function normCatalog(raw) {
  const r = raw && typeof raw === 'object' ? raw : null
  if (!r) return { ok: false, error: '目录内容不是对象', plugins: [], categories: {} }
  const list = Array.isArray(r.plugins) ? r.plugins : null
  if (!list) return { ok: false, error: '目录里没有 plugins 数组', plugins: [], categories: {} }
  const plugins = []
  let dropped = 0
  for (let i = 0; i < list.length; i++) {
    const it = normPlugin(list[i])
    if (it) plugins.push(it)
    else dropped++
  }
  if (!plugins.length) return { ok: false, error: '目录里没有可用的插件条目', plugins: [], categories: {} }
  if (dropped) warn('目录里有条目缺 name，已跳过', String(dropped))

  // categories 保留中英双语与**出现顺序**（目录自己排的序比我们重排更合理）
  const cats = {}
  const src = r.categories && typeof r.categories === 'object' ? r.categories : {}
  for (const k of Object.keys(src)) {
    const c = src[k] && typeof src[k] === 'object' ? src[k] : {}
    cats[k] = { en: String(c.en == null ? '' : c.en).trim(), zh: String(c.zh == null ? '' : c.zh).trim() }
  }
  // 目录没给的分类（条目里出现了但 categories 里没有）也要能选，否则那些条目筛不到
  for (let i = 0; i < plugins.length; i++) {
    const k = plugins[i].category
    if (k && !cats[k]) cats[k] = { en: '', zh: '' }
  }
  return {
    ok: true,
    plugins: plugins,
    categories: cats,
    updated: String(r.updated == null ? '' : r.updated).trim(),
    count: plugins.length,
  }
}

// ── 纯函数：筛选与排序 ──

// 排序轴。目录自带 stars / downloads / added 三个可比值，界面用哪个由用户定。
//
// ⚠️ 每个轴都是**升序**原语（数值用 a-b、文本用 a.localeCompare(b)），方向交给 SORTS_DESC；
//    早先各轴自己写死成降序，界面就没法做「再点一次反向」—— 反向只能靠前端再排一遍。
const SORTS = {
  stars: (a, b) => a.stars - b.stars,
  downloads: (a, b) => a.downloads - b.downloads,
  // added / updated 都是 YYYY-MM-DD，字符串比较即时间比较（同格式下无需转日期）
  added: (a, b) => String(a.added).localeCompare(String(b.added)),
  name: (a, b) => a.name.localeCompare(b.name),
}
// 默认方向：数值 / 日期给人的直觉是「大的在前」，名称则是「A 在前」。
// ⚠️ 放在表里而不是散在界面：界面只要写 `sort: 'name', desc: false` 就能表达「名称升序」，
//    不必为「默认降序」这条规则在前端再维护一份 sort → desc 的映射（两处必然漂移）。
const SORTS_DESC = { stars: true, downloads: true, added: true, name: false }

// 关键词匹配：名字 / 所有者 / 双语描述里任意命中即可。
//   · 空格分词 → **与**关系（每段都要命中），搜 `dsh usage` 能出 `dsh-usage`
//   · `-词` → 排除（不得命中）
//   · 只有排除词（如 `-plugin`）也成立：此时没有正向条件，等于「全目录减去命中的」
// 大小写不敏感 —— 用户在搜索框里不会关心 `dsh-usage` 的大小写。
function matchKeyword(p, kw) {
  const q = String(kw || '').trim().toLowerCase()
  if (!q) return true
  const hay = (p.name + ' ' + p.owner + ' ' + p.descZh + ' ' + p.descEn).toLowerCase()
  const parts = q.split(/\s+/)
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (!part) continue
    if (part.charAt(0) === '-') {
      const ex = part.slice(1)
      // ⚠️ 光一个 `-` 不算排除词（用户可能只是想打个连字符）：跳过，否则会把整份目录清空
      if (ex && hay.indexOf(ex) >= 0) return false
      continue
    }
    if (hay.indexOf(part) < 0) return false
  }
  return true
}

// filterPlugins(list, opts) → 过滤 + 排序后的数组（不改原数组）
//   opts = { keyword?, category?, state?: 'all'|'installed'|'notInstalled', sort?, desc?, installed? }
//
// ⚠️ 排序放在过滤之后而不是之前：过滤是 O(n) 一遍，排序是 O(n log n)；
// 而「未安装」这类过滤常常能砍掉大半（实测 4183 条里已装的通常是个位数），
// 先筛后排总代价更低。
function filterPlugins(list, opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  const arr = Array.isArray(list) ? list : []
  const installed = o.installed && typeof o.installed === 'object' ? o.installed : null
  const state = o.state === 'installed' || o.state === 'notInstalled' ? o.state : 'all'
  const cat = String(o.category || '').trim()
  const out = []
  for (let i = 0; i < arr.length; i++) {
    const p = arr[i]
    if (cat && p.category !== cat) continue
    if (!matchKeyword(p, o.keyword)) continue
    if (state !== 'all') {
      // 拿不到已装状态（没读过 profile）时**不冒充**未安装：宁可全都显示，
      // 也不把已装的插件标成「未安装」骗用户去点安装
      if (!installed) continue
      const has = !!installed[p.npm]
      if (state === 'installed' && !has) continue
      if (state === 'notInstalled' && has) continue
    }
    out.push(p)
  }
  const key = SORTS[o.sort] ? o.sort : 'downloads'
  // ⚠️ 方向：`desc` 没给（undefined）才用该轴的默认方向；显式传 false 得尊重，
  //    否则界面永远无法表达「名称倒序 / 下载量升序」——`o.desc || SORTS_DESC[key]`
  //    会把用户选的 false 顶掉（`false || true` → `true`），是个很容易写错的坑。
  const desc = typeof o.desc === 'boolean' ? o.desc : SORTS_DESC[key]
  const cmp = SORTS[key]
  out.sort(desc ? (a, b) => -cmp(a, b) : cmp)
  return out
}

// ── 纯函数：已装状态 ──
// 从 profile 的 package.json 依赖 + 用户层 patch 条目算出「这个 npm 包现在是什么状态」。
// 返回 { [npmName]: { inDeps: bool, depVersion: string, inPatch: bool, disabled: bool } }
//
// ⚠️ 两个来源说的是两件事，不能只看一个：
//   · package.json 的 dependencies  —— 包**装没装**（npm 层面）
//   · cordis.patch.yml               —— 条目**开关**（dsh 层面）
// 一个包可能装了但被 disabled（用户主动关的），也可能在 patch 里但没装（写了不存在的 id）。
// 界面要能区分，所以这里两个都读出来。
function installedMap(deps, patchItems) {
  const out = {}
  const d = deps && typeof deps === 'object' ? deps : {}
  for (const name of Object.keys(d)) {
    const n = String(name).trim()
    if (!n) continue
    out[n] = { inDeps: true, depVersion: String(d[name] == null ? '' : d[name]), inPatch: false, disabled: false }
  }
  const items = Array.isArray(patchItems) ? patchItems : []
  for (let i = 0; i < items.length; i++) {
    const it = items[i] && typeof items[i] === 'object' ? items[i] : {}
    const id = String(it.id == null ? '' : it.id).trim()
    if (!id) continue
    // patch 里的 id 可能是**条目名**（dsh-gungnir）而不是 npm 包名
    // （@scope/dsh-gungnir 这种带作用域的写法）。这里按「已知的 npm 名」去对，
    // 所以后面对不上时还要用短名兜一层 —— 见 matchInstalled
    if (!out[id]) out[id] = { inDeps: false, depVersion: '', inPatch: false, disabled: false }
    out[id].inPatch = true
    out[id].disabled = !!it.disabled
  }
  return out
}

// 把一个条目的 npm 包名对上已装映射。返回那份记录或 null。
//
// 为什么要「短名兜底」：dsh 的 patch 条目 id 用的是**去掉 scope 的短名**是常见写法
// （实测 `- id: dsh-mnemon` 对应 `@deepseek-ai/dsh-mnemon` 这类也出现过），
// 而目录里 npm 字段是完整包名。只按完整名对会让「明明装了」显示成未装。
function matchInstalled(installed, npmName) {
  if (!installed) return null
  const full = String(npmName || '').trim()
  if (!full) return null
  if (installed[full]) return installed[full]
  const short = full.indexOf('/') >= 0 ? full.slice(full.indexOf('/') + 1) : full
  return installed[short] || null
}

// 按**包名**在**原始依赖表**（`dsh.installedDeps` 的输出，`{ 键: 声明范围 }`）里找一个版本。
// 返回 `{ key, depVersion }` 或 null —— 形状与 `matchInstalledBySpec` 一致。
//
// ⚠️ 为什么不直接用 `matchInstalled`：那个函数吃的是 `installedMap` 的**记录表**
//    （`{ 键: { inDeps, depVersion, … } }`），返回值就是记录本身。而「检查更新 / 更新」
//    这条链路上手上只有原始依赖表，两个函数的入参形状不同 —— 混用会让 `hit.depVersion`
//    恒为 undefined（记录表里才叫 depVersion，原始表里那个位置放的是**裸字符串**），
//    于是每条带 caret 的包都掉进 unknown，功能静默失效。宁可分成两个函数，不要靠调用方记形状。
function matchDepByNpm(deps, npmName) {
  if (!deps) return null
  const full = String(npmName || '').trim()
  if (!full) return null
  const short = full.indexOf('/') >= 0 ? full.slice(full.indexOf('/') + 1) : full
  // 完整名优先、短名兜底；都按大小写不敏感比（npm 键对 github spec 会小写化）
  for (const want of [full, short]) {
    const w = want.toLowerCase()
    const keys = Object.keys(deps)
    for (let i = 0; i < keys.length; i++) {
      if (String(keys[i]).trim().toLowerCase() === w) {
        return { key: keys[i], depVersion: String(deps[keys[i]] == null ? '' : deps[keys[i]]) }
      }
    }
  }
  return null
}

// 按**安装 spec** 反查已装映射（npm 字段对不上的那近半数条目靠这个）。
//
// ⚠️ 为什么需要它：npm 为 null 的条目（github: / tarball）根本没有 npm 名可对，
//    但它们装完后 package.json 的 dependencies 里**会**有一个键 ——
//    npm 对 github spec 归一成 `owner/repo`（`github:CAI-MH/x` → `cai-mh/x`），
//    对远端 tgz 归一成包名（读 tarball 里的 name 字段）。所以按 spec 反查要与
//    「spec 归一后的候选键」比对，而不是字面比对。
//
// 候选取法（宽松但不会误判，因为键来自用户自己的 package.json）：
//   · spec 本身           —— 裸包名这一档直接命中
//   · spec 的短名         —— `@scope/name` 加去 scope 的 `name`
//                            （目录名偶尔会被归一成短名，与 matchInstalled 的兜底同口径）
//   · github:owner/repo   —— 加 `owner/repo`、`repo`
//   · https://…/x.tgz     —— 取路径最后一段去掉 .tgz / .tar.gz，加去掉 scope 的短名
// 全部按小写比对（npm 的 dependencies 键对 github spec 会小写化），但**保留原始键**返回。
// 返回值形状与界面约定的 `{ key, depVersion }` 一致（key 供卸载时定位、depVersion 供展示）。
function matchInstalledBySpec(installed, spec) {
  if (!installed) return null
  const s = String(spec || '').trim()
  if (!s) return null
  const cands = []
  const push = (v) => { const x = String(v || '').trim().toLowerCase(); if (x && cands.indexOf(x) < 0) cands.push(x) }
  // 短名兜底：`@scope/name` → `name`。与 matchInstalled 同口径，否则遇到目录名被归一成
  // 短名时（`node_modules/dsh-mnemon` 对应 spec `@deepseek-ai/dsh-mnemon`）会认不出。
  const pushShort = (v) => { const x = String(v || '').trim(); const i = x.indexOf('/'); if (i >= 0) push(x.slice(i + 1)) }
  push(s)
  pushShort(s)
  const gh = s.match(/^github:([^/#]+)\/([^/#]+)/i)
  if (gh) {
    push(gh[1] + '/' + gh[2])
    push(gh[2])
  }
  if (/^https?:\/\//i.test(s)) {
    const noQuery = s.split(/[?#]/)[0]
    const seg = noQuery.slice(noQuery.lastIndexOf('/') + 1)
    const base = seg.replace(/\.(tar\.gz|tgz)$/i, '')
    push(base)
    // 远端 tarball 的文件名常是 `scope-name-1.2.3.tgz` 或 `name-1.2.3.tgz`，
    // 版本号要在最后一层兜底时才有意义 —— 这里先按「原样 + 去版本」两种试
    push(base.replace(/-\d+\.\d+\.\d+.*$/, ''))
  }
  for (let i = 0; i < cands.length; i++) {
    const c = cands[i]
    const keys = Object.keys(installed)
    for (let j = 0; j < keys.length; j++) {
      const raw = keys[j]
      if (String(raw).trim().toLowerCase() === c) return { key: raw, depVersion: installed[raw] }
    }
  }
  return null
}

// 按 spec 在「实装版本表」里找版本号，找到返版本字符串，找不到返 ''。
//
// ⚠️ 为什么复用 matchInstalledBySpec 而不是另写一套：候选键的取法（spec 原文 / github 的
//    `owner/repo` 与 `repo` / tarball 文件名去扩展名与去版本）与「按 spec 认已装」完全同一套逻辑。
//    而实装版本表的键正好就是 node_modules 的目录名 —— hoisted 模式下 github 来源包的目录名
//    是 npm 归一后的 `owner/repo`，tarball 来源是包名，与那套候选键对得上。
//    唯一区别是本函数只关心「版本值」，所以拆出 depVersion 返回裸字符串。
function realizedVersionBySpec(versions, spec) {
  const hit = matchInstalledBySpec(versions, spec)
  return hit && hit.depVersion ? String(hit.depVersion) : ''
}

// ── 纯函数：版本比对 ──
// 已拆到 dsh-version.js（本文件贴着 700 行体积棘轮，版本比对是最独立的一块）。
// 这里只再导出，保持原有调用方与单测的 require 路径不变。
const version = require('./dsh-version')
const {
  parseVer, cmpPre, cmpVer, verStr, ceilStr,
  admitPrerelease, upperBoundAllows, rangeAllows, lowerBoundOf, updateState,
} = version


// ── 纯函数：这个依赖到底是不是「更新通道能更新的插件」（对齐上游 dsh-market #793）──
//
// 背景：dsh 的更新通道装的是 **BUNDLE**（profile 里 `dsh.profile.bundles` 列出的那些挂载物）。
// 而 profile 的 dependencies 里除了 bundle，还常混着**纯依赖** —— 只带 `bin` 的 CLI、
// 被别的插件拉进来的库。它们也出现在目录里、也能比出版本差，于是过去会被列成「可更新」；
// 用户点下去，装上去的东西依然不会被 dsh 当插件加载，看起来就像「更新把插件弄坏了」。
// 代价极不对称：**误删一条提议只是少提示一次（用户还能手动更新），误留一条提议会让用户白折腾一次**
// —— 所以所有不确定都判「是插件」，宁可多留。
//
// 三条独立证据，任一成立即「是插件」：
//   ① 包自己的 package.json 里有 `dsh` 字段（bundle manifest 的标志）
//   ② profile 的 `dsh.profile.bundles` 名单里列了它
//   ③ 用户 patch 里有条目按它的名字加载它
// 三条都拿不到确切否定（文件读不到 / 名单读不到 / patch 读不到）时同样判「是插件」。
//
// 参数（全部由调用方采好，本模块不做 IO）：
//   name     —— 要判的依赖名（profile dependencies 里的键，可能是完整包名或短名）
//   info     —— { manifest: null | {}（读不到 / 不存在为 null）, hasDshField: boolean }
//               manifest 为 null 表示「读不到」→ 不确定；{} 表示「读到了、没有 dsh 字段」
//   bundles  —— null（读不到名单）/ string[]（名单里的名字，可能带版本后缀或路径）
//   patchIds —— null（读不到 patch）/ string[]（用户 patch 里的条目 id）
function isUpdatablePlugin(name, info, bundles, patchIds) {
  const n = String(name == null ? '' : name).trim()
  // 没有名字就没法判 —— 交回调用方按「不确定」处理（这里也判是插件，保守）
  if (!n) return true
  const ii = info && typeof info === 'object' ? info : {}
  const names = candidateNames(n)

  // ① manifest 有 dsh 字段
  if (ii.manifest === null || ii.manifest === undefined) {
    // 读不到 manifest（包目录不存在 / package.json 坏了）→ 不确定 → 是插件
    return true
  }
  if (ii.hasDshField === true) return true

  // ② bundles 名单列出它。读不到名单 → 不确定 → 是插件
  if (!Array.isArray(bundles)) return true
  for (let i = 0; i < bundles.length; i++) {
    const b = String(bundles[i] == null ? '' : bundles[i]).trim()
    if (!b) continue
    // bundles 里的写法可能是包名，也可能带版本后缀（`x@1.2.3`）/ 子路径（`x/dist`），
    // 只取标识包名的那一段再比 —— 与 dependencies 键同口径。
    // ⚠️ 两侧都要过 candidateNames：依赖名可能是短名而名单写的是 `@scope/x`（或反过来），
    //    只归一名单一侧会漏命中 → 真插件被误判成纯依赖、提议被删掉
    const bare = bundleBaseName(b)
    if (!bare) continue
    const bn = candidateNames(bare)
    for (let k = 0; k < bn.length; k++) if (names.indexOf(bn[k]) >= 0) return true
  }

  // ③ 用户 patch 里有条目按名加载它。读不到 patch → 不确定 → 是插件
  if (!Array.isArray(patchIds)) return true
  for (let i = 0; i < patchIds.length; i++) {
    const id = String(patchIds[i] == null ? '' : patchIds[i]).trim()
    if (!id) continue
    if (names.indexOf(id) >= 0) return true
  }
  // 三条都拿到了确切否定 —— 这才是「纯依赖」
  return false
}

// 一个依赖名在「bundles / patch 条目」里可能出现的全部写法：
//   完整包名（`@scope/x`）、去 scope 的短名（`x`）、以及 `@scope/x/子路径` 的包名部分。
// 与 matchInstalledBySpec 同一套「完整名优先、短名兜底」的思路 —— 界面与宿主必须同口径，
// 否则会出现「卡片说可更新、宿主说不是插件」这种自相矛盾。
function candidateNames(name) {
  const n = String(name == null ? '' : name).trim()
  const out = []
  if (!n) return out
  out.push(n)
  // `@scope/x/sub` 形态：包名只到第二段
  const parts = n.split('/')
  if (n.charAt(0) === '@' && parts.length > 2) out.push(parts[0] + '/' + parts[1])
  const slash = n.indexOf('/')
  const short = slash >= 0 ? n.slice(slash + 1) : n
  if (short && short !== n) out.push(short)
  return out
}

// bundles 条目的「包名部分」。实测名单里的写法是纯包名，但也可能带 `@版本`、
// 带子路径（`x/dist/index.js`）—— 只会出现这一种分隔，去掉尾巴即可。
// ⚠️ 不能用 lastIndexOf('@')：作用域包 `@scope/x` 的首字符就是 `@`，会把它整段切掉。
function bundleBaseName(s) {
  let v = String(s == null ? '' : s).trim()
  if (!v) return ''
  const hash = v.indexOf('#')
  if (hash >= 0) v = v.slice(0, hash)
  // 版本分隔符只认「非首字符」的 `@`
  const at = v.indexOf('@', 1)
  if (at > 0) v = v.slice(0, at)
  // 子路径：作用域包要跳过第一段（`@scope/x/dist` 的包名是 `@scope/x`）
  const parts = v.split('/')
  const keep = v.charAt(0) === '@' ? 2 : 1
  if (parts.length > keep) v = parts.slice(0, keep).join('/')
  return v.trim()
}
module.exports = {
  parseInstallSpec, specKindOf, specNeedsBuild,
  normPlugin, normCatalog,
  matchKeyword, filterPlugins,
  installedMap, matchInstalled, matchDepByNpm, matchInstalledBySpec,
  realizedVersionBySpec,
  SORTS_DESC,
  setLog,
  setSourceWeb,
  parseVer, cmpPre, cmpVer, verStr, ceilStr,
  admitPrerelease, upperBoundAllows, rangeAllows, lowerBoundOf,
  updateState, isUpdatablePlugin, candidateNames, bundleBaseName,
}

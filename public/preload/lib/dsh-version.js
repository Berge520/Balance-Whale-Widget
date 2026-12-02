// public/preload/lib/dsh-version.js
/*
 * dsh 插件市场的**版本比对**（CommonJS，零依赖叶子）。
 *
 * 为什么单独成文件：dsh-market-pure.js 已贴着文件体积棘轮（700 行），而「版本比对」
 * 是它内部最独立的一块 —— 从 semver 子集解析、预发布排序、range 判定到「实装 vs 最新」
 * 的状态机，全部只吃字符串。拆出来既让两边都不超限，也让这块最容易出错的手写逻辑
 * （不引 semver 的前提下对齐 npm 语义）能被单独钉死。
 *
 * ⚠️ 本文件**不得** require 任何东西：它是叶子，加任何依赖都会让无桩单测失效。
 */

// ── 纯函数：版本比对（零依赖手写，不引 semver）──
//
// ⚠️ 为什么不引 semver：项目强制零依赖（单测跑 node --test，不装包）。
//    而我们只需要「比大小」，不需要 semver 的完整语义 —— 实测目录里 2150 条带版本
//    的条目**全是裸 x.y.z**（无非 semver 形态），所以手写足够。
//
// ⚠️ prerelease 是后补的（2026-09-24，为 DSH 宿主兼容性检测）：dsh 生态的版本大量是
//    `0.1.7-rc.1` 这种，而其声明范围（peerDependencies）是 `^0.1.7-rc.1`。原先的正则
//    `^(\d+)(?:\.(\d+))?(?:\.(\d+))?` 会把 `-rc.1` 后缀**静默丢掉** → `0.1.7-rc.1` 与
//    `0.1.7` 被判相等。后果不是「显示错」而是**判反**：装了 rc.1 的用户会被告知「已是最新」
//    （其实 rc.2 已发布），而 `^0.1.7-rc.1` 这类范围的语义也整个失真。
//
// ⚠️ 比的是什么（2026-09-24 调整）：**优先比实装版本**（node_modules/<name>/package.json
//    里的真实 version），拿不到才退回 package.json 的**声明范围**。
//    为什么必须比实装：声明范围是 `^0.5.11` 这种，按「目录版本是否超出范围」判的话，
//    目录出 `0.5.13`（同 minor 内的小版本升级）会被判成「已最新」——而本机实测 9 条依赖里
//    8 条的实装版本**恰好都等于范围下界**（`^0.5.11` 实装就是 `0.5.11`），说明这类小版本
//    升级是真实存在的、且确实是「有新版」，不该漏报。
//    口径：实装版本 < 目录版本 → 有更新；相等或更高 → 已最新。
//    退回范围判定时沿用旧的保守口径（宁少报不乱报）：目录版本超出范围才算更新。
// 解析版本号。返回 [major, minor, patch, prerelease] 四元组，prerelease 为**数组**（无则 []）。
// ⚠️ 第四位是数组而不是字符串：prerelease 必须按 semver 的「点分段逐一比较」比
//    （`rc.10` > `rc.9`，按字符串比会得到 `rc.10` < `rc.9`），且纯数字段与字母段
//    **优先级不同**（数字段比字母段小：`1.0.0-1 < 1.0.0-alpha`）。
function parseVer(v) {
  const s = String(v == null ? '' : v).trim().replace(/^[v=\s]+/, '')
  const m = s.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?/)
  if (!m) return null
  // build metadata（`+sha`）按 semver 规定**不参与比较**，故整体丢弃
  const pre = m[4] ? m[4].split('.').filter((x) => x !== '') : []
  return [Number(m[1]), Number(m[2] || 0), Number(m[3] || 0), pre]
}
// prerelease 段比较：a>b 返 1，a<b 返 -1，相等返 0（仅在 major.minor.patch 全等时才调）。
// 规则（semver §11.4）：① 无 prerelease **大于**有 prerelease（`1.0.0` > `1.0.0-rc.1`）；
//                      ② 逐段比：两段都是数字 → 按数值；都是字母 → 按 ASCII；
//                         数字 vs 字母 → **数字更小**（`1.0.0-1 < 1.0.0-alpha`）；
//                      ③ 前缀短的更小（`1.0.0-rc < 1.0.0-rc.1`）。
function cmpPre(a, b) {
  if (!a.length && !b.length) return 0
  if (!a.length) return 1   // a 是正式版 → 更大
  if (!b.length) return -1
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) {
    const x = a[i], y = b[i]
    const xn = /^\d+$/.test(x), yn = /^\d+$/.test(y)
    if (xn && yn) {
      const d = Number(x) - Number(y)
      if (d !== 0) return d > 0 ? 1 : -1
    } else if (xn !== yn) {
      return xn ? -1 : 1   // 数字段比字母段小
    } else if (x !== y) {
      return x > y ? 1 : -1
    }
  }
  return a.length === b.length ? 0 : (a.length < b.length ? -1 : 1)
}
// 比大小：a>b 返 1，a<b 返 -1，相等/无法比较返 0
function cmpVer(a, b) {
  const x = parseVer(a), y = parseVer(b)
  if (!x || !y) return 0
  for (let i = 0; i < 3; i++) {
    if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1
  }
  return cmpPre(x[3], y[3])
}
// 判断「目录版本 target 是否还在已装声明范围 range 之内」。
// 把 parseVer 的四元组还原成可比较的字符串（数字段 + prerelease 后缀）。
// ⚠️ 不能再用 `lo.join('.')`：prerelease 是**数组**，join 会把 `['rc','1']` 拼成
//    `0.1.7.rc,1` 这种 parseVer 认不出的垃圾 → cmpVer 返 0 → 下界/上界判定整个静默失效。
function verStr(t) {
  const base = t[0] + '.' + t[1] + '.' + t[2]
  return t[3] && t[3].length ? base + '-' + t[3].join('.') : base
}
// `^` / `~` 的**排他上界**字符串（major.minor.0 → `major.minor.0-0`）。
//
// ⚠️ 上界必须带 `-0`，不能是裸正式版。按 semver，prerelease 恒小于同核正式版：
//    `0.2.0-rc.2 < 0.2.0`。所以拿 `0.2.0` 当排他上界时，任何 `0.2.0-*` 都「小于上界」
//    = 越过上界仍被判「在范围内」，围栏形同虚设。
//    这不是理论风险：dsh 已发布的版本**全部**是 prerelease（0.1.7-rc.1、0.2.0-rc.2…），
//    且当前 dist-tags.latest 就是 `0.2.0-rc.2`。实测旧写法下 `^0.1.7` 对 `0.2.0-rc.2`
//    返 true —— 正是「市场说兼容、dsh 自己的门却拒绝安装」的双结论矛盾。
//    `0.2.0-0` 排序上低于 `0.2.0` 的**所有** prerelease，同时仍排除正式版本身，
//    与 node-semver 的 `<0.2.0-0` 写法一致（dsh-market 上游 exclusiveUpperBound 同款）。
function ceilStr(hi) {
  return hi.join('.') + '-0'
}
// prerelease **准入**门（npm semver 的 set 级规则）：带 prerelease 的目标版本，
// 只有当**声明自己就带 prerelease 且与目标同核**时才准予参与比较。
//
// 默认关闭 = npm 默认口径，所以 `^0.1.0` 不收 `0.1.7-rc.1`（声明没提 prerelease）。
//
// ⚠️ 但 dsh **已发布的每一条宿主线本身就是 prerelease**（0.1.7-rc.1、0.2.0-rc.2…），
//    严格默认口径会把同代 rc 宿主全判「不兼容」，市场一片红。故留 `includePrerelease`
//    开关，由**兼容性检测**链路显式放宽准入 —— 与 dsh-market 上游同款口径（那边 discovery 传 true）。
// ⚠️ 准入放宽**只决定「这个目标允不允许参与比较」，不移动上界的 `-0` 天花板**：
//    `^0.1.7` 放宽后仍挡得住 `0.2.0-rc.2`（跨代），只放行 `0.1.x-rc.*`（同代）。
//    两件事必须分开，否则「放宽准入」会顺手废掉刚修好的跨代围栏。
//
// ⚠️ 调用点在**各分支解析成功之后**，不能在函数开头统一拦 —— rangeAllows 对认不出的
//    范围必须返 true（保守口径），而探针 `0.0.0-0` 正是靠这条来反测「判不了」的
//    （见 dsh-host-compat.js 的 isUnjudgeable）。若在开头拦，认不出的范围会变成 false，
//    探针失效 → 所有 undeclared 被误判成 incompatible。
function admitPrerelease(opts, lo, t) {
  if (opts && opts.includePrerelease === true) return true
  if (!t[3] || !t[3].length) return true          // 目标是正式版 → 与 prerelease 门无关
  if (!lo || !lo[3] || !lo[3].length) return false // 声明没写 prerelease → 不收 prerelease 目标
  return lo[0] === t[0] && lo[1] === t[1] && lo[2] === t[2]
}
// 「同一 comparator 串里的上界」——`>=0.1.5 <0.3` / `>=0.1.7-rc <2` /
// `>=0.2.0-rc.0 <0.3` 是 connector 插件族的常见写法（上游 a4febfa 实测）。
// 只判 `>=` 下界会把 0.4.0 当成「在范围内」，而 dsh 宿主自己的门按整串合取明确拒绝 ——
// 市场放行、宿主拒装，正是我们要消除的双结论矛盾。
// 上界只吃 `<` / `<=`；部分版本（`<0.3`）按 node-semver 零填充（等价 `<0.3.0`），
// parseVer 已按 [0,3,0] 解析，直接比即可。认不出上界时保守放行（与整条认不出同口径）。
function upperBoundAllows(rest, target) {
  const ub = String(rest == null ? '' : rest).match(/<(=?)\s*(\S+)/)
  if (!ub) return true
  if (!parseVer(ub[2])) return true
  return ub[1] === '=' ? cmpVer(target, ub[2]) <= 0 : cmpVer(target, ub[2]) < 0
}
// range 支持：`^x.y.z` / `~x.y.z` / `x.y.z` / `>=x.y.z` / `||` 复合范围 / `*` / `latest` / 空。
// 认不出的形态一律返回 true（= 落在范围内 = 不报更新）—— 保守优先，宁可漏报。
function rangeAllows(range, target, opts) {
  const r = String(range == null ? '' : range).trim()
  if (!r || r === '*' || r === 'latest' || r === 'x') return true
  // `||` 复合范围按 npm semver 是**析取**：任一段放行即放行（与 node-semver 的
  //    per-comparator contains 再取 or 同口径）。
  // ⚠️ 必须在 caret 等单段解析**之前**拆：parseVer 的宽松正则只吃掉开头的版本号，
  //    整串直接进 caret 分支时后面几段会被静默丢弃 —— 整条
  //    `^0.1.0-rc.7 || ^0.1.1-rc.2 || ^0.1.2-alpha.2 || ^0.2.0-rc.1` 被当成第一段判，
  //    宿主 0.2.0-rc.2 明明落在最后一段却被确证「不兼容」拦在写入前（2026-10-03 用户实报）。
  // ⚠️ 析取里每段用**同一份 opts**：includePrerelease 的准入放宽要穿透到每一段。
  //    空段（`a ||` / 连续 `||`）跳过；拆完全空则按单串走下面的保守口径。
  // ⚠️ 探针反测语义不变：真复合范围的每一段都会拒绝 `0.0.0-0`，析取仍为 false，
  //    isUnjudgeable 照常判「认不出」；只有整条全认不出（如 `workspace:*`）才放行探针
  //    → unknown —— 与拆分前的保守方向一致。
  if (r.includes('||')) {
    const parts = r.split('||').map((p) => p.trim()).filter(Boolean)
    if (parts.length) return parts.some((p) => rangeAllows(p, target, opts))
  }
  const t = parseVer(target)
  if (!t) return true
  // caret：^0.5.11 → [0.5.11, 0.6.0)；^1.2.3 → [1.2.3, 2.0.0)
  //   ⚠️ 0.x 的 caret 语义特殊：^0.5.11 的上界是 0.6.0 而不是 1.0.0（npm 的约定）
  const caret = r.match(/^\^(\d+)(?:\.(\d+))?(?:\.(\d+))?/)
  if (caret) {
    const lo = parseVer(r.slice(1))
    if (!lo) return true
    if (admitPrerelease(opts, lo, t) === false) return false
    if (cmpVer(target, verStr(lo)) < 0) return false
    const hi = caret[1] === '0'
      ? (caret[2] === '0' || caret[2] === undefined
        ? [0, 0, Number(caret[3] || 0) + 1]      // ^0.0.x → [0.0.x, 0.0.x+1)
        : [0, Number(caret[2]) + 1, 0])          // ^0.5.x → [0.5.x, 0.6.0)
      : [Number(caret[1]) + 1, 0, 0]             // ^1.2.3 → [1.2.3, 2.0.0)
    return cmpVer(target, ceilStr(hi)) < 0
  }
  // tilde：~1.2.3 → [1.2.3, 1.3.0)；~1.2 → [1.2.0, 1.3.0)
  //   ⚠️ 上界是**同一 minor 的下一个**（major.minor+1.0），不是下一个 major。
  //      写成 +1 到 major 会让 `~1.2.3` 把 `1.3.0` 也放行 —— 那是 caret 的语义。
  //   ⚠️ `~1` 只给了 major：npm 语义退化成 [1.0.0, 2.0.0)，此时才升 major。
  const tilde = r.match(/^~(\d+)(?:\.(\d+))?(?:\.(\d+))?/)
  if (tilde) {
    const lo = parseVer(r.slice(1))
    if (!lo) return true
    if (admitPrerelease(opts, lo, t) === false) return false
    if (cmpVer(target, verStr(lo)) < 0) return false
    const hi = tilde[2] === undefined
      ? [Number(tilde[1]) + 1, 0, 0]                                  // ~1 → [1.0.0, 2.0.0)
      : [Number(tilde[1]), Number(tilde[2]) + 1, 0]                   // ~1.2[.3] → […, 1.3.0)
    return cmpVer(target, ceilStr(hi)) < 0
  }
  // >=x.y.z / >x.y.z
  //   带 prerelease 的目标同样受准入门约束（`>=0.1.7` 不收 `0.2.0-rc.1`）。
  //   ⚠️ 同一串里可能还带 `<` / `<=` 上界（`>=0.1.5 <0.3`）：npm 对 comparator 串是合取，
  //      漏掉上界会把 0.4.0 判成「在范围内」（上游 a4febfa 的核心修复）。
  const ge = r.match(/^>=\s*(\S+)/)
  if (ge) {
    const lop = parseVer(ge[1])
    if (admitPrerelease(opts, lop, t) === false) return false
    if (cmpVer(target, ge[1]) < 0) return false
    return upperBoundAllows(r.slice(ge[0].length), target)
  }
  const gt = r.match(/^>\s*(\S+)/)
  if (gt) {
    const lop = parseVer(gt[1])
    if (admitPrerelease(opts, lop, t) === false) return false
    if (cmpVer(target, gt[1]) <= 0) return false
    return upperBoundAllows(r.slice(gt[0].length), target)
  }
  // 裸版本（含 `1.2`、`1` 这类简写）—— 按 npm 语义只有**完全相同**才算落在范围内
  const bare = parseVer(r)
  if (bare) {
    if (admitPrerelease(opts, bare, t) === false) return false
    return cmpVer(target, r) === 0
  }
  // 认不出的形态（`latest`、workspace:*、npm:xxx 之类）→ 保守判「在范围内」
  return true
}
// 取声明范围的**下界**（`^1.62.0` → `1.62.0`），取不到返 ''。
//
// ⚠️ 为什么需要它：rangeAllows 只能答「这个版本满不满足范围」，答不了「谁新谁旧」。
//    而退回范围判定更新时恰恰需要方向 —— 目录版本低于下界 ≠ 有更新，那是目录快照
//    比实装还旧（典型：目录每天才刷一次）。下界是「用户当初装到的版本」的最佳近似，
//    拿它当方向基准即可判出这一档。见 updateState 里那段注释的真实事故。
function lowerBoundOf(range) {
  const r = String(range == null ? '' : range).trim()
  if (!r) return ''
  // `||` 复合范围：各段下界互不相同，析取的「下界」不是一个点 ——
  //    硬取第一段会把方向基准压到最旧那段（`^0.1.0-rc.7 || …` → 0.1.0-rc.7），
  //    让比它新的目录版本全被误判成 update。返空串，让调用方退回 rangeAllows 的保守口径。
  if (r.includes('||')) return ''
  // caret / tilde：`^1.2.3` / `~1.2.3` → 剥掉前缀后的部分
  const sig = r.match(/^[\^~]\s*(\S+)/)
  if (sig) {
    const v = parseVer(sig[1])
    return v ? verStr(v) : ''
  }
  // >=x.y.z / >x.y.z
  const ge = r.match(/^>=\s*(\S+)/)
  if (ge) { const v = parseVer(ge[1]); return v ? verStr(v) : '' }
  // ⚠️ `>x.y.z` 的下界严格来说不是 x.y.z，但作为「谁新谁旧」的基准足够 ——
  //    目录版本连 x.y.z 都不超过时，绝无可能是更新
  const gt = r.match(/^>\s*(\S+)/)
  if (gt) { const v = parseVer(gt[1]); return v ? verStr(v) : '' }
  // 裸版本（`1.2.3` / `1.2` / `1`）—— 范围即该点，下界就是它
  const bare = parseVer(r)
  if (bare) return verStr(bare)
  // `*` / `latest` / 认不出的形态 → 没有可比的下界，调用方退回老口径
  return ''
}
// 判定一条目录条目相对已装状态是否有更新。返回：
//   { state: 'update' | 'current' | 'unknown', installed, range, latest, basis }
//   · 'unknown' —— 目录没给 version（github / tgz 来源 2033 条），或已装侧两边都拿不到
//   · 'current' —— 实装版本已 >= 目录版本（或退回范围判定时目录版本不比范围下界新）
//   · 'update'  —— 实装版本 < 目录版本（或退回范围判定时目录版本高于下界且超出范围）
//
// ⚠️ 为什么用「实装版本」而不是只比范围：见本段开头的口径说明。
//    第三个参数 realized 是**实装版本**（node_modules 里的裸 x.y.z，可能为空）。
//    传空就退回旧的「范围 vs 目录」判定 —— 拿不到实装就不猜，保守优先。
function updateState(depVersion, catalogVersion, realized) {
  const range = String(depVersion == null ? '' : depVersion).trim()
  const installed = String(realized == null ? '' : realized).trim()
  const latest = String(catalogVersion == null ? '' : catalogVersion).trim()
  // ⚠️ 只对**目录版本**要求「得是个能解析的版本号」：它得是裸 x.y.z 才有可比性。
  //    已装侧（range）**不能**用 parseVer 把关 —— 那里放的是声明范围（`^0.5.11` / `~1.2.0`），
  //    parseVer 见到 `^` 直接返回 null，会让每一条带 caret 的包都掉进 unknown，功能等于没做。
  //    「范围能不能认」交给 rangeAllows 自己判：它认不出的形态返 true，落到 current。
  if (!latest || !parseVer(latest)) {
    return { state: 'unknown', installed: installed, range: range, latest: latest, basis: 'none' }
  }
  const real = parseVer(installed)
  if (real) {
    // 实装版本可解析 → 直接比大小。这是主路径。
    // 相等**不算**更新（重装一遍没有意义，还会白建一次快照）
    const state = cmpVer(installed, latest) < 0 ? 'update' : 'current'
    return { state: state, installed: installed, range: range, latest: latest, basis: 'realized' }
  }
  // 退回范围判定：两边都没实装版本、也没声明范围 → 无从判断
  if (!range) return { state: 'unknown', installed: '', range: range, latest: latest, basis: 'none' }
  // ⚠️ 这一档**只用下界比方向**，不能用 rangeAllows —— 那会两个方向都判错。
  //    · 判反降级：`^1.62.0` 实装声明 + 目录给 `1.61.0`（目录快照滞后于实装）时，
  //      rangeAllows 见 1.61.0 低于下界返 false → 被判「有更新」，
  //      可 1.61.0 比实装旧，方向完全相反。真实事故：dshmarket 实装 1.62.0、
  //      目录快照 1.61.0，界面显示「v1.62.0 → v1.61.0」并给出「更新」按钮 ——
  //      点下去会把用户**降级**（正是 downgradedBy 要拦的那类事故）。
  //    · 漏报真升级：范围是**已装时写下的**，`^1.62.0` 允许到 `<2.0.0`，
  //      却不知道用户实际停在 1.62.0。拿它判「目录 1.65.1 在范围内 → 已最新」
  //      会把 `^` 范围内的正常小版本升级全漏掉。
  //    下界（`^1.62.0` → `1.62.0`）正是「用户当初装到的那个版本」的最佳近似，
  //    拿它当方向基准两边都对：目录更高 → update，不高于 → current。
  //    取不到下界（`*` / `latest` / 认不出的形态）才退回 rangeAllows 的保守口径。
  const lo = lowerBoundOf(range)
  if (lo) {
    const state = cmpVer(latest, lo) > 0 ? 'update' : 'current'
    return { state: state, installed: '', range: range, latest: latest, basis: 'range' }
  }
  return {
    state: rangeAllows(range, latest) ? 'current' : 'update',
    installed: '',
    range: range,
    latest: latest,
    basis: 'range'
  }
}

module.exports = {
  parseVer, cmpPre, cmpVer, verStr, ceilStr,
  admitPrerelease, upperBoundAllows, rangeAllows, lowerBoundOf,
  updateState,
}


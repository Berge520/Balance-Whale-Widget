/*
 * settings 域模块：dsh 插件市场的「宿主兼容巡检 + 纯判定」门面片（P1 宿主切面第二十七域）。
 *
 * 原样从 settings.js 搬出（docs/spec/13-evolution.md §13.4），方法体与注释一字未改，
 * 唯一改动是方法体里原先直接引用的装配层名字改成下方 `deps` 解构出来的同名变量。
 *
 * 为什么单独成域、而不是并为 market-compat 的一个函数：`dshHostCompatCheck` 是**唯一的**
 * 「批量查宿主兼容性」入口（界面按目录条目 / 包名数组两种入参调它），它自己带着一段
 * 「拿不到宿主版本就整体短路、不联网」的编排逻辑；market-compat（第二十域）里的
 * `enforceHostCompat` 是**单条目**拦截，两者共用 hostDshVersion / marketPkgNameOf / cfgRegistry
 * 这三个纯判定，但编排不同。分开后本文件只做「调用编排 + 包 Promise」，判定函数本身仍归 market-compat。
 *
 * 依赖一律注入：dshMarket / dshHostCompat 属 dsh 一族（惰性代理归装配层持有），
 * hostDshVersion / marketPkgNameOf / cfgRegistry 来自同层 market-compat 域，
 * pnpmCompat 是零依赖叶子但为与既有域口径一致也走注入。域内**不得** require 同层工厂，
 * 也不得 require 装配层。
 */
module.exports = (deps) => {
  const {
    dshMarket, dshHostCompat, hostDshVersion, marketPkgNameOf, cfgRegistry, pnpmCompat,
    parseAllowBuilds, downgradedBy, mismatchResolved, tailLines,
  } = deps

  // 查一批目录条目与**当前宿主 DSH** 的兼容性（见 lib/dsh-host-compat.js）。
  // opts = { entries?: {name, spec}[], packages?: string[], registry? }
  //
  // ⚠️ 只查能把 spec 剥出**裸 npm 包名**的条目（github / tarball 来源判不了，直接返 unknown 不发请求）：
  //    目录里 48.6% 的条目 npm 字段是 null，硬查只会拿到 404 → 满屏错误的「不兼容」。
  // ⚠️ 拿不到宿主版本时**整体短路**、不联网：没有宿主版本，任何兼容性结论都是编的。
  // 返回 { ok, host, results: { <目录条目名>: {status, reason, requirement, package} } }
  function dshHostCompatCheck(opts) {
    const o = opts && typeof opts === 'object' ? opts : {}
    const host = hostDshVersion()
    const entries = Array.isArray(o.entries) ? o.entries : []
    const results = Object.create(null)
    // 显式给了包名数组就照单全收（第四层「翻页自动拉」用这条路径）
    const asked = Array.isArray(o.packages) ? o.packages.map((x) => String(x || '').trim()).filter(Boolean) : []
    if (asked.length) {
      if (!host) {
        for (const p of asked) results[p] = { status: 'unknown', reason: 'no-host-version', requirement: '', package: p }
        // ⚠️ 必须包成 Promise：本函数其余分支都返回 Promise（类型声明也是 Promise），
        //    这里若直接返回裸对象，调用方写 `await services.dshHostCompatCheck(...)`
        //    或用 `.then()` 时不巧走到「拿不到宿主版本」这条早退分支就会炸（抛 then is not a function）。
        //    现在靠调用方各自套 Promise.resolve 兜着，等于把正确性押在调用点写法上。
        return Promise.resolve({ ok: true, host: '', results: results })
      }
      const registry = String(o.registry || cfgRegistry() || dshMarket.MIRROR_REGISTRY)
      return dshHostCompat.lookup(asked, { registry: registry }).then((res) => {
        for (const p of asked) {
          // ⚠️ 缺键（理论上 lookup 每个包都给值，但防御一下）按「没拉到」记，
          //    不能落成 null —— null 在判定层是「拉到了但没声明」，会把网络问题说成插件没要求
          const facts = res && res.facts && p in res.facts ? res.facts[p] : dshHostCompat.UNAVAILABLE
          const v = dshHostCompat.deriveHostCompatibility(facts, host, (r, hv) => dshMarket.rangeAllows(r, hv, { includePrerelease: true }))
          results[p] = { status: v.status, reason: v.reason, requirement: v.requirement, package: p }
        }
        return { ok: true, host: host, results: results }
      })
    }
    // 没给包名：从目录条目里现算（能判的才发请求，判不了的当场给 unknown）
    const byPkg = Object.create(null)
    const todo = []
    for (const e of entries) {
      const entry = e && typeof e === 'object' ? e : {}
      const key = String(entry.name || entry.spec || entry.npm || '')
      if (!key) continue
      const pkg = marketPkgNameOf(entry)
      if (!pkg) { results[key] = { status: 'unknown', reason: host ? 'undeclared' : 'no-host-version', requirement: '', package: '' }; continue }
      byPkg[pkg] = byPkg[pkg] || []
      byPkg[pkg].push(key)
      todo.push(pkg)
    }
    if (!host || !todo.length) {
      for (const key of Object.keys(results)) results[key] = Object.assign({}, results[key], { status: 'unknown', reason: host ? results[key].reason : 'no-host-version' })
      return Promise.resolve({ ok: true, host: host, results: results })
    }
    const registry = String(o.registry || cfgRegistry() || dshMarket.MIRROR_REGISTRY)
    return dshHostCompat.lookup(todo, { registry: registry }).then((res) => {
      for (const pkg of Object.keys(byPkg)) {
        // 同上：缺键按「没拉到」记，别落成 null（null = 拉到了但没声明）
        const facts = res && res.facts && pkg in res.facts ? res.facts[pkg] : dshHostCompat.UNAVAILABLE
        const v = dshHostCompat.deriveHostCompatibility(facts, host, (r, hv) => dshMarket.rangeAllows(r, hv, { includePrerelease: true }))
        for (const key of byPkg[pkg]) results[key] = { status: v.status, reason: v.reason, requirement: v.requirement, package: pkg }
      }
      return { ok: true, host: host, results: results }
    })
  }

  // 当前宿主的 DSH 版本（界面用来显示「按 vX 判定」以及决定要不要发请求）
  function hostVersion() {
    return hostDshVersion()
  }

  // allowBuilds 引导信息的解析（纯函数，单测直接喂 dsh 真实报错原文）：
  // 那把 key 带 commit hash、安装前拿不到，只能从失败输出里抠 —— 抠错会引导用户写错 key
  function allowBuilds(text) {
    return parseAllowBuilds(text)
  }

  // pnpm 失败的分类（纯函数，单测直接喂 pnpm 真实报错原文 + 退出码，见 lib/pnpm-compat.js）：
  // 界面拿它把「安装失败（退出码 1）」翻译成「是什么原因 + 下一步做什么」，
  // 并据此决定要不要给重试按钮（安装/更新/卸载的返回体已带 failureCode / autoRetried）
  function classifyPnpmFailure(text, exitCode) {
    return pnpmCompat.classifyPnpmFailure(text, exitCode)
  }

  // 版本降级判定（纯函数，单测直接喂 from/to 版本号）：
  // 与 blockedByPolicy 是相反方向的两个静默失败，判错方向会让用户看到「已更新 v1.48.0 → v1.40.0」
  function downgradedVerdict(from, to) {
    return downgradedBy(from, to).downgraded
  }

  // 装完的版本是否**低于**目录目标（纯函数）：
  // 高于目标不算错（镜像源抢先发版是好事），只有低于才算「没装到位」
  function mismatchVerdict(target, actual) {
    return mismatchResolved(target, actual).mismatch
  }

  // 原生命令输出截尾（纯函数，单测直接喂长文本）：
  // 按**行**保留而不是按字符，因为最后一行往往就是错误码那行，按字符切会把它切半
  function tail(text, maxLines) {
    return tailLines(text, maxLines)
  }

  return {
    dshHostCompatCheck, hostVersion, allowBuilds, classifyPnpmFailure,
    downgradedBy: downgradedVerdict, mismatchResolved: mismatchVerdict, tailLines: tail,
  }
}

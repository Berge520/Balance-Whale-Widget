/*
 * settings 域模块：dsh 插件市场的「更新检测 / 宿主兼容 / 纯判定与解析」这一片（P1 宿主切面第二十域）。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4），方法体与注释一字未改。
 * 搬的是**不建快照、不起 pnpm 安装进程**的部分；装 / 卸 / 更新三条写路径在 settings/market-write.js（第二十一域）。
 * 但本域并非「零副作用」：`runPnpmWithCompat`（pnpm 调用的统一包装：兼容探测 + 失败分类 +
 * 有界重试）与卸载后的 patch 清理（`cleanupPatchRows` 会写 dsh 的 patch 文件）都在这里 ——
 * 它们只被装配层的写路径调用，自身不建快照、不拼安装参数。
 *
 * 导出（装配层门面按同名转发）：
 *   写进 module.exports 的：marketCheckUpdates / marketRegistryLatest / hostDshVersion /
 *     downgradedBy / mismatchResolved / tailLines / parseAllowBuilds
 *   只在装配层内部用的（装 / 卸 / 更新 / 兼容巡检都要调，不挂门面）：profileBundles /
 *     pluginManifest / pluginEvidence / isUpdatablePlugin / notAPluginResult / blockedByPolicy /
 *     marketPkgNameOf / cfgRegistry / hostCompatView / hostBlockedResult / snapNote / realizedOf /
 *     activationOf / hasPnpmWorkspace / runPnpmWithCompat / compatText / enforceHostCompat /
 *     shortName / patchRowsOf / cleanupPatchRows / realDepKey
 *
 * 依赖只向上：`pnpm-compat` / `util` / `store` 叶子域内顶层 require；
 * `dsh-market`（1321 行纯判定叶子）改由装配层注入 —— 它只为避开设置页求值期的解析开销；
 * `dsh`（300KB+ 核心）、`dsh-backup` / `dsh-dump` / `diagnostics` / `dsh-host-compat`（dsh 一族）
 * 由装配层注入惰性代理；`listDshPatchItems` 来自同层 settings/dsh-patch 域、按约定由装配层注入
 * （域模块不直接 require 同层工厂）。域内**不得** require('../dsh')，也不得 require 装配层。
 */
const fs = require('fs')
const path = require('path')
const { readConfig } = require('../store')
const pnpmCompat = require('../pnpm-compat')
// 纯字符串解析（长输出截尾 / allowBuilds 引导）单独成文件：只吃文本，不读盘、不起进程。
const { tailLines, parseAllowBuilds } = require('./market-parse')
const { log, logErr } = require('../log')
const { readTextSafe, writeFileAtomicSync, errMsg } = require('../util')

module.exports = ({ dsh, dshMarket, dshBackup, dshDump, diagnostics, dshHostCompat, listDshPatchItems, dshPatchPath, parsePatch, removePatchItem }) => {
  // 读 profile 的 `dsh.profile.bundles` 名单（「哪些包被挂成插件」）。
  // 读不到 / 没有这个字段时返回 null —— **null 与 [] 语义完全不同**：
  //   null = 不知道（isUpdatablePlugin 据此判「不确定 → 是插件」）
  //   []   = 明确一个都没挂
  // 混用会把「读不到」当成「一个插件都没有」，把所有更新提议全删光。
  function profileBundles(profile) {
    const file = dsh.profilePkgFile(profile)
    if (!file) return null
    const r = readTextSafe(file, '')
    // ENOENT 是预期分支：这份 profile 还没建过（界面上本来就只看已装，走不到这里也无妨）
    if (!r.ok) return null
    let pkg = null
    try {
      pkg = JSON.parse(r.text)
    } catch (err) {
      logErr('[whale][dsh-market] profile/package.json 解析失败，插件判定退为保守口径', errMsg(err))
      return null
    }
    // ⚠️ 局部名不能叫 dsh：本模块顶部有同名的惰性代理（dshOf() 的产物），
    // 同名 const 会在 TDZ 期内把那个标识符整段遮蔽 —— 函数第一行的 dsh.profilePkgFile()
    // 直接抛 `Cannot access 'dsh' before initialization`（p14 落地时真踩过，测试全红）
    const dshField = pkg && typeof pkg === 'object' ? pkg.dsh : null
    const prof = dshField && typeof dshField === 'object' ? dshField.profile : null
    const list = prof && typeof prof === 'object' ? prof.bundles : null
    if (!Array.isArray(list)) return null
    return list.filter((x) => typeof x === 'string')
  }

  // 读一个已装依赖的 manifest，只为判「有没有 dsh 字段」。
  // 返回 { manifest, hasDshField }：
  //   manifest === null —— 读不到（包不在磁盘 / package.json 坏了）；isUpdatablePlugin 据此判不确定
  //   manifest === {}   —— 读到了、但里面没有 dsh 字段 → 这是「确切否定」，不能当成读不到
  // ⚠️ 路径自己拼而不是用 dsh.profileDir：`dsh.js` 刻意没导出它（见该文件导出表注释，
  //    经 Proxy 取到 undefined 会静默失效），这里与 hasPnpmWorkspace 同款做法走 dshHome。
  function pluginManifest(profile, name) {
    const home = dshBackup.dshHome()
    const nm = String(name || '').trim()
    if (!home || !nm) return { manifest: null, hasDshField: false }
    // 依赖名是包名，只允许包名合法字符 —— 挡掉 `../` 之类的路径穿越
    if (!/^(@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/i.test(nm)) return { manifest: null, hasDshField: false }
    const file = path.join(home, 'profiles', String(profile || 'web'), 'node_modules', nm.replace('/', path.sep), 'package.json')
    const r = readTextSafe(file, '')
    if (!r.ok) return { manifest: null, hasDshField: false }
    let pkg = null
    try {
      pkg = JSON.parse(r.text)
    } catch (err) {
      logErr('[whale][dsh-market] 包 manifest 解析失败，插件判定退为保守口径：' + nm, errMsg(err))
      return { manifest: null, hasDshField: false }
    }
    if (!pkg || typeof pkg !== 'object') return { manifest: null, hasDshField: false }
    return { manifest: pkg, hasDshField: pkg.dsh !== undefined && pkg.dsh !== null }
  }

  // 一次性采好 isUpdatablePlugin 需要的三份证据，避免每条目录条目重读同一批文件
  // （profile 的 package.json 与 patch 各读一次就够；manifest 按依赖名缓存）。
  function pluginEvidence(profile) {
    const bundles = profileBundles(profile)
    const patch = listDshPatchItems({ profile: profile })
    // 读不到 patch（文件在但读失败 / 找不到 dsh 目录）→ null = 不确定；
    // 「文件不存在」是正常空态（patch.ok 为 true、items 为空数组）→ 确切否定
    const patchIds = patch && patch.ok ? patch.items.map((it) => it.id) : null
    const cache = {}
    return {
      bundles: bundles,
      patchIds: patchIds,
      info(name) {
        const k = String(name || '')
        if (!cache[k]) cache[k] = pluginManifest(profile, k)
        return cache[k]
      },
    }
  }

  // 该依赖是不是更新通道能处理的插件（详见 dsh-market.isUpdatablePlugin）。
  function isUpdatablePlugin(profile, name, ev) {
    return dshMarket.isUpdatablePlugin(name, ev.info(name), ev.bundles, ev.patchIds)
  }

  // 「它不是插件」的拒绝返回体（检测侧与更新路由侧共用同一句措辞，两处口径必须一致）。
  // ⚠️ 不含「回滚」二字：这里**什么都没写**，提回滚会让用户以为出了事要善后。
  function notAPluginResult(key, label, profile, spec) {
    const name = String(key || label || spec || '')
    return {
      ok: false,
      notAPlugin: true,
      profile: String(profile || 'web'),
      spec: String(spec || ''),
      name: String(label || name),
      error: name + ' 只是 profile 里的一个普通依赖（不是 dsh 插件），市场的更新通道装不了它。'
        + '这次操作什么都没有改动 —— 你的插件和配置都还在原样，也不需要回滚。'
        + '如果它真该是插件，可以在 dsh 里把它挂成 bundle 之后再更新，或者直接手动执行 pnpm add。',
    }
  }

  // 检查已装插件有没有新版。opts = { profile?, catalog? }
  //
  // ⚠️ 为什么不放在 marketStatus 里一起算：marketStatus 是**纯本地**的（只读 package.json +
  //    patch），展开卡片就会跑；而「有没有新版」需要**目录数据**，目录属于联网侧。
  //    两者生命周期不同（目录可以不加载，已装状态照样读），所以这里单独一个入口 ——
  //    界面在「已加载目录」之后才调它，没加载目录就不调，保持「默认零网络请求」。
  //
  // 口径（2026-09-24 调整）：拿目录条目的 version 去比 node_modules 里的**实装版本**
  // （见 dsh-market.updateState）。拿不到实装版本时退回比 package.json 的声明范围。
  //   · 有更新    —— 实装版本 < 目录版本（退回时：目录版本超出声明范围）
  //   · 已是最新  —— 实装版本 >= 目录版本（退回时：目录版本落在声明范围内）
  //   · 无法比对  —— 目录没给 version（github / tarball 来源），或已装侧两边都拿不到
  //
  // ⚠️ 实装版本表为什么在这里读一次而不是每条读一次：installedVersions 内部按 dependencies
  //    的键一次性读全（本机通常个位数到几十个），逐条调会反复读同一批文件。
  function marketCheckUpdates(opts) {
    const o = opts && typeof opts === 'object' ? opts : {}
    const profile = String(o.profile || 'web')
    const catalog = o.catalog && typeof o.catalog === 'object' ? o.catalog : {}
    const plugins = Array.isArray(catalog.plugins) ? catalog.plugins : []
    const deps = dsh.installedDeps(profile)
    const versions = dsh.installedVersions(profile)
    // 三份「是不是插件」的证据只采一次（见 pluginEvidence），且**惰性**：
    // 只有真出现 state === 'update' 的条目才会去读 manifest，避免为几十条已是最新的包白读文件
    let evidence = null
    const out = []
    let updates = 0
    let unknown = 0
    let notAPlugin = 0
    for (let i = 0; i < plugins.length; i++) {
      const p = plugins[i] && typeof plugins[i] === 'object' ? plugins[i] : {}
      // 先按 npm 名对，再按 install spec 反查 —— 与界面 dshMarketHitAt 同一套口径，
      // 否则会出现「卡片说已装、这里说找不到」的自相矛盾
      const hit = (p.npm ? dshMarket.matchDepByNpm(deps, p.npm) : null)
        || (p.spec ? dshMarket.matchInstalledBySpec(deps, p.spec) : null)
      if (!hit) continue
      // 实装版本：先按 npm 名查表（表键与 deps 键同源，命中判定的 hit.key 直接可用），
      // 再用 spec 兜一层 —— github / tarball 来源的目录名与 npm 字段对不上时靠这个
      let realized = versions[hit.key] || ''
      if (!realized && p.spec) realized = dshMarket.realizedVersionBySpec(versions, p.spec)
      const st = dshMarket.updateState(hit.depVersion, p.version, realized)
      // 「比出版本差」不等于「更新通道能更新它」（对齐上游 #793）：只带 bin 的 CLI、
      // 被别的插件拉进来的库也会比出版本差，但更新通道装的是 bundle，装完也不会被当插件加载。
      // 判成纯依赖时把 state 打回 'current'（徽章消失）但**保留 latest / installed**——
      // 静默抹成 unknown 会让用户看不出「它其实有新版本」，只是市场装不了。
      let plainDep = false
      if (st.state === 'update') {
        if (!evidence) evidence = pluginEvidence(profile)
        plainDep = !isUpdatablePlugin(profile, hit.key, evidence)
      }
      if (plainDep) notAPlugin++
      else if (st.state === 'update') updates++
      else if (st.state === 'unknown') unknown++
      // 只回「已装」的那些，没装的条目界面自己用 dshMarketHitAt 判，不必重复传
      out.push({
        spec: String(p.spec || ''),
        npm: String(p.npm || ''),
        name: String(p.name || ''),
        // installed = 实装版本（可能为空，界面据此决定显不显示）；range = 声明范围（退回展示用）
        installed: st.installed,
        range: st.range,
        latest: st.latest,
        state: plainDep ? 'current' : st.state,
        basis: st.basis,
        // true = 它有新版，但只是 profile 里的普通依赖，市场更新不了它（界面据此改文案，不给更新按钮）
        notAPlugin: plainDep,
      })
    }
    return { ok: true, profile: profile, entries: out, updates: updates, unknown: unknown, notAPlugin: notAPlugin, checked: out.length }
  }

  // ⚠️ 回源 registry 查「官方最新版」——**会联网**，且只该在用户明确点击时调。
  //
  // 为什么要单独一个 API 而不是并进 marketCheckUpdates：目录是**每日快照**，里面那份 version
  // 只是快照值，不能代表「当前最新」。实测 2026-09-25：目录停在 2026.924.4355（9/24），
  // dshmarket 目录里写 1.61.0，而 registry 上已经是 1.65.1。所以「目录说已最新」这件事本身
  // 可能已经过时 —— 想确证就得问 registry。
  //
  // ⚠️ 但 marketCheckUpdates 是**同步 + 零网络**的（目录由界面传回，宿主不自己联网），
  //    把它改成联网会一举推翻「刷新目录不打上百个请求」的设计。所以另开一条**纯手动**的路。
  //
  // opts = { items: [{ pkg, key }], registry? } —— key 是关联键（界面用目录条目的 spec）。
  // 返回 { ok, results: { <key>: { pkg, version, error, cached } }, registry }
  function marketRegistryLatest(opts) {
    const o = opts && typeof opts === 'object' ? opts : {}
    const items = Array.isArray(o.items) ? o.items : []
    const registry = String(o.registry || cfgRegistry() || dshMarket.MIRROR_REGISTRY)
    return dshMarket.registryLatest(items, { registry: registry, concurrency: o.concurrency, fetchImpl: o.fetchImpl })
      .then((r) => ({ ok: true, registry: registry, results: r.results }))
  }

  // ⚠️ pnpm 报「成功」不等于「真的升级了」—— 判据必须是**回读到的实装版本变了**。
  //
  // 2026-09-24 实测的真实假成功：profile 的 `pnpm-workspace.yaml` 里有 `minimumReleaseAgeExclude`
  // 供应链白名单，`dshmarket` 那条被写死成 `dshmarket@1.45.1 || 1.48.0`。于是 pnpm 在解析时
  // **把目录里的 1.57.0 直接排除掉**，回退到「当前锁定的 1.48.0」这个唯一合法解 —— 它认为
  // 已经满足、无需改动，报 `Done` + 退出码 0（日志里那句 `✓ Lockfile passes supply-chain policies`
  // 就是它），磁盘上却一个字没变。界面于是显示「已更新 v1.48.0 → v1.48.0」这种荒谬结论。
  //
  // 这类拦截**只体现在输出里，不体现在退出码里**，所以只能靠回读版本发现。返回被挡住的详情
  // 供调用方拼文案；`blocked:false` 表示这次变化不是策略拦截造成的（真的升/降级，或读不到版本）。
  //
  // ⚠️ 判据只能是「回读版本没变」这一件事 —— 不能拿输出里的 `supply-chain` 字样当证据。
  //    `✓ Lockfile passes supply-chain policies` 是 pnpm **每次都会打的常规信息行**（2026-09-24 实测：
  //    连本来就在白名单里的包也照打），把它当拦截信号会给出「让用户去改白名单」这种**改不动也
  //    没用**的错误指引（用户报的 `@linxin666/dsh-web-all` 白名单里明明有，但只放行到 0.3.23）。
  //    所以 `sawPolicyHint` 降级为纯文案微调，true/false 都不影响 blocked 的判定。
  function blockedByPolicy(profile, from, to, out) {
    if (!to || to === from) {
      // 措辞里出现 minimumReleaseAge / supply-chain 时说明 pnpm 确实提到了这道策略，文案可以更笃定
      const s = String(out || '')
      const home = dshBackup.dshHome()
      const policyFile = home ? path.join(home, 'profiles', profile, 'pnpm-workspace.yaml') : '<$DSH_HOME>/profiles/' + profile + '/pnpm-workspace.yaml'
      // 白名单键的**直接证据**：pnpm 真的点名了 minimumReleaseAgeExclude，或打了 release-age 专用的错误码。
      // 比 sawPolicyHint（连常规信息行都算）严得多：那行 `✓ Lockfile passes supply-chain policies` 里
      // 有 supply-chain，会把「太新」误判成「白名单没放行」，给出让用户白改一次 yaml 的错误指引。
      const keyHint = /minimumReleaseAgeExclude|ERR_PNPM_MINIMUM_RELEASE_AGE_VIOLATION|ERR_PNPM_NO_MATURE_MATCHING_VERSION/i.test(s)
      // 「太新」的直接证据：pnpm 明说了它认为版本太新、要等多少天（原生 CLI 与 pnpm 10/11 两种拼写都认）。
      const ageHint = /minimum[\s-]?release[\s-]?age(?!Exclude)|\btoo new\b|newer than .{0,20}(?:minutes|hours|days)/i.test(s)
      // ⚠️ 两个判定必须**先看太新**：太新时 pnpm 会顺带把白名单键名也打出来（「如要放行可改 X」），
      //    若先判 keyHint 就会永远归到「白名单没放行」，派发到错误的引导。
      const reason = ageHint ? 'release-age' : (keyHint ? 'allowlist' : 'unknown')
      return {
        blocked: true,
        staleReason: reason,
        policyFile: policyFile,
        policyKey: reason === 'release-age' ? 'minimumReleaseAge' : 'minimumReleaseAgeExclude',
        sawPolicyHint: /minimumReleaseAgeExclude|supply-chain|minimumReleaseAge/i.test(s),
      }
    }
    return { blocked: false }
  }

  // 判断「回读到的实装版本比更新前**低**」—— 即静默降级。
  //
  // ⚠️ 为什么要单独判方向：`blockedByPolicy` 只能发现「版本没变」，但还有另一种更坏的失败 ——
  //    pnpm 报成功、版本确实**变了**，却变**低**了。触发条件与 dsh-market 官方文档警告的一致
  //    （UPDATE-API-V1.md 的 DOWNGRADE_DETECTED）：镜像滞后 / registry 把 `@latest` 解析成了
  //    旧版本 / 目录给的 spec 指向了回退的 tag。此时若按「版本变了」判成功，用户会看到
  //    「已更新 v1.48.0 → v1.40.0」这种荒谬结论，且旧版已经在磁盘上了。
  //    旧版比新版更容易有安全问题，所以必须当失败处理、引导回滚，而不是提示成功。
  //
  // 只在两边都能解析成版本号时才判 —— 拿不到实装版本时无从比较，不能猜（保守优先，同 updateState 口径）。
  function downgradedBy(from, to) {
    const a = dshMarket.parseVer(from)
    const b = dshMarket.parseVer(to)
    if (!a || !b) return { downgraded: false }
    // ⚠️ cmpVer(a, b) 的返回是「a 相对 b」：a>b 返 1。这里要判的是「to 比 from 低」，
    //    故把 from 放第一个 —— 写成 cmpVer(to, from) 会把方向整个反过来，
    //    结果是**真升级**被判成降级、真降级反而放行（单测当场抓到这个反向错误）。
    if (dshMarket.cmpVer(from, to) <= 0) return { downgraded: false }
    return { downgraded: true }
  }

  // 判断「装出来的版本与目录要的那个**不是同一个**」—— 即 RESOLVED_VERSION_MISMATCH。
  //
  // ⚠️ 为什么不并进 downgradedBy：那条管的方向是「相对**更新前**变低了」，这条管的是「相对**目录目标**
  //    不是它」。二者不等价，最典型的是「原地不动却以为升了」——`pnpm add` 时 registry 给了个比目录
  //    记录的更新的版本，pnpm 报成功、磁盘真的变成了 1.9.0，但它其实想要 1.8.0。
  //
  // ⚠️ **方向不对称，这是关键**：只有「实际 < 目标」才算失败。
  //    「实际 > 目标」是好的结果 —— 目录里的版本号是快照，registry 早已往前走，
  //    `pnpm add spec` 按 spec 解析出更高版本本来就正常。把它判成失败等于拦掉正常的安装。
  //    与 dsh-market 的 targetMismatch 判定同口径（它的注释原文：only BELOW the target counts）。
  //
  // 拿不到实际版本、或目标不是可解析的版本号（目录给的可能是 `latest` / 空 / range）时一律不判
  // —— 无从比较就不能猜，宁可漏报（同 updateState / downgradedBy 的保守优先口径）。
  function mismatchResolved(target, actual) {
    const t = dshMarket.parseVer(target)
    const a = dshMarket.parseVer(actual)
    if (!t || !a) return { mismatch: false }
    // cmpVer(actual, target) < 0 → 实际比目标低，才是不匹配
    return { mismatch: dshMarket.cmpVer(actual, target) < 0 }
  }

  // ── DSH 宿主兼容性（见 lib/dsh-host-compat.js）──

  // 当前宿主的 DSH 版本。拿不到就返 ''，调用方必须**跳过联网**（无版本无从判定）。
  //
  // ⚠️ 复用 diagnostics.readEnv() 而不是自己读快照：那边已经把「resolved / installed /
  //    globalVersion」三级回退写好了，而且诊断卡显示的版本就是它 —— 两处各读一份必然
  //    出现「诊断说 0.1.6、兼容性按 0.1.7 判」这种自相矛盾。
  function hostDshVersion() {
    try { return String(diagnostics.readEnv().dshVersion || '').trim() } catch (err) { logErr('[whale][dsh-market] 读宿主 dsh 版本失败', (err && err.message) || ''); return '' }
  }

  // 目录条目 → 可拉 manifest 的包名。
  //
  // ⚠️ 为什么不能用 entry.npm 兜底：github / tarball 来源的安装 spec（占目录 48.6%）
  //    npm 字段是 null，拿这些去 registry 查会 404 → 被判 unavailable → 满屏 unknown。
  //    只认能从 spec 里剥出**裸包名**的那些（`name@1.2.3` / `@scope/name@^1.0.0`），
  //    其余的明确返回 ''（= 这条判不了），不做无谓的联网。
  function marketPkgNameOf(entry) {
    const e = entry && typeof entry === 'object' ? entry : {}
    const spec = dshMarket.parseInstallSpec(e.spec)
    if (dshMarket.specKindOf(spec) !== 'npm') return ''
    // 剥掉 spec 里可能带的 `@版本`。⚠️ 必须按**最后一个 `@`** 切：scope 包本身带一个 @
    //（`@scope/name@1.2.3`），按第一个切会切出空串
    const at = spec.lastIndexOf('@')
    const name = at > 0 ? spec.slice(0, at) : spec
    return dsh.validPkgName(name) || ''
  }

  // A 层拦截：dryRun 阶段判定了 incompatible 就**别让用户点下去**。
  //
  // ⚠️ 只拦「确证不兼容」（status === 'incompatible'）：
  //    · unknown（没声明 / 拉不到）**照常放行** —— 目录里近一半条目没有 DSH 声明，
  //      拦掉它们等于把插件市场废掉；而且「我们没查到」不是「不兼容」的证据。
  //    · 联网失败也照常放行 —— 网络抖一下不能变成拦路虎。
  async function enforceHostCompat(entry, opts) {
    // ⚠️ 两个形参是**历史残留**（2026-09-25 记录）：函数早先只收一个「目录条目」，加 force 时
    //    又并进来一个 opts，但全部 4 个调用点都只传一个对象（把 spec/npm/version/force 一起塞在
    //    第一个参数里）。于是 `o` 长期恒为 `{}`，force 永远读不到 —— 现象正是「点了强制安装、
    //    看了警告、按了确认，依旧被拦在写入前」。所以下面统一从 `entry` 取值，
    //    第二个形参只在显式传了对象时才作为补充（保持向后兼容，不再依赖它）。
    const e = entry && typeof entry === 'object' ? entry : {}
    const o = opts && typeof opts === 'object' ? Object.assign({}, e, opts) : e
    const pkg = marketPkgNameOf(entry)
    const host = hostDshVersion()
    // 无宿主版本 / 非 npm 来源：判不了，直接放行（也不发请求）
    if (!host || !pkg) return { blocked: false, status: 'unknown', reason: host ? 'undeclared' : 'no-host-version', requirement: '', package: pkg }
    // ⚠️ force：用户在界面上看过后果、明确选择「强制安装」时的放行开关（2026-09-25 加）。
    //    语义是「别拦了，但把结论照样算出来带回去」—— 判还是要判，界面要拿 requirement 显示
    //    「你正在强行装一个要求 ^0.1.7-rc.1 的插件」。所以这里只把 blocked 压成 false，
    //    不短路返回：后面照常联网取 facts，结论与不 force 时完全一致，只是不作为拦路依据。
    const force = o.force === true
    const registry = String(o.registry || cfgRegistry() || dshMarket.MIRROR_REGISTRY)
    const res = await dshHostCompat.lookup([pkg], { registry: registry })
    const facts = res && res.facts ? res.facts[pkg] : null
    // ⚠️ includePrerelease：dsh 宿主**每条已发布版本线都是 prerelease**（0.1.7-rc.1、0.2.0-rc.2…），
    //    按 npm 默认口径（声明未写 prerelease 就不收 prerelease 目标）会把同代 rc 宿主全判「不兼容」，
    //    市场会一片红。放宽**准入**即可，上界的 `-0` 天花板不受影响 —— 跨代（^0.1.7 遇 0.2.0-rc.2）
    //    仍正确判不兼容。与 dsh-market 上游同款口径（那边 discovery 传 true）。
    const verdict = dshHostCompat.deriveHostCompatibility(facts, host, (r, v) => dshMarket.rangeAllows(r, v, { includePrerelease: true }))
    if (verdict.status === 'incompatible') {
      return { blocked: !force, forced: force, status: verdict.status, reason: verdict.reason, requirement: verdict.requirement, package: pkg, host: host }
    }
    return { blocked: false, forced: false, status: verdict.status, reason: verdict.reason, requirement: verdict.requirement, package: pkg, host: host }
  }

  // 用户在设置里选的 registry（与目录抓取同一来源）。空则回落到内置默认源
  function cfgRegistry() {
    try {
      return String(readConfig().dshMarketRegistry || '').trim()
    } catch (err) {
      return ''
    }
  }

  // 把 enforceHostCompat 的判定压成界面要的三个字段（未知就不下发，省得前端判两遍）
  function hostCompatView(hc) {
    const h = hc && typeof hc === 'object' ? hc : {}
    return {
      status: String(h.status || 'unknown'),
      reason: String(h.reason || ''),
      requirement: String(h.requirement || ''),
      host: String(h.host || ''),
    }
  }

  // 确证不兼容时的 dryRun 返回体。
  //
  // ⚠️ 形状刻意与 ENV_NOT_READY / 快照失败那类**前置失败**一致：`ok:false` + 明确错误文案，
  //    且 **不带 `changed:true`** —— 前端就是靠「changed 才给确认按钮」这条规则自动挡住，
  //    不必让前端再认一个专门的字段（少一处前后端口径不一致的机会）。
  // ⚠️ 附 `retryable: false`：原样重试必然再失败，唯一出路是换版本 / 换插件 / 升 DSH。
  function hostBlockedResult(hc, extra) {
    const e = extra && typeof extra === 'object' ? extra : {}
    const req = String(hc.requirement || '')
    const host = String(hc.host || '')
    logErr('[whale][dsh-market] 宿主不兼容，已拦在写入前', { spec: e.spec, host: host, requirement: req })
    return Object.assign({
      ok: false,
      profile: e.profile,
      spec: e.spec,
      name: e.name,
      action: e.action,
      hostIncompatible: true,
      retryable: false,
      hostCompat: hostCompatView(hc),
      error: '确证与当前 DSH 不兼容：该插件要求 DSH ' + (req || '（范围读不到）')
        + '，而当前宿主是 ' + (host || '未知')
        + '。装上也无法加载，已拦在写入前。',
    }, e.version ? { to: String(e.version) } : {})
  }

  // 快照 note 的拼法（安装 / 更新 / 卸载 / 禁用共四类动作）。
  // 形态：`安装 dshmarket@1.2.3`。name 优先用 npm 名而不是 spec —— 目录里近一半是 github /
  //    URL（最长 214 字符），能认出「哪个包」的只有 npm 名；npm 名也没有时才用 spec，
  //    总比 note 空着好 —— 空 note 界面上整段不渲染，等于没记。
  // ⚠️ 版本拿不到就只写包名，**不留 @**：`安装 dshmarket@` 看着像被截断了。
  // ⚠️ 上限 120 字符：note 会进 manifest 与界面标题，且界面按 220px 省略号截断；
  //    spec 那一档可能很长，截一下免得整块 manifest 被一条 URL 撑开。
  const SNAP_NOTE_MAX = 120

  function snapNote(action, name, version) {
    const n = String(name == null ? '' : name).trim()
    const v = String(version == null ? '' : version).trim()
    const s = v ? action + ' ' + n + '@' + v : action + ' ' + n
    return s.length > SNAP_NOTE_MAX ? s.slice(0, SNAP_NOTE_MAX - 1) + '…' : s
  }

  // 取一个已装命中项的**实装版本**（node_modules 里的真实 version），拿不到返 ''。
  // ⚠️ 每次调用都重新读表：更新完成后版本会变，不能缓存旧值。
  function realizedOf(profile, hit, spec) {
    const versions = dsh.installedVersions(profile)
    if (hit && hit.key && versions[hit.key]) return String(versions[hit.key])
    return spec ? dshMarket.realizedVersionBySpec(versions, spec) : ''
  }

  // 安装/更新成功后，判「它到底生效了没有」（第五道校验，返回 Promise）。
  //
  // ⚠️ 为什么必须在「依赖回读正确」之后再走这一步：「装了」和「生效」是两个命名空间
  //    （依赖名 ≠ bundles 挂载名 ≠ patch 组装 id）。过去只验到「依赖在 + 版本对」，
  //    于是「装了但被 dsh 跳过」（本机实测 dsh-find-plugin 因 peerDependencies 不兼容被
  //    skip）会被报成「已安装成功」，用户回 dsh 一看插件没出现。见 dsh-dump.js
  //    `verifyActivation` 的五态说明。
  //
  // ⚠️ 这里**强制重跑一次生效树**（不吃 60s 缓存）：缓存十有八九是安装**之前**的，
  //    拿它判会把刚装的插件误报成 shadowed。单跑生效树（不跑默认树）省一半时间，
  //    8s 上限；失败不阻断 —— 结论退到 unknown，比报一个错的「已生效」诚实。
  //
  // ⚠️ 只看**这一个包**：不重跑整卡，不影响其它 UI；返回 `activation` 交给结果卡渲染。
  function activationOf(profile, npm, installAt) {
    const pkg = String(npm == null ? '' : npm).trim()
    if (!pkg) {
      // 没有 npm 名（纯 github:/tarball 来源）时，用 spec 反查不出来 —— 明确 unknown，
      // 让界面走「装好了但无法确认生效」的措辞，而不是假装 active
      return Promise.resolve({ state: 'unknown', pkg: '', reason: '该来源没有可用的 npm 包名，无法核对生效状态' })
    }
    return new Promise((resolve) => {
      // ⚠️ `at` 取「本次转储**发起**的时刻」，不是转储返回后的时刻：
      //    verifyActivation 拿它跟 installAt 比，判「这份树是不是安装前的旧状态」。
      //    若取返回后的 Date.now()，at 恒 > installAt（安装发起更早），那条兜底永不触发 ——
      //    一旦将来改成复用缓存转储，就会把「缓存陈旧」误报成 shadowed（假阴性）。
      //    取发起时刻后语义才成立：强跑新转储时 at 仍晚于 installAt（不触发，正确），
      //    真拿到旧快照时 at < installAt（触发 pending，正确）。
      const atStarted = Date.now()
      dshDump.dumpEffective(profile, (err, out, errOut) => {
        if (err) {
          logErr('[whale][dsh-market] 生效校验读转储失败（降级为 unknown）', (err && err.message) || '')
          return resolve({ state: 'unknown', pkg: pkg, reason: (err && err.message) || '读取配置转储失败' })
        }
        const parsed = dshDump.parseDump(out)
        const dump = {
          ok: true,
          at: atStarted,
          unparsed: !parsed.sections.length,
          bundles: dshDump.sectionBundles(parsed),
          skipped: dshDump.parseSkipWarnings(out + '\n' + (errOut || '')),
        }
        resolve(dshDump.verifyActivation(pkg, dump, installAt))
      })
    })
  }


  // ── pnpm 失败分类 + 窄口径一次性重试（P2，见 lib/pnpm-compat.js）──
  //
  // ⚠️ 为什么要把「分类结论」带进安装/更新的返回体：三个调用点（安装 / 更新 / 卸载）过去只回
  //    「退出码 N + 详见日志」，用户得自己去日志里认 `ERR_PNPM_*`。分类之后，界面能直接说清
  //    「是什么原因、下一步做什么」，这才是这次改动的全部目的。
  //
  // ⚠️ 自动重试的边界（重要，别扩）：
  //    · 只重试 pnpm-compat 白名单里的两类（网络抖动 / 超时），外加「workspace 已存在时的 root-add」；
  //    · **绝不**自动放行 release-age（上游也明确拒绝）、**绝不**自动写 allowBuilds / 改白名单 / 改 registry 超时；
  //    · **绝不**用 `install --no-frozen-lockfile` 之类的全量 install 当补救（30 分钟硬超时会把界面钉死）；
  //    · 只重试**一次** —— 第二次还失败就如实报错，不把它变成无限重试把界面卡住。
  //    重试前的「是否真的有 pnpm-workspace.yaml」必须**读盘**确认：无条件补 `-w` 会撞
  //    ERR_PNPM_NOT_A_WORKSPACE（没有 workspace 时 `-w` 反而让 pnpm 报错）。
  // ⚠️ 定位口径必须与 blockedByPolicy / dsh 的 profileDir 一致（都走 dshHome → profiles/<p>）。
  //    这里**不用 dsh.profileDir**：它没在 dsh.js 的 module.exports 里导出，经 Proxy 取到的是
  //    undefined，调用会抛 TypeError 被 catch 吃成 false —— 表现为「root-add 的 -w 补参永不触发」
  //    这种静默失效。dshBackup.dshHome() 已导出且与 dsh 内部同一口径。
  function hasPnpmWorkspace(profile) {
    try {
      const home = dshBackup.dshHome()
      if (!home) return false
      const dir = path.join(home, 'profiles', String(profile || 'web'))
      return fs.existsSync(path.join(dir, 'pnpm-workspace.yaml')) || fs.existsSync(path.join(dir, 'pnpm-workspace.yml'))
    } catch (err) {
      return false
    }
  }

  // 跑一次插件操作，认不出 / 不值得重试时原样返回；值得时**带修正参数重试一次**。
  //
  // run 的签名：run(extraArgs) → Promise<{ code, ok, out, err }>。
  //   extraArgs 是「这次重试额外要加的参数」，首跑传 []；重试时由本函数按码给出：
  //     · root-add 且 workspace 存在 → ['-w']
  //     · 网络抖动 / 超时 → []（同 argv 重试，靠 pnpm 自身重连即可）
  //
  // 返回 { r, cls, retried }：
  //   r     —— 最终那次 run() 的结果（首跑成功就是首跑那次的）
  //   cls   —— 最终结果的分类（成功时为 { code: null, retryable: false, ... }）
  //   retried —— 是否真的发生了第二次调用（界面据此可显示「已自动重试」）
  function runPnpmWithCompat(profile, run) {
    return run([]).then((first) => {
      if (first && first.ok) return { r: first, cls: pnpmCompat.classifyPnpmFailure('', 0), retried: false }
      const cls = pnpmCompat.classifyPnpmFailure((first && (first.out || first.err)) || '', first && first.code)
      const canRetry = pnpmCompat.shouldAutoRetryOnce(cls, { hasWorkspaceFile: hasPnpmWorkspace(profile) })
      if (!canRetry) return { r: first, cls: cls, retried: false }
      const extra = cls.code === 'root-add' ? ['-w'] : []
      // ⚠️ 重试前留痕：用户在看「正在安装…」时，日志里要能看出「这是第二次」，
      //    否则两次 pnpm 输出连着打会让人以为是同一次刷了两遍
      log('[whale][dsh-market] pnpm 失败（' + cls.code + '），按分类自动重试一次')
      return run(extra).then((second) => {
        const cls2 = second && second.ok
          ? pnpmCompat.classifyPnpmFailure('', 0)
          : pnpmCompat.classifyPnpmFailure((second && (second.out || second.err)) || '', second && second.code)
        return { r: second, cls: cls2, retried: true }
      })
    })
  }

  // 把分类结论拼成给用户看的一段话。认不出时返 ''（调用方回落到原来的「详见日志」文案）。
  function compatText(cls) {
    const c = cls && typeof cls === 'object' ? cls : {}
    if (!c.code) return ''
    const parts = []
    if (c.reason) parts.push(c.reason)
    if (c.hint) parts.push('建议：' + c.hint)
    return parts.join('\n')
  }


  // 把完整包名对回到「用户实际写在 patch 里的那个 id」（可能是去掉 scope 的短名）
  function shortName(fullName, installed) {
    const full = String(fullName || '')
    const map = installed && typeof installed === 'object' ? installed : {}
    if (map[full]) return full
    const slash = full.indexOf('/')
    const short = slash >= 0 ? full.slice(slash + 1) : full
    return map[short] ? short : full
  }

  // ── 卸载后的 patch 清理（对齐上游 dsh-market #799）──
  // 在 `pnpm remove` **之前**把「这个包到底在 patch 里占了哪几个 id」采下来。
  //
  // 为什么不能卸载后再算：条目 id 是**用户当初手写进 patch 的名字**（可能是去 scope 的短名，
  // 也可能与包名完全无关），卸载后包名从 profile/package.json 消失，反查的锚点就没了。
  // 两个来源：
  //   · `oid`：界面 dryRun 时算好的那个 id（最准，直接采信）
  //   · 已装清单里这个包对应的短名（`shortName`），以及包名本身
  function patchRowsOf(profile, npm, oid) {
    const out = {}
    const add = (v) => {
      const s = String(v == null ? '' : v).trim()
      if (s) out[s] = true
    }
    add(oid)
    add(npm)
    let installed = {}
    try {
      installed = dsh.installedDeps(profile) || {}
    } catch (err) {
      // 读 profile 失败不致命：拿不到短名映射就只清包名与 oid 两个候选
      logErr('[whale][dsh-market] 卸载前读已装清单失败（patch 清理可能不完整）', (err && err.message) || String(err))
    }
    if (npm && installed[npm]) add(shortName(npm, installed))
    // 只保留 patch 里**真的存在**的 id：免得把「包名恰好等于别的插件 id」这种情况误删
    const file = dshPatchPath(profile)
    if (!file) return []
    const r = readTextSafe(file, '')
    if (!r.ok) return []
    const parsed = parsePatch(r.text)
    const ids = []
    for (let i = 0; i < parsed.items.length; i++) {
      const id = parsed.items[i].id
      if (out[id] && ids.indexOf(id) < 0) ids.push(id)
    }
    return ids
  }

  // 卸载成功后清掉这些 id 的所有条目段。
  // 返回结构化结论（`{ ok, removed, ids, error? }`），由 UI 决定要不要提示 —— 不抛错：
  // 包已经卸掉了，这里失败最多是「patch 里剩几条死条目」，回滚反而是更糟的结果。
  function cleanupPatchRows(profile, ids) {
    const list = Array.isArray(ids) ? ids : []
    if (!list.length) return { ok: true, removed: 0, ids: [] }
    const file = dshPatchPath(profile)
    if (!file) return { ok: false, removed: 0, ids: list, error: '找不到 dsh 配置目录' }
    const r = readTextSafe(file, '')
    if (!r.ok) return { ok: false, removed: 0, ids: list, error: '读取 patch 文件失败' }
    const res = removePatchItem(r.text, list)
    if (!res.ok) {
      logErr('[whale][dsh-market] 卸载后清理 patch 失败', (res.error || '') + ' ids=' + list.join(','))
      return { ok: false, removed: 0, ids: list, error: res.error || '无法生成新的 patch 内容' }
    }
    if (!res.changed) return { ok: true, removed: 0, ids: list }
    const w = writeFileAtomicSync(file, res.text, 'utf8')
    if (!w.ok) {
      logErr('[whale][dsh-market] 卸载后写 patch 失败', w.error)
      return { ok: false, removed: 0, ids: list, error: w.error }
    }
    // 同 E2 / E3：写完回读，确认这些 id 真的一条不剩（V2：dsh 对写坏的 patch 不报错）
    const back = readTextSafe(file, '')
    const left = back.ok ? parsePatch(back.text).items.filter((it) => list.indexOf(it.id) >= 0) : null
    if (!left || left.length) {
      logErr('[whale][dsh-market] 卸载后清理 patch 回读不符', list.join(','))
      return { ok: false, removed: res.removed, ids: list, error: '写入后校验未通过' }
    }
    log('[whale][dsh-market] 已清理卸载插件的 patch 条目', list.join(','))
    return { ok: true, removed: res.removed, ids: list }
  }

  // 按 spec 反查 profile/package.json 里那个**真实的键名**。
  // matchInstalledBySpec 只回答「装了没有」，卸载 / 禁用要的是键本身（见 marketUninstall 注释）。
  // 找不到返回 ''。
  function realDepKey(profile, spec) {
    const deps = dsh.installedDeps(profile)
    const keys = Object.keys(deps)
    for (let i = 0; i < keys.length; i++) {
      // 逐个键拿去问 matchInstalledBySpec：命中就说明这个键就是我们要找的那个
      // （用单键对象包一层，复用同一套归一逻辑，避免这里再抄一遍候选规则）
      const one = {}
      one[keys[i]] = 'x'
      if (dshMarket.matchInstalledBySpec(one, spec)) return dsh.validPkgName(keys[i]) || keys[i]
    }
    return ''
  }

  return {
    // 门面键（装配层按同名转发）
    marketCheckUpdates,
    marketRegistryLatest,
    hostDshVersion,
    downgradedBy,
    mismatchResolved,
    tailLines,
    parseAllowBuilds,
    // 装配层内部用的（装 / 卸 / 更新 / 兼容巡检 / 门面的 dshHostCompatCheck）
    profileBundles,
    pluginManifest,
    pluginEvidence,
    isUpdatablePlugin,
    notAPluginResult,
    blockedByPolicy,
    marketPkgNameOf,
    cfgRegistry,
    hostCompatView,
    hostBlockedResult,
    snapNote,
    realizedOf,
    activationOf,
    hasPnpmWorkspace,
    runPnpmWithCompat,
    compatText,
    enforceHostCompat,
    shortName,
    patchRowsOf,
    cleanupPatchRows,
    realDepKey,
  }
}

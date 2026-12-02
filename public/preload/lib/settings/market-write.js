/*
 * settings 域模块：dsh 插件市场的**写路径**（P1 宿主切面第二十一域）。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4），方法体与注释一字未改。
 * 装 / 更新 / 卸三条都是「三段式写法」：dryRun 预览 → 用户确认 → 写前建 profile 快照 →
 * 跑 pnpm → 回读核验（package.json / node_modules / 激活状态）。dryRun 的**单据组装**已拆到
 * settings/market-plan.js（体积棘轮），本模块只做上下文归一与真写编排。
 * 与 market-read（只读）、market-compat（检测 / 兼容 / 纯判定）、market-parse（纯字符串解析）
 * 合成市场整片。
 *
 * 导出（装配层门面按同名转发）：marketInstall / marketUpdate / marketUninstall
 *   内部：installWrite / updateAfterCompat（真写段，分别被 marketInstall / marketUpdate 的
 *   enforceHostCompat().then 调用），不挂门面。
 *
 * 依赖只向上：`dsh-market`（纯判定 / 解析叶子，1321 行）**不顶层 require，由装配层注入**：
 * 它是设置页求值期最后一个被拖进来的重模块（约 1000 行解析），本地实测 eval 66.8ms 里占了大头。
 * `dsh`（300KB+ 核心）与 `dsh-backup`（快照）照约定同样由装配层注入惰性代理；
 * market-compat 的判定函数与 market-read 的 marketStatus、dsh-patch 的 toggleDshPatchItem
 * 都按位置参数注入 —— 域模块不直接 require 同层工厂（避免同层横向依赖）。
 * 域内**不得** require 上级的 dsh，也不得 require 装配层。
 */
const { log, logErr } = require('../log')
const { validProfile } = require('../util')
// 安装预检（dryRun）单据组装单独成文件：只组装返回体，不写盘、不起进程。
const createMarketPlan = require('./market-plan')

module.exports = ({
  dsh, dshMarket, dshBackup, toggleDshPatchItem, marketStatus,
  enforceHostCompat, hostBlockedResult, hostCompatView, snapNote, realizedOf, activationOf,
  runPnpmWithCompat, compatText, tailLines, parseAllowBuilds, blockedByPolicy,
  downgradedBy, mismatchResolved, shortName, patchRowsOf, cleanupPatchRows, realDepKey,
  pluginEvidence, isUpdatablePlugin, notAPluginResult,
}) => {
const { planInstall } = createMarketPlan({
  dsh, dshMarket, enforceHostCompat, hostBlockedResult, realizedOf, hostCompatView,
})
// 安装一个插件（三段式写法的第二阶段）。
// opts = { profile?, spec: string, npm?: string, name?: string, needsBuild?, dryRun? }
//
// ⚠️ 装的是 **spec**（目录给的 install 字段剥出来的原话），不是 npm 字段：
//    实测 4183 条目录里 2033 条（48.6%）npm 为 null，spec 是 `github:owner/repo`
//    或远端 tgz 地址 —— npm / pnpm 都原生支持这两种形态，不给按钮等于砍掉近一半目录。
function marketInstall(opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  const profile = String(o.profile || 'web')
  const spec = dsh.validPkgSpec(o.spec !== undefined ? o.spec : o.npm)
  if (!spec) return { ok: false, error: '不是可安装的 spec（只认包名 / github:owner/repo / https 地址）：' + String(o.spec || o.npm || '（空）') }
  // 展示名优先用目录 entry 名（带 `#子包` 后缀的那个），没有才退化到 spec
  const label = String(o.name || o.npm || spec)
  // 归一出的 npm 名（有则用于回读核验；github/tarball 没有，靠 installSpec 反查）
  const npm = dsh.validPkgName(o.npm) || ''
  const needsBuild = o.needsBuild === true
  // 目录条目带的版本号（github / tarball 条目常为 null，那就不参与判定）
  const catalogVersion = String(o.version == null ? '' : o.version).trim()
  // ⚠️ exact=true：「装到指定的这一版」而非「按原 spec 重装」（2026-09-25 新增）。
  //
  // 为什么必须单开一条路：按原 spec 重装对「升到最新」**根本无效** —— profile 的
  // pnpm-lock.yaml 里锁着 `specifier: ^1.62.0 / version: 1.62.0`，`pnpm add dshmarket`
  // 会命中锁文件、原样复用 1.62.0。而目录是每日快照，它记的版本还可能更旧。
  // 所以只能把**确切版本**拼进 spec：`dshmarket@1.65.1`。pnpm 见到精确版本会改写
  // lock（这正是「更新」做不到的事）。
  //
  // ⚠️ 只对 npm 来源开放：要用到「裸包名 + 版本」。github / tarball 的 spec 形态里
  //    塞版本号没有意义（`github:a/b@1.0.0` 不是 pnpm 认的写法），所以这里直接拒绝，
  //    而不是拼出一个必然失败的字符串。
  const exact = o.exact === true
  const targetVersion = String(o.targetVersion == null ? '' : o.targetVersion).trim()
  let runSpec = spec
  if (exact) {
    // 裸包名从 npm 字段取（spec 可能是别名 / 子包路径，不能当包名用）
    const pinName = dsh.validPkgName(o.npm) || dsh.validPkgName(spec)
    const pinVer = /^\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?$/.test(targetVersion) ? targetVersion : ''
    if (!pinName || !pinVer) {
      return {
        ok: false,
        error: '安装指定版本需要「裸 npm 包名 + 确切版本号」（只在 npm 来源上可用）：'
          + '包名 ' + (pinName || String(o.npm || spec) || '（空）') + '，版本 ' + (targetVersion || '（空）'),
      }
    }
    runSpec = pinName + '@' + pinVer
  }

  // dryRun：只说清「准备执行什么」，不跑 npm 也不建快照
  if (o.dryRun === true) {
    return planInstall(o, {
      profile: profile, spec: spec, npm: npm, label: label, needsBuild: needsBuild,
      catalogVersion: catalogVersion, exact: exact, targetVersion: targetVersion, runSpec: runSpec,
    })
  }
  // ⚠️ dsh.globalDsh() 是**同步调用**，且发生在返回 Promise 之前。若宿主函数缺失
  //    （实测 2026-09-25：界面报 `dsh.globalDsh is not a function`，因为 uTools 里还挂着
  //    改动前的旧 preload），异常会直接冒到调用方，`.then` 链根本挂不上 ——
  //    按钮永久卡在「正在安装…」、计时器永不停。这里只是一句告警日志，包起来即可。
  try {
    if (dsh.globalDsh()) {
      // 与主安装链路同一取舍：有全局 dsh 时 pnpm 装插件的目标目录取决于 dsh 从哪加载，
      // 这里只警告不阻断 —— 用户确实可能故意两个都装
      log('[whale][dsh-market] 检测到全局 dsh，插件将装进 profile 目录', profile)
    }
  } catch (err) {
    logErr('[whale][dsh-market] 检测全局 dsh 失败（不影响安装）', (err && err.message) || String(err))
  }

  // ⚠️ 建快照期间 pnpm 还没起（`state.lastCmd` 要等 runPnpm 里的 setCmd 才写），
  //    用户 2026-09-25 实测反馈「等了好久，不知道什么情况，也不知道有没有在安装」——
  //    进度区那时只能显示一句静态提示，日志卡更是空白，看起来像卡死。所以每一步动手前
  //    先往 dsh 的日志流里播一条阶段说明，让「运行详情」有东西可看。
  //
  // ⚠️ 用 safeNote 而不是直接 dsh.note：本函数是**同步返回 Promise** 的，若 note 抛异常
  //    （最典型是 uTools 里还挂着旧 preload、dsh.note 尚不存在），异常会在返回 Promise
  //    之前冒出来 —— 调用方 `.then` 链挂不上，界面永久卡在「正在安装…」。
  //    阶段旁白只是观感增强，绝不能因为它把整条安装链路拽塌。
  const safeNote = (t) => { try { return dsh.note(t) } catch (err) { logErr('[whale][dsh-market] 播阶段旁白失败（不影响安装）', (err && err.message) || String(err)) } }

  // ⚠️ 真写**必须自己再过一遍兼容闸**（2026-09-25 加）：dryRun 与真写是宿主上的两次独立调用
  //    （界面先 dryRun 拿单据、用户点头后再调一次真写），dryRun 放行过不代表这次也放行。
  //    更要紧的是反向情形：用户点了「仍要强制安装」，界面把 force 带回来了 —— 若真写不读 force，
  //    他看完成功单据点确认，却照样被拦在写入前，比一开始就不给这个按钮更糟。
  //    放行之后的所有动作抽进 installWrite，与 updateAfterCompat 同一手法，只为让这条 then 保持扁平。
  return enforceHostCompat(Object.assign({}, o, { spec: spec })).then((hc) => {
    if (hc.blocked) {
      return hostBlockedResult(hc, { profile: profile, spec: spec, name: label, action: 'install', version: catalogVersion })
    }
    return installWrite(o, {
      profile: profile, spec: spec, label: label, npm: npm, needsBuild: needsBuild,
      runSpec: runSpec, exact: exact, targetVersion: targetVersion,
      safeNote: safeNote,
      hostIncompatible: hc.status === 'incompatible', hostForced: hc.forced === true,
    })
  })
}

// marketInstall 真写在过了兼容闸之后的全部动作：快照 → installPluginPkg → 三道回读校验。
// 逻辑本身与早先完全一致，只是从 marketInstall 里搬出来（兼容闸需要它成为被调用者）。
function installWrite(o, ctx) {
  const profile = ctx.profile
  const spec = ctx.spec
  const label = ctx.label
  const npm = ctx.npm
  const needsBuild = ctx.needsBuild
  const runSpec = ctx.runSpec
  const exact = ctx.exact
  const targetVersion = ctx.targetVersion
  const safeNote = ctx.safeNote
  safeNote('开始安装 ' + runSpec + '：先建 profile 快照（备份 package.json 等，随后才起 pnpm）')
  // npm 名优先（比 `github:owner/repo` 这类 spec 好认），版本用 dryRun 传下来的目标版本
  const snap = dshBackup.createSnapshot({
    profile: profile,
    reason: 'before-market-install',
    note: snapNote('安装', npm || spec, targetVersion),
  })
  if (!snap.ok) {
    logErr('[whale][dsh-market] 快照失败，已中止安装', snap.error || '')
    safeNote('建快照失败，已中止安装：' + (snap.error || '未知错误'))
    return Promise.resolve({ ok: false, error: '建快照失败，已中止安装：' + (snap.error || '未知错误') })
  }
  safeNote('快照已建（' + snap.dirName + '），开始起 pnpm 进程')
  // 装之前的实装版本，供结果卡画 `旧 → 新`。必须在跑 pnpm **之前**读，
  // 跑完再读就是新的了（见 return 里 from 的注释）
  const fromBefore = (function () {
    const before = dsh.installedDeps(profile)
    const h = dshMarket.matchInstalledBySpec(before, spec) || (npm ? dshMarket.matchDepByNpm(before, npm) : null)
    return realizedOf(profile, h, spec) || (h && h.depVersion) || ''
  })()
  return runPnpmWithCompat(profile, (extra) => dsh.installPluginPkg(profile, runSpec, extra)).then((res) => {
    const r = res.r
    if (!r.ok) {
      logErr('[whale][dsh-market] 安装失败', runSpec + ' 退出码 ' + r.code + ' ' + (r.err || '') + (res.cls.code ? ' [' + res.cls.code + ']' : ''))
      // 「需构建」这一档把 dsh / pnpm 的 allowBuilds 原文交给界面 —— 用户照着写一遍
      // 再点一次即可，不必自己翻日志找那把带 commit hash 的 key
      const build = needsBuild ? parseAllowBuilds(r.out || '') : null
      // ⚠️ retryable 口径（P2）：同更新链路，见那边注释。认不出的失败不给重试按钮（没证据说重试有用）
      const retryable = !build && (res.cls.code ? res.cls.retryable : true)
      const why = compatText(res.cls)
      return {
        ok: false,
        spec: spec,
        name: label,
        error: '安装失败（退出码 ' + r.code + '）' + (res.retried ? '（已自动重试一次）' : '')
          + (why ? '：' + why : '：详见「日志」卡'),
        tail: tailLines(r.out || r.err || ''),
        // 需构建被拦时先改 allowBuilds 才能重试成功，原样重试必然再失败
        retryable: retryable,
        failureCode: res.cls.code || '',
        autoRetried: res.retried === true,
        snapshot: snap.dirName,
        allowBuilds: build,
      }
    }
    // ⚠️ 不信任「pnpm 退出码 0 = 装好了」：回读 profile/package.json 确认依赖真的出现了。
    // 与 dsh-patch 写后回读同一个理由 —— V2 已证明写坏的东西不会报错。
    // ⚠️ 回读仍用**原 spec**（不是 runSpec）：`pkg@1.2.3` 这个带版本的串在 package.json 里
    //    存的是**键名**，拿带版本的串去匹配键必然对不上（会误报「没装进去」）。
    //    用 spec 反查，github/tarball 的键名也由它归一（npm 字段对不上那类来源）。
    const after = dsh.installedDeps(profile)
    const hit = dshMarket.matchInstalledBySpec(after, spec) || (npm ? dshMarket.matchDepByNpm(after, npm) : null)
    if (!hit) {
      logErr('[whale][dsh-market] 安装后回读校验不符', spec)
      return {
        ok: false,
        spec: spec,
        name: label,
        error: 'pnpm 报告成功，但 ' + spec + ' 没出现在 profile/package.json 里（已保留快照，可回滚）',
        snapshot: snap.dirName,
      }
    }
    // ⚠️ exact 模式多一道校验：**实装版本必须等于要的那个版本**。
    //    只凭上面「键名出现」不够 —— 键早就在了（本来已装），真正要确认的是「版本真的换了」。
    //    而 pnpm 完全可能报成功却仍留着旧版本（供应链策略 / registry 解析），
    //    不校验就会显示「已安装 @1.65.1」而磁盘上还是 1.62.0。
    const got = realizedOf(profile, hit, spec)
    if (exact && got !== targetVersion) {
      logErr('[whale][dsh-market] 精确安装后版本不符', { spec: spec, want: targetVersion, got: got })
      return {
        ok: false,
        spec: spec,
        name: label,
        version: got,
        expected: targetVersion,
        snapshot: snap.dirName,
        error: '没装到指定的那个版本（要 v' + targetVersion + '，实装 ' + (got || '读不到') + '）：'
          + 'pnpm 报成功但磁盘上的版本不是它 —— 可能是供应链策略挡下、或该版本已从 registry 撤下。'
          + '\n（profile 已建快照，可回滚）',
      }
    }
    // ⚠️ 回传的 version 必须是**实装版本**（`got`，读自 node_modules 的真实 version），
    //    不能用 `hit.depVersion` —— 后者是 package.json 里的**声明范围**（`^1.65.1`），
    //    界面拼出来就成了 `v^1.65.1`（2026-09-25 实测踩到：结果卡显示
    //    「已安装 dsh-market（v1.62.0 → v^1.65.1）」，精确安装的卡上冒出 caret 自相矛盾）。
    //    pnpm 把 `dshmarket@1.65.1` 写进 package.json 时会**保留成 `^1.65.1`**，所以这两个值
    //    在这个场景下必然不等 —— 实测 `got=1.65.1`、`hit.depVersion=^1.65.1`。
    //    `got` 读不到（node_modules 缺该包）才退回范围，至少给用户一个能看的串。
    const shownVersion = got || hit.depVersion || ''
    log('[whale][dsh-market] 已安装插件', { spec: spec, runSpec: runSpec, version: shownVersion, declared: hit.depVersion })
    // 第五道校验：装了 ≠ 生效（见 updateAfterCompat 同处说明与 dsh-dump.js verifyActivation）。
    // ⚠️ 只传 npm 名，不拿 spec 兜底（与 updateAfterCompat 口径一致）：纯 github:/tarball 来源
    //    没有 npm 名时，activationOf 直接退 unknown；若传 spec（`github:o/r` / `.tgz` 串），
    //    pkg 会回一个**非包名**字符串（污染 DshMarketActivation.pkg 的语义），且三源必然不命中，
    //    白跑一次转储还落个语义含糊的 pending。
    return activationOf(profile, npm, Date.now()).then((activation) => ({
      ok: true,
      spec: spec,
      npm: npm,
      name: label,
      version: shownVersion,
      // ⚠️ 带上「装之前是什么版本」（2026-09-25 加）：界面要在结果卡上画 `1.62.0 → 1.65.1`。
      //    不给它前端只能自己猜 —— 而前端手上只有目录版本（正是滞后的那个），画出来必然是错的。
      //    这里的 from 是**回读出来的实装版本**（`realizedOf`），不是 package.json 里的 range
      from: fromBefore,
      profile: profile,
      snapshot: snap.dirName,
      // ⚠️ github / tarball 来源即使装成功也**不保证 dsh 能加载**：pnpm 仍会拦 prepare 构建。
      //    界面据此提示「若加载失败，按 allowBuilds 引导再试」
      needsBuild: needsBuild,
      // ⚠️ 真写也照样把兼容结论带回去（2026-09-25 加）：force 只是不拦，结论没变。
      //    界面用它把成功卡切成「强行装上了，若加载失败先回滚快照」的措辞
      hostIncompatible: ctx.hostIncompatible === true,
      hostForced: ctx.hostForced === true,
      // 装完必须让 dsh 重新加载才生效，但重启会掐掉正在跑的会话 —— 交给用户点按钮
      needsRestart: true,
      activation: activation,
    }))
  })
}

// 更新一个已装插件。opts = { profile?, spec, npm?, name?, dryRun? }
//
// ⚠️ 更新 = **按目录的 install spec 重装一次**，而不是 `pnpm update`：
//    · `pnpm update` 只会在**声明范围内**升（`^0.5.11` 升不到 0.6.0），而「有更新」的定义
//      正是「超出声明范围」—— 用它更新会永远更新不到，等于没实现。
//    · 用目录 spec 重装，pnpm 会把 package.json 里的范围**改写**成新版本的写法，
//      这恰好是用户期望的「升到市场里那个版本」。
//    代价：github / tarball 来源装的就是最新 commit，本来也没什么可升的（它们 state 多为 unknown）。
//
// ⚠️ 与安装走同一条链路（快照 → pnpm add → 回读核验），只是快照 reason 与文案不同 ——
//    更新失败同样能回滚，不应为省一个分支而让更新走没有快照的路。
function marketUpdate(opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  const profile = String(o.profile || 'web')
  const pf = validProfile(profile) || 'web' // 只进提示文案，脏值不回显
  const spec = dsh.validPkgSpec(o.spec !== undefined ? o.spec : o.npm)
  if (!spec) return { ok: false, error: '不是可更新的 spec：' + String(o.spec || o.npm || '（空）') }
  const label = String(o.name || o.npm || spec)
  // ⚠️ npm 名要放过来自界面的**完整包名**（`@scope/x`），不能退化成 o.npm 的用途混淆：
  //    v1.7.1 起前端在 update 链路也带 npmName（原先只有 install 带），界面才能显示
  //    「<包名> 的版本范围」而不是拿 spec 当包名。validPkgName 挡掉 `github:` / URL 形态。
  const npm = dsh.validPkgName(o.npm) || ''

  // ── 前置拒绝：它不是插件，更新通道装不了它 ──
  // 与 marketCheckUpdates 用的是同一个判定（同一份证据采集），所以「界面不给更新按钮」与
  // 「即使被调到也不写盘」是同一句话的两个落点 —— 只做前者，用户从别处（历史操作、别的入口）
  // 调过来照样会跑一次 pnpm add，装完仍然不是插件。
  //
  // ⚠️ 文案必须说清「什么都没改」：过去这类操作在 dsh 侧表现为「更新后插件消失」，
  //    用户第一反应是配置被弄坏了、要去找快照回滚。这里一行都没写，得先把这句话说明白。
  const guarded = (() => {
    const deps = dsh.installedDeps(profile)
    const hit = dshMarket.matchInstalledBySpec(deps, spec) || (npm ? dshMarket.matchDepByNpm(deps, npm) : null)
    if (!hit) return null
    const ev = pluginEvidence(profile)
    if (isUpdatablePlugin(profile, hit.key, ev)) return null
    return notAPluginResult(hit.key, label, profile, spec)
  })()
  if (guarded) {
    log('[whale][dsh-market] 拒绝更新纯依赖（不是插件）', guarded.error)
    return o.dryRun === true ? Object.assign({ dryRun: true, action: 'not-a-plugin', changed: false }, guarded) : guarded
  }

  if (o.dryRun === true) {
    return enforceHostCompat(o).then((hc) => {
      if (hc.blocked) return hostBlockedResult(hc, { profile: profile, spec: spec, name: label, action: 'update' })
      const deps = dsh.installedDeps(profile)
      const hit = dshMarket.matchInstalledBySpec(deps, spec) || (npm ? dshMarket.matchDepByNpm(deps, npm) : null)
      if (!hit) {
        return { ok: true, dryRun: true, profile: profile, spec: spec, name: label, action: 'not-installed', changed: false, message: label + ' 不在 profile 依赖里，无需更新', hostCompat: hostCompatView(hc) }
      }
      // from 用**实装版本**：用户要看的是「我现在装的是哪个版本」，不是声明范围。
      // ⚠️ 不退回 hit.depVersion（那是 `^0.5.11` 这类范围），拿不到就明确说未知
      const from = realizedOf(profile, hit, spec)
      return {
        ok: true,
        dryRun: true,
        profile: profile,
        spec: spec,
        name: label,
        action: 'update',
        changed: true,
        from: from,
        // ⚠️ 把目录给的版本原样回传：真写时前端会再带回来，被策略挡下时才能拼出
        //    「例如 `xxx@0.3.24`」这句可照抄的指引。不带回去就只能显示字面量「目标版本」（真实 bug）
        to: String(o.version == null ? '' : o.version).trim(),
        hostCompat: hostCompatView(hc),
        // ⚠️ 与 marketInstall 的 dryRun 同一口径（2026-09-25 加）：force 只把 hc.blocked 压成 false，
        //    「不兼容」这个结论本身还在。界面要靠它画警示条 —— 不然用户点了「强制安装」之后
        //    看到的是一张普通确认单，完全看不出自己正在做一件「装上大概率加载不了」的事。
        hostIncompatible: hc.status === 'incompatible',
        hostForced: hc.forced === true,
        message: '将执行 pnpm add --dir <profiles/' + pf + '> ' + spec
          + '\n当前版本：' + (from || '读不到实装版本（声明范围是 ' + (hit.depVersion || '无') + '）')
          + ' —— 重装会把声明改写成目录给的版本'
          + (hc.status === 'incompatible'
            ? '\n⚠️ 已忽略宿主兼容性检查（强制安装）：该插件要求 DSH ' + (hc.requirement || '（范围读不到）')
              + '，当前宿主是 ' + (hc.host || '未知') + ' —— 装上很可能无法加载。'
            : ''),
      }
    })
  }

  // mirror of marketInstall: dryRun 过了不代表真写能过 —— 那是两次独立调用
  return enforceHostCompat(o).then((hc) => {
    if (hc.blocked) return hostBlockedResult(hc, { profile: profile, spec: spec, name: label, action: 'update', version: o.version })
    return updateAfterCompat(o, {
      profile: profile, spec: spec, label: label, npm: npm,
      hostIncompatible: hc.status === 'incompatible', hostForced: hc.forced === true,
    })
  })
}

// marketUpdate 真写在过了兼容闸之后的全部动作。抽出来只为让上面那个 enforceHostCompat
// 的 then 保持扁平 —— 逻辑本身与早先完全一致（快照 → installPluginPkg → 三道回读校验）。
function updateAfterCompat(o, ctx) {
  const profile = ctx.profile
  const spec = ctx.spec
  const label = ctx.label
  const npm = ctx.npm
  const before = dshMarket.matchInstalledBySpec(dsh.installedDeps(profile), spec) || (npm ? dshMarket.matchDepByNpm(dsh.installedDeps(profile), npm) : null)
  // ⚠️ 只取**实装版本**，拿不到就留空 —— 绝不退回 `hit.depVersion`：那是声明范围（`^0.5.11`），
  //    界面会拼成 `v^0.5.11` 这种不成立的写法。空字符串时界面走不含 from 的那条文案分支。
  const fromBefore = before ? realizedOf(profile, before, spec) : ''
  // 版本记「要升到的目标版」（dryRun 回传的 o.version），不是当前版 —— 用户翻快照时
  // 想看的是「这次动了什么」；当前版是回滚目标，已由快照文件本身承载
  const snap = dshBackup.createSnapshot({
    profile: profile,
    reason: 'before-market-update',
    note: snapNote('更新', npm || spec, String(o.version == null ? '' : o.version).trim()),
  })
  if (!snap.ok) {
    logErr('[whale][dsh-market] 快照失败，已中止更新', snap.error || '')
    return Promise.resolve({ ok: false, error: '建快照失败，已中止更新：' + (snap.error || '未知错误') })
  }
  return runPnpmWithCompat(profile, (extra) => dsh.installPluginPkg(profile, spec, extra)).then((res) => {
    const r = res.r
    if (!r.ok) {
      logErr('[whale][dsh-market] 更新失败', spec + ' 退出码 ' + r.code + ' ' + (r.err || '') + (res.cls.code ? ' [' + res.cls.code + ']' : ''))
      const build = o.needsBuild === true ? parseAllowBuilds(r.out || '') : null
      // 需构建被拦时重试前必须先改 allowBuilds，原样重试必然再失败；其余 pnpm 失败多为网络/锁文件，可重试
      // ⚠️ retryable 口径（P2）：build 或「分类明确说不可重试」时给 false —— 过去一律 !build，
      //    结果 release-age / lockfile / 认不出的失败都给了「重试」按钮，点一次白等一次
      const retryable = !build && (res.cls.code ? res.cls.retryable : true)
      const why = compatText(res.cls)
      return {
        ok: false,
        spec: spec,
        name: label,
        error: '更新失败（退出码 ' + r.code + '）' + (res.retried ? '（已自动重试一次）' : '')
          + (why ? '：' + why : '：详见「日志」卡'),
        tail: tailLines(r.out || r.err || ''),
        retryable: retryable,
        failureCode: res.cls.code || '',
        autoRetried: res.retried === true,
        snapshot: snap.dirName,
        allowBuilds: build,
      }
    }
    const after = dsh.installedDeps(profile)
    const hit = dshMarket.matchInstalledBySpec(after, spec) || (npm ? dshMarket.matchDepByNpm(after, npm) : null)
    if (!hit) {
      logErr('[whale][dsh-market] 更新后回读校验不符', spec)
      return { ok: false, spec: spec, name: label, error: 'pnpm 报告成功，但 ' + spec + ' 没出现在 profile/package.json 里（已保留快照，可回滚）', snapshot: snap.dirName }
    }
    // ⚠️ 这里必须**重新读** node_modules：不重读会拿更新前的旧版本当新版本显示
    const to = realizedOf(profile, hit, spec) || hit.depVersion
    // 目录要的那个版本（dryRun 回传 → 前端真写时带回）。拿不到就是空 —— 后面几处判定都靠它
    const aim = String(o.version == null ? '' : o.version).trim()
    const aimTxt = aim || '目标版本'
    // ⚠️ 退出码 0 还不够：pnpm 可能被 profile 的供应链策略挡下、原样没动却报成功。
    //    判据是「回读到的实装版本真的变了」，没变就不能说「已更新」—— 否则界面会显示
    //    「已更新 v1.48.0 → v1.48.0」这种荒谬结论，用户以为成功、其实一个字没改。
    const blk = blockedByPolicy(profile, fromBefore, to, r.out)
    if (blk.blocked) {
      logErr('[whale][dsh-market] 更新被供应链策略拦截，版本未变', { spec: spec, version: to, aim: aim, staleReason: blk.staleReason })
      // ⚠️ 两种「版本没动」的成因与引导**完全不同**，必须分开派发，不能都让用户去改白名单：
      //    · release-age：pnpm 认为版本太新、还在观察期 —— 正解是**等**，改白名单是绕过安全策略；
      //    · allowlist  ：白名单只放行到旧版本 —— 正解才是把目标版本加进白名单。
      //    合并成一档会让「太新」的用户照着改 yaml，改完发现没用（真实用户报过这类困惑）。
      const isAge = blk.staleReason === 'release-age'
      const heal = isAge
        ? '\n这个版本发布还太新，pnpm 的 ' + blk.policyKey + ' 观察期还没过 —— 等它满期后重试即可，不必改配置。'
          + '\n（确实要立刻装，可把 ' + aimTxt + ' 加进 ' + blk.policyFile + ' 的 minimumReleaseAgeExclude 强行放行。）'
        : '\n如需放行，请把 ' + aimTxt + ' 加进 ' + blk.policyFile + ' 的 ' + blk.policyKey
          + '（照抄这一行即可：`- ' + spec + '@' + aimTxt + '`），再重试。'
      return {
        ok: false,
        spec: spec,
        name: label,
        blocked: true,
        staleReason: blk.staleReason,
        // release-age 只需等，重试才有意义；白名单要用户先改配置，原样重试必然再失败
        retryable: isAge,
        from: fromBefore,
        version: to,
        policyFile: blk.policyFile,
        policyKey: blk.policyKey,
        snapshot: snap.dirName,
        error: 'pnpm 报成功但版本没变（仍是 v' + (to || '未知') + '）：' + (aim ? '目录给的 v' + aim + ' ' : '')
          + (isAge ? '因为发布太新，被 pnpm 的发布观察期挡下了。' : '没能装上，被 profile 的供应链策略挡下了。')
          + heal
          + '\n（profile 已建快照，可回滚）',
      }
    }
    // ⚠️ 与 `blockedByPolicy` 是**两个方向**的失败：那条管「没变」，这条管「变了但变低了」。
    //    必须在报成功**之前**判 —— 降级后旧版已经在磁盘上，说「已更新」是错的。
    //    与 dsh-market 官方 DOWNGRADE_DETECTED 同语义：不可原样重试（重试还是同一个低版本）。
    const dg = downgradedBy(fromBefore, to)
    if (dg.downgraded) {
      logErr('[whale][dsh-market] 更新后版本反而变低（疑似镜像滞后）', { spec: spec, from: fromBefore, to: to })
      return {
        ok: false,
        spec: spec,
        name: label,
        downgraded: true,
        // 原样重试还是同一个低版本，重试无用 —— 要等镜像同步
        retryable: false,
        from: fromBefore,
        version: to,
        profile: profile,
        snapshot: snap.dirName,
        error: '装上的版本比原来更低了（v' + fromBefore + ' → v' + to + '）：'
          + 'pnpm 报成功，但 registry / 镜像把它解析成了旧版本。'
          + '\n旧版本可能缺少安全修复，建议先回滚；等镜像同步后再重试。'
          + '\n（profile 已建快照，可回滚到 v' + fromBefore + '）',
      }
    }
    // ⚠️ 与上面两条都不同：这条管的是「相对**目录目标**不是它」，而不是「没变」或「相对更新前变低」。
    //    典型场景是「原地不动却以为升了」（registry 给了比目录记录的更高的版本）——
    //    此时 fromBefore < to 成立（不算降级），只靠上面两条会漏判、直接报「已更新」。
    //    口径见 mismatchResolved 注释：**只有低于目标才算失败**，高于目标是正常的好结果。
    const mm = mismatchResolved(aim, to)
    if (mm.mismatch) {
      logErr('[whale][dsh-market] 装出来的版本低于目录目标', { spec: spec, aim: aim, got: to })
      return {
        ok: false,
        spec: spec,
        name: label,
        mismatch: true,
        // 可能是镜像滞后（等同步后重试有用），也可能是目录太旧 —— 交由用户判断，故标可重试
        retryable: true,
        from: fromBefore,
        version: to,
        expected: aim,
        profile: profile,
        snapshot: snap.dirName,
        error: '装出来的不是目录要的那个版本（目录要 v' + aim + '，实际 v' + to + '）：'
          + 'pnpm 报成功，但 registry 解析出的版本低于目录记录的版本。'
          + '\n可能是镜像还没同步到这个版本 —— 稍后重试通常能拿到；'
          + '若一直如此，说明目录里的版本号已经过时（以 registry 实际发布的为准）。'
          + '\n（profile 已建快照，可回滚）',
      }
    }
    log('[whale][dsh-market] 已更新插件', { spec: spec, from: fromBefore, to: to })
    // 第五道校验：装了 ≠ 生效（可能被 dsh 因不兼容跳过）。结论只作为附加信息回传，
    // **不改 ok**：依赖已正确落盘、快照已建，这一步失败不该把「已更新」翻成失败，
    // 而是让结果卡多一句「已装好，但 dsh 跳过了它 / 需要重启生效」。
    return activationOf(profile, npm, Date.now()).then((activation) => ({
      ok: true,
      spec: spec,
      npm: npm,
      name: label,
      from: fromBefore,
      version: to,
      profile: profile,
      snapshot: snap.dirName,
      // ⚠️ 与 installWrite 同一口径（2026-09-25 加）：force 不拦，但结论要如实回传，
      //    界面据此在结果卡上补一句「这是强行装的，加载失败先回滚快照」
      hostIncompatible: ctx.hostIncompatible === true,
      hostForced: ctx.hostForced === true,
      needsRestart: true,
      activation: activation,
    }))
  })
}

// 卸载一个插件。opts = { profile?, npm?, spec?, name?, remove?, dryRun? }
//   remove !== true  → 只禁用（往 patch 写 disabled: true），包留在磁盘
//   remove === true  → pnpm remove 删磁盘包（**只删这一个包名**，不做依赖反查）
//
// ⚠️ npm 与 spec 的分工：卸载 / 禁用最终都要一个**已在 package.json 里的键名**
//    （pnpm remove 只认键；patch 条目 id 也只认键），而这个键对 github / tarball
//    来源是由包管理器归一出来的，目录里没有。所以这里若只拿到 spec，就先用 spec 反查
//    已装映射拿到真实键 —— 反查不到说明根本没装，直接按「无需卸载」处理。
function marketUninstall(opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  const profile = String(o.profile || 'web')
  const pf = validProfile(profile) || 'web' // 只进提示文案，脏值不回显
  const spec = dsh.validPkgSpec(o.spec)
  // 界面 dryRun 时已经算出的 patch 条目 id（write 时按它写，见 disabled 分支的说明）；
  // 真写会把它带回来，因为真写阶段不再有 dryRun 那份 status 可依据
  const oid = dsh.validPkgName(o.id) || ''
  let npm = dsh.validPkgName(o.npm)
  if (!npm && spec) {
    // 反查要在「键名列表」上做，而不是拿 hit 的 depVersion 猜键 ——
    // hit 只告诉我们「有这么一条」，键名还得自己从 dependencies 里取回来
    npm = realDepKey(profile, spec)
  }
  if (!npm) return { ok: false, error: '不是合法的 npm 包名：' + String(o.npm || spec || '（空）') }
  const label = String(o.name || npm)
  const remove = o.remove === true

  if (remove) {
    if (o.dryRun === true) {
      const deps = dsh.installedDeps(profile)
      const has = !!deps[npm]
      // ⚠️ dryRun 也必须回报 patch 里会顺带清掉哪些条目（P0-3）：卸载不可逆，
      //    单据上得让用户先看到「除了删包，还会删 patch 里的 X / Y」。
      //    真写那一步仍会自己重采一次 —— dryRun 与真写之间有用户点头的间隙，
      //    这期间 profile 可能被动过，真写不能拿这份旧名单当准。
      const rows = patchRowsOf(profile, npm, oid)
      return {
        ok: true,
        dryRun: true,
        remove: true,
        profile: profile,
        npm: npm,
        name: label,
        changed: has,
        action: has ? 'uninstall' : 'missing',
        patchCleanup: { ok: true, removed: 0, ids: rows },
        message: has
          ? '将从 <profiles/' + pf + '> 里删掉 ' + npm + '（pnpm remove）'
            + (rows.length ? '，并清掉 patch 里属于它的 ' + rows.length + ' 条残留（' + rows.join('、') + '）' : '')
          : npm + ' 不在 profile 依赖里，无需卸载',
      }
    }
    // ⚠️ 「这个包在 patch 里有哪些条目」必须在 `pnpm remove` **之前**采集（对齐上游 #799）：
    //    卸载后包名从 profile/package.json 消失，而条目 id 用的是**用户当初写进 patch 的名字**
    //    （可能是去 scope 的短名），事后就没法再从「已装清单」把它对回包名了。
    //    留着这些行会让 dsh 每次启动往 stderr 打一行 `patch: entry "X" not found`（V2：退出码 0、
    //    永不报错），用户完全看不见，日后重装同名插件还会莫名其妙带着旧 config。
    const ownedRows = patchRowsOf(profile, npm, oid)
    // 记「卸载 包名@版本」并带上**卸载之前**的实装版本 —— 快照建完才跑 pnpm，此时读到的
    // 还是旧版本，正是这份快照能回滚回去的那一版（见 snapNote 的注释）
    const snap = dshBackup.createSnapshot({
      profile: profile,
      reason: 'before-market-uninstall',
      note: snapNote('卸载', npm, npm),
    })
    if (!snap.ok) {
      logErr('[whale][dsh-market] 快照失败，已中止卸载', snap.error || '')
      return Promise.resolve({ ok: false, error: '建快照失败，已中止卸载：' + (snap.error || '未知错误') })
    }
    return runPnpmWithCompat(profile, (extra) => dsh.uninstallPluginPkg(profile, npm, extra)).then((res) => {
      const r = res.r
      if (!r.ok) {
        logErr('[whale][dsh-market] 卸载失败', npm + ' 退出码 ' + r.code + ' ' + (r.err || '') + (res.cls.code ? ' [' + res.cls.code + ']' : ''))
        const why = compatText(res.cls)
        return {
          ok: false,
          error: '卸载失败（退出码 ' + r.code + '）' + (res.retried ? '（已自动重试一次）' : '')
            + (why ? '：' + why : '：详见「日志」卡'),
          tail: tailLines(r.out || r.err || ''),
          // ⚠️ 卸载的 retryable 用分类结论（P2 前恒为 true）：锁类失败仍可重试，但「认不出」
          //    的失败不给重试按钮 —— 与安装/更新口径统一
          retryable: res.cls.code ? res.cls.retryable : true,
          failureCode: res.cls.code || '',
          autoRetried: res.retried === true,
          snapshot: snap.dirName,
        }
      }
      const after = dsh.installedDeps(profile)
      if (after[npm]) {
        logErr('[whale][dsh-market] 卸载后回读校验不符', npm)
        return {
          ok: false,
          error: 'pnpm 报告成功，但 ' + npm + ' 仍在 profile/package.json 里（已保留快照，可回滚）',
          retryable: true,
          snapshot: snap.dirName,
        }
      }
      log('[whale][dsh-market] 已卸载插件', npm)
      // 包已经没了，patch 里残留的条目就是死条目：顺手清掉。
      // ⚠️ 清理失败**不回滚、也不把整体判成失败** —— 包确实卸掉了，回滚只会让用户
      //    重新装回一个他刚删掉的插件。所以只把结论放在 patchCleanup 里如实回报。
      const cleanup = cleanupPatchRows(profile, ownedRows)
      return {
        ok: true, removed: true, npm: npm, name: label, profile: profile, snapshot: snap.dirName, needsRestart: true,
        patchCleanup: cleanup,
      }
    })
  }

  // 只禁用：复用 E2 的 toggle（dryRun / 快照 / 回读核验都在那一条链路上，不重写一遍）
  // ⚠️ patch 的条目 id 用**用户当前写的那个名字**（可能是短名），而不是目录给的完整包名，
  // 否则会 append 出一个新 id，等于往 dsh 里塞了一条指向不存在插件的 patch（V2：静默失效）
  const status = marketStatus({ profile: profile })
  const hit = dshMarket.matchInstalled(status.installed, npm)
  const id = hit && hit.inPatch ? shortName(npm, status.installed) : npm
  // 真写优先用界面回传的 id：真写这次调用没有 dryRun 那份 status，若照旧自己重算，
  // 一旦 profile 在这两步之间被动过（如用户手工改了 patch），写进去的 id 就可能与
  // 用户当初在单据上看到的那个不是同一个 —— 写 patch 的 id 错了等于往 dsh 里塞一条死条目
  const writeId = oid || id
  const probe = toggleDshPatchItem({ profile: profile, id: id, disabled: true, dryRun: true })
  if (o.dryRun === true) {
    if (!probe.ok) return probe
    return {
      ok: true,
      dryRun: true,
      remove: false,
      profile: profile,
      npm: npm,
      id: id,
      name: label,
      changed: probe.changed,
      action: probe.action,
      message: probe.changed
        ? '将在 patch 里把 ' + id + ' 标为 disabled: true（包保留在磁盘上）'
        : id + ' 已经是禁用状态',
    }
  }
  if (!probe.ok) return probe
  if (!probe.changed) return { ok: true, changed: false, remove: false, npm: npm, id: id, name: label, profile: profile }
  // 记「禁用 包名@版本」—— 禁用不动磁盘上的包，版本取自 profile 声明（实装版本这里读不到，
  // 也不影响辨认：用户认出是哪个包就够，版本只是顺带）
  const snap = dshBackup.createSnapshot({
    profile: profile,
    reason: 'before-market-disable',
    note: snapNote('禁用', npm, hit && hit.depVersion),
  })
  if (!snap.ok) {
    logErr('[whale][dsh-market] 快照失败，已中止禁用', snap.error || '')
    return { ok: false, error: '建快照失败，已中止禁用：' + (snap.error || '未知错误') }
  }
  const res = toggleDshPatchItem({ profile: profile, id: writeId, disabled: true })
  log('[whale][dsh-market] 已禁用插件', { id: writeId })
  return Object.assign({ remove: false, npm: npm, name: label, snapshot: snap.dirName }, res)
}

// 卸载后的 patch 清理三件套（shortName / patchRowsOf / cleanupPatchRows）与反查键名（realDepKey）
// 已沉到 settings/market-compat.js（P1 宿主切面第二十域），随卸载写路径一起搬
  return { marketInstall, marketUpdate, marketUninstall, installWrite, updateAfterCompat }
}

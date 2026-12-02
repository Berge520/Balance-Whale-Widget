/*
 * dsh 配置转储（dump-config）读取与编排（CommonJS）。
 *
 * 设计依据：docs/spec/05-ipc.md / docs/spec/11-build.md（dsh 配置转储卡）。核心约束：
 *   1. **一次性 CLI 读取** —— `node <bin.js> --profile <n> --dump-config` 是短命进程，
 *      **8s 超时**，超时按失败处理并留痕，绝不阻塞设置页。
 *   2. **只读缓存** —— 同 fingerprint + memo 模式，纯派生数据、不进备份。
 *   3. **只解析到条目级** —— dump 实测本机 767 行，整篇回传前端会撑爆消息通道，
 *      这里只抽出「层 → 条目（id/name/disabled/config 行数）」的骨架
 *      （纯解析实现见 dsh-dump-parse.js，本模块只管子进程、编排、缓存与生效判定）。
 *   4. **`!!js` 原样保留不求值** —— `disabled: !!js '!ctx.get(...)'` 是运行期表达式，
 *      求值需要 cordis 上下文，静态解析做不到也不该做。
 *   5. **显式 `--profile <n>`** —— 不依赖 bin.js 的位置参数补全（参数顺序踩坑）。
 *
 * 依赖 dsh.js 已导出的 decodeOut / spawnCmd / activeDsh（通用底层能力），
 * 不复制实现，避免两处漂移。本模块不 require utools。
 */
const { logErr } = require('./log')
const diskCache = require('./disk-cache')
const { errMsg, validProfile } = require('./util')
const { decodeOut, spawnCmd, activeDsh, resolveNode } = require('./dsh')
// 纯解析层（分节 / 条目 / 分层 / diff / 警告 / 生效树三源）单独成文件：不 spawn、不读盘。
const {
  stripAnsi, parseSectionHead, shortSource, parseDump, buildLayers, diffTrees,
  indexEntries, entriesOf, parseDshWarnings, parseSkipWarnings,
  normPkgName, sectionBundles, seenInTree,
} = require('./dsh-dump-parse')

// 短命进程，8s 足够；再长说明环境有问题，继续等只会让用户盯着转圈（§4.3）
const DUMP_TIMEOUT_MS = 8 * 1000
// 缓存 TTL（同 §3.5）：两次 spawn 最坏 16s，不加 TTL 每次展开配置卡都要等一遍
const DUMP_TTL_MS = 60 * 1000
// dump 输出上限：本机实测 767 行 / 约 30KB。给到 4MB 是防病态情况（用户装了上百个插件）
// 把内存吃光；超限按失败处理，不截断解析（截断会给出「看起来完整其实缺半截」的错误结论）
const DUMP_MAX_BYTES = 4 * 1024 * 1024




// ──────────────────────────────────────────────
// 子进程：跑一次 dump
// ──────────────────────────────────────────────
// run(args, cb)：cb(err, stdout, stderr)。永不抛错、永不 cb 两次。
// 超时用 kill 而不是撒手不管 —— 短命进程卡住通常是 rc 文件或网络 hang，
// 留着它会一直占着句柄。
// ⚠️ stdout 与 stderr **分开回传**（修 B7）：早先两路混成一份，调用方无法区分
// 「正文」与「警告」，parseDshWarnings 只能在混流里碰运气；现在各归各的。
function run(args, cb, timeoutMs) {
  const act = activeDsh()
  const node = resolveNode('')
  if (!act) return cb(new Error('未找到可用的 dsh（全局或插件目录都没有安装）'), '', '')
  if (!node) return cb(new Error('未找到 Node.js 可执行文件'), '', '')
  const limit = Number.isFinite(timeoutMs) ? timeoutMs : DUMP_TIMEOUT_MS
  let child = null
  let done = false
  // ⚠️ 收**原始字节**，最后一次性解码，不要逐 chunk 解：
  //    stdout 的 chunk 边界可能正好切在一个汉字中间，逐块 decodeOut 会把那一块整段判成 GBK
  //    （util.decodeOutput 的注释里有实测）。攒字节后一次解，边界问题自然消失。
  const outChunks = []
  const errChunks = []
  let outBytes = 0
  let errBytes = 0
  const textOf = (chunks) => decodeOut(Buffer.concat(chunks))
  const finish = (err, text) => {
    if (done) return
    done = true
    clearTimeout(timer)
    cb(err, text, err ? '' : textOf(errChunks))
  }
  const timer = setTimeout(() => {
    try { if (child) child.kill() } catch (err) {}
    logErr('[whale][dsh-dump] dump 超时', args.join(' ') + '（' + limit + 'ms）')
    finish(new Error('dump 超时（' + Math.round(limit / 1000) + 's），dsh 可能卡住了'), '')
  }, limit)
  try {
    child = spawnCmd(node.node, [act.entry].concat(args), node)
  } catch (err) {
    logErr('[whale][dsh-dump] 启动失败', (err && err.message) || '')
    return finish(new Error('启动 dsh 失败：' + errMsg(err)), '')
  }
  // stdout 进正文、stderr 单独留一份（修 B7）：
  // 早先两路都往同一份正文里拼，而成功路径把 stderr 当成正常输出——
  // dsh 的 `patch: entry X not found` 警告当时**只在 stderr**（见下方 parseDshWarnings 的说明），
  // 混流后既污染了正文解析，也让「警告」和「dump 正文」在缓存里失去边界。
  // 现在正文只收 stdout，stderr 单独累积并只用于告警提示（仍要收：这些线索只此一份）。
  const collect = (d) => {
    const b = Buffer.isBuffer(d) ? d : Buffer.from(d)
    outChunks.push(b)
    outBytes += b.length
    if (outBytes > DUMP_MAX_BYTES) {
      try { child.kill() } catch (err) {}
      logErr('[whale][dsh-dump] dump 输出超限', String(outBytes) + ' 字节')
      finish(new Error('dump 输出异常大（超过 ' + Math.round(DUMP_MAX_BYTES / 1024 / 1024) + 'MB），已中止'), '')
    }
  }
  const collectErr = (d) => {
    // stderr 同样要限量：警告刷屏时不能让它把内存吃光（正文超限的本意就在这里）
    if (errBytes > DUMP_MAX_BYTES) return
    const b = Buffer.isBuffer(d) ? d : Buffer.from(d)
    errChunks.push(b)
    errBytes += b.length
  }
  const onErr = (err) => {
    logErr('[whale][dsh-dump] 进程错误', (err && err.message) || '')
    // 收摊（修 B8）：早先这里只 logErr 就返回，既没 finish 也没 kill ——
    // 于是超时器随后触发，把「进程真的崩了」归因成「dump 超时」，用户按提示重试还是崩；
    // 监听器也一直挂着（close 之后可能又被 error 叫一次）。
    // 现在先 kill 再 finish：finish 有 done 闸门，晚到的 close/error/超时都会被挡掉。
    try { if (child) child.kill() } catch (e) {}
    finish(new Error('dump 进程错误：' + errMsg(err)), '')
  }
  const onData = (d) => { collect(d) }
  const onErrData = (d) => { collectErr(d) }
  try { child.stdout && child.stdout.on('data', onData) } catch (err) {}
  // stderr 也要收：dsh 的 `patch: entry X not found` 之类提示走 stderr，
  // 而且实测在 dump 正文之前就打印了 —— 只看 stdout 会丢掉这些线索
  try { child.stderr && child.stderr.on('data', onErrData) } catch (err) {}
  try { child.on('error', onErr) } catch (err) {}
  try {
    child.on('close', (code) => {
      if (done) return
      const outText = textOf(outChunks)
      // 退出码非 0 且两路输出全空才算失败。判据必须看**两路之和**：
      // dsh 的失败信息可能只出现在 stderr，只看正文会把「有错误说明的失败」误报成「无输出」
      if (code !== 0 && !stripAnsi(outText + textOf(errChunks)).trim()) {
        return finish(new Error('dsh 退出码 ' + code + '（无输出）'), '')
      }
      finish(null, outText)
    })
  } catch (err) {
    logErr('[whale][dsh-dump] 订阅退出事件失败', (err && err.message) || '')
  }
}

// 读「生效树」（--dump-config）。profile 直接进 argv，这里再兜一层白名单（纵深）：
// 正常路径上 collectDshDump 已校验过，但这两个函数不导出、只内用 —— 仍不假设调用方干净。
function dumpEffective(profile, cb) { run(['--profile', validProfile(profile) || 'web', '--dump-config'], cb) }

// 读「默认树」（--dump-default-config）
function dumpDefault(profile, cb) { run(['--profile', validProfile(profile) || 'web', '--dump-default-config'], cb) }

// 从 run() 的错误里判断是不是「dsh 根本没装」。
// 这件事必须和「装了但 dump 失败」分开说：前者要引导用户去「dsh」卡片装一次，
// 后者才该说重试；而 UI 拿不到 stdout，判据只能落在 run 给的这条错误文案上
function isNotInstalled(err) {
  const m = errMsg(err, '')
  return m.indexOf('未找到可用的 dsh') >= 0 || m.indexOf('未找到 Node.js') >= 0
}

// ──────────────────────────────────────────────
// 编排：一次拿齐两棵树 → 解析 → 归层 → diff
// ──────────────────────────────────────────────
// 两棵树都要，所以是两次 spawn（每次 8s 上限，最坏 16s）。
// 设置页侧有 15s 兜底闸门，这里串行更简单：并行 spawn 会让 dsh 同时加载两遍
// profiles（实测会重复打印 patch 警告），也会让超时逻辑互相干扰
function collectDshDump(opts, cb) {
  const o = opts && typeof opts === 'object' ? opts : {}
  // profile 来自页面且会进 child_process argv（--profile <n>），必须过白名单：
  // 非法值一律回落到 web，绝不让特殊字符进命令行（uTools 审核「命令参数收敛」口径）
  const profile = validProfile(o.profile) || 'web'
  const at = Date.now()
  dumpEffective(profile, (eErr, eOut, eErrOut) => {
    if (eErr) {
      // 生效树是主数据源，它失败就没有可展示的东西
      logErr('[whale][dsh-dump] 读生效树失败', (eErr && eErr.message) || '')
      // 把「没装」单列成标志：设置页据此给「先装一次」的空态，而不是笼统的「读取失败」。
      // 文案本身就说明了原因，前端不必再解析错误串
      const miss = isNotInstalled(eErr)
      return cb(null, {
        ok: false,
        at: at,
        profile: profile,
        notInstalled: miss,
        error: miss
          ? '未检测到可用的 dsh。先在「dsh」卡片里启动一次（会自动下载安装），再回来点「重新读取」。'
          : ((eErr && eErr.message) || String(eErr)),
      })
    }
    const effective = parseDump(eOut)
    // dsh 自己报告的 patch not-found（C2 的唯一权威判据）：实测打在**正文之前**、且走 stderr，
    // 故从两路输出里一起抽（stdout 里也保底兜一遍，dsh 版本变化时多一路不算错）
    const warnings = parseDshWarnings(eOut + '\n' + eErrOut)
    if (warnings.length) {
      logErr('[whale][dsh-dump] dsh 报告 patch 条目不存在', warnings.map((w) => w.id).join(', '))
    }
    // dsh 主动跳过的 bundle（装完「是否生效」的权威判据，见 verifyActivation）。
    // 同样两路都抽：实测该行打在 dump 正文**之前**（与 not-found 同区）
    const skipped = parseSkipWarnings(eOut + '\n' + eErrOut)
    if (skipped.length) {
      logErr('[whale][dsh-dump] dsh 跳过了 bundle', skipped.map((s) => s.name).join(', '))
    }
    const result = {
      ok: true,
      at: at,
      profile: profile,
      sections: effective.sections.length,
      layers: buildLayers(effective),
      entries: entriesOf(effective),
      warnings: warnings,
      // 生效树里的包名集合 + 被跳过的 bundle：供安装/更新后判「是否生效」
      bundles: sectionBundles(effective),
      skipped: skipped,
      unparsed: !effective.sections.length,
      diff: null,
      diffError: '',
    }
    // 默认树失败不影响主结果：分层可视化仍然有用，只是少了 diff（降级，同 D26 的思路）
    dumpDefault(profile, (dErr, dOut) => {
      if (dErr) {
        result.diffError = (dErr && dErr.message) || String(dErr)
        logErr('[whale][dsh-dump] 读默认树失败（diff 降级）', result.diffError)
        return cb(null, result)
      }
      const defaults = parseDump(dOut)
      const d = diffTrees(effective, defaults)
      result.diff = {
        changed: d.changed.slice(0, 200),
        added: d.added.slice(0, 200),
        removed: d.removed.slice(0, 200),
        changedTotal: d.changed.length,
        addedTotal: d.added.length,
        removedTotal: d.removed.length,
      }
      cb(null, result)
    })
  })
}

// 只给日志用的一行摘要（不进前端）
function summarizeDump(r) {
  if (!r) return '无结果'
  if (!r.ok) return '失败：' + (r.error || '未知')
  const d = r.diff
  const diffText = d ? '，diff 改 ' + d.changedTotal + ' 增 ' + d.addedTotal + ' 删 ' + d.removedTotal : '，diff 不可用'
  return 'profile ' + r.profile + '，' + r.sections + ' 个分节 / ' + r.entries.length + ' 个条目' + diffText
}

// ──────────────────────────────────────────────
// 「装完之后，它到底生效了没有」
// ──────────────────────────────────────────────
// 背景：pnpm 退出码 0 + `profile/package.json` 出现依赖 + node_modules 版本正确，
// **仍不等于**插件被 dsh 装进了生效树 —— 「装了」和「生效」是两个命名空间
// （依赖名 ≠ bundles 挂载名 ≠ patch 组装 id，见 docs/spec/10-settings-dsh.md 的「三个互不相通的命名空间」表）。
// 过去安装/更新只回读到「依赖在 + 版本对」，于是「装了但被 dsh 跳过」这类结果
// 会被报成「已安装成功」，用户回头一看插件没出现 —— 这是「点了没反应」差评的主因。
//
// 本函数把结论落成**五态**，每态对应一句明确的用户可见措辞与下一步动作。
// 判据全部来自 dsh 自己的输出（采信 dsh 说了什么，见 docs/spec/10-settings-dsh.md「C2 判据踩坑」），不自己拼清单。
//
// 入参是一个「dump 快照」描述对象（形如 collectDshDump 的返回，字段可缺省）：
//   { ok, unparsed, at, bundles, skipped }
//     ok          : dump 是否读取成功（失败时另可带 error，用作 unknown 的 reason）
//     unparsed    : 读到了但一个分节都解析不出（无凭证下结论）
//     at          : 本次 dump **发起**的时刻（ms），用于和安装时刻比对，判这份树是不是安装前的旧状态
//                   （⚠️ 必须是「发起」而非「返回」时刻 —— 取返回时刻会恒晚于 installAt，见下 ③）
//     bundles     : sectionBundles(parsed) 的结果（含 bundles/names/ids/complete）
//     skipped     : parseSkipWarnings 的结果（[{name, reason}])
//
// 注：collectDshDump 的返回里还有 notInstalled 字段，本函数**不读**它 ——
//     dsh 没装时 dump 必然读失败（ok !== true），已由 ① 归入 unknown，无需单独分支。
//
// 返回 { state, reason, pkg }：
//   state ∈ 'active' | 'skipped' | 'pending' | 'shadowed' | 'unknown'
//     active   : 已生效（在生效树三源里认得，且未被跳过）
//     skipped  : 装了但被 dsh 主动跳过（带 dsh 原文原因）—— 最有下一步动作价值的一态
//     pending  : 已装，但 dump 陈旧（这份树反映安装前状态），重启 dsh 后才有结论
//     shadowed : dump 有效，但生效树里找不到它（装了没被装配）
//     unknown  : 任何判据都读不到 —— **绝不退化成 active**（见 docs/spec/10-settings-dsh.md「C2 判据踩坑」同型陷阱）
//
// ⚠️ 三处顺序不可换：
//   1. **unknown 先判**：读不到时若往下走，会因「三源都没命中」误报 shadowed，
//      把「不知道」说成「没生效」—— 与把 warnings 缺失当成 [] 是同一个错。
//   2. **skipped 优先于 active**：跳过是 dsh 加载期的明确否决；即便分节里出现过
//      （某些版本先登记后跳过），也应以「被跳过」为准。
//   3. **陈旧 dump → pending 而非 shadowed**：dump 反映的是安装**之前**的状态时，
//      树里当然找不到它，此时报 shadowed 是假阴性。用 `at`（dump 发起时刻）与 installAt
//      （安装发起时刻）比：`at < installAt` 说明这份树早于安装 → pending。
//      ⚠️ `at` 必须是 dump「发起」时刻。若调用方取转储**返回**后的时刻，at 恒晚于 installAt，
//      本分支永不触发 —— 强跑新转储时这是无害的（树是新的，找不到就是真 shadowed），
//      但一旦改成复用缓存，就会把陈旧误报成 shadowed。见 settings.js `activationOf`。
function verifyActivation(pkgName, dump, installAt) {
  const snap = dump && typeof dump === 'object' ? dump : null
  const n = normPkgName(pkgName)
  // ① 读不到任何判据 → unknown（连包名都没有也归这里，无从判定）
  if (!n || !snap || snap.ok !== true) {
    return { state: 'unknown', pkg: n, reason: (snap && snap.error) || '没有可用的 dsh 配置转储' }
  }
  // ② dump 有效但没解析出分节 → 无凭证下结论，同样是 unknown
  const tree = snap.bundles
  if (snap.unparsed || !tree || tree.complete !== true) {
    return { state: 'unknown', pkg: n, reason: '配置转储里没有解析出任何分节，无法判断是否生效' }
  }
  // ③ 被 dsh 跳过的在前（跳过是明确否决，优先于「在树里出现过」）
  const skipped = Array.isArray(snap.skipped) ? snap.skipped : []
  for (const s of skipped) {
    if (normPkgName(s && s.name) === n) {
      return { state: 'skipped', pkg: n, reason: (s && s.reason) || '' }
    }
  }
  // ④ 在生效树里认得 → active
  if (seenInTree(n, tree)) return { state: 'active', pkg: n, reason: '' }
  // ⑤ 树里找不到：区分「dump 陈旧」与「真的没装配」
  //    dump 比安装早 → 这份树反映的是安装前的状态，此刻下「没装配」的结论是假阴性 → pending
  if (typeof installAt === 'number' && typeof snap.at === 'number' && snap.at < installAt) {
    return { state: 'pending', pkg: n, reason: '配置转储早于本次安装，重启 dsh 后生效' }
  }
  return { state: 'shadowed', pkg: n, reason: '' }
}

// ──────────────────────────────────────────────
// 缓存（同 §3.5 的 60s TTL + force）
// ──────────────────────────────────────────────
// 两次 spawn 最坏 16s，比阶段一的纯 fs 诊断贵得多，缓存收益更大。
// 与 diagnostics 各自独立缓存：用户可能只重跑其中一个
//
// 缓存落**本地磁盘**（disk-cache），不放 dbStorage —— uTools 审核 1.16.0 指出
// 派生数据不该进同步用的文档库：它丢弃可重建，进库只会拖慢每次 getItem。
function readCache() {
  const v = diskCache.readCache('dsh-dump')
  if (v && v.at && Array.isArray(v.layers)) return v
  return null
}
function writeCache(v) {
  diskCache.writeCache('dsh-dump', v)
}
function clearDshDumpCache() {
  diskCache.removeCache('dsh-dump')
}

module.exports = {
  DUMP_TIMEOUT_MS,
  DUMP_MAX_BYTES,
  DUMP_TTL_MS,
  // 纯函数（单测直接喂样例）
  stripAnsi,
  parseSectionHead,
  shortSource,
  parseDump,
  buildLayers,
  diffTrees,
  indexEntries,
  entriesOf,
  parseDshWarnings,
  parseSkipWarnings,
  sectionBundles,
  verifyActivation,
  summarizeDump,
  // 子进程 + 编排
  run,
  dumpEffective,
  dumpDefault,
  collectDshDump,
  isNotInstalled,
  // 缓存
  readCache,
  writeCache,
  clearDshDumpCache,
}

/*
 * dsh 一键隔离（计划书 §6.2 E3）—— 从 settings.js 原样搬出（P1 宿主切面第二十二域）。
 *
 * 门面键：dshIsolateCandidates（列候选）/ dshIsolateApply（批量禁用，写前自动建快照）。
 * 依赖：dshPatchPath / parsePatch / applyBatchDisable（dsh-patch 域）、effectiveDisabled（装配层本地辅助）、
 *      dshIsolate / dshDump（dsh 一族惰性代理）、readTextSafe / writeFileAtomicSync / errMsg（util）、
 *      log / logErr。全部由装配层按位置参数注入 —— 域模块不 require dsh 族，也不 require 装配层。
 * 域内无 `this` 用法，装配层可普通转发。
 */
const fs = require('fs')
const path = require('path')
const { log, logErr } = require('../log')
const { readTextSafe, writeFileAtomicSync, errMsg } = require('../util')

module.exports = ({
  dshPatchPath, parsePatch, applyBatchDisable, effectiveDisabled, dshIsolate, dshDump,
}) => {
// ── dsh 一键隔离（计划书 §6.2 E3）──
// 与 E2 的关系：E2 一次改一条，E3 一次改一批 —— 但**仍然只动用户勾选的条目**。
// 计划书 §5.2 明确否掉了原方案的「安全模式」（给所有用户插件条目追加 disabled: true）：
// 本机 profiles/web 有 13 个 bundle + 9 个依赖，全禁等于把用户整个 profile 干掉。
//
// 隔离 = 「只留我想要的那几个，其余全禁」。所以候选必须来自**真实存在的条目**，
// 否则用户勾了一个拼错的 id，V2 的静默失效会让界面报「已隔离」而实际什么都没发生。
// 候选清单 = 用户层 patch 里的条目 ∪ dump 组装树里的插件条目：
// 前者是「已经被改过的」，后者是「能被改的」。
function listDshIsolateCandidates(opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  const profile = String(o.profile || 'web')
  const file = dshPatchPath(profile)
  if (!file) return { ok: false, error: '找不到 dsh 配置目录（$DSH_HOME 与 ~/.dsh 都不存在）', profile: profile }

  const r = readTextSafe(file, '')
  if (!r.ok && r.reason) {
    logErr('[whale][dsh-isolate] 读 patch 文件失败', r.reason)
    return { ok: false, error: '读不到 patch 文件：' + r.reason, file: file, profile: profile }
  }
  const parsed = parsePatch(r.ok ? r.text : '')
  const patchItems = parsed.items.map((it) => ({
    id: it.id,
    disabled: it.disabled,
    line: it.lineIndex + 1,
    hasConfig: it.hasConfig,
    expression: it.disabledExpr,
  }))

  // dump 树里的条目 id；与 patch 里已有的取并集，作为候选项。
  // ⚠️ 这里**只做并集，不做「可改性」判断**：判据（有没有 client 入口）要看包元数据，
  // 属另一个模块的事，猜错的代价（列出改不动的条目）由界面文案承担（V1 明示「可能无效」）。
  //
  // 回传 id 的同时带上**归属 bundle / 当前 disabled / 有无 config**：
  //   · bundle  —— 供 dsh-isolate 分档（官方框架 vs 第三方插件），实测 204 个条目里 199 个是官方节点
  //   · disabled —— 早先候选层对 plugin 条目硬编码 `disabled: false`，于是「已禁用」标记只对
  //     patch 里的条目准；dump 的条目本来就带这个字段，白丢可惜
  // ⚠️ 同一 id 可能在多个分节重复出现（分层是正常的），按「最后见到的为准」——
  // 与 parseDump 的 entries 覆盖口径一致（后写的分节更靠近生效层）
  function fromDump(payload) {
    if (!payload || !payload.ok) return { ids: [], bundleOf: {}, disabledOf: {}, configOf: {} }
    const entries = Array.isArray(payload.entries) ? payload.entries : []
    const ids = []
    const bundleOf = {}
    const disabledOf = {}
    const configOf = {}
    for (let i = 0; i < entries.length; i++) {
      const e = entries[i] && typeof entries[i] === 'object' ? entries[i] : {}
      const id = String(e.id || '').trim()
      if (!id) continue
      ids.push(id)
      if (e.bundle) bundleOf[id] = String(e.bundle)
      disabledOf[id] = !!e.disabled
      configOf[id] = !!e.hasConfig
    }
    // 已存在 patch 里的条目由 patchItems 覆盖，这里只补「dump 有、patch 没有」的
    const out = []
    const known = {}
    for (let i = 0; i < patchItems.length; i++) known[patchItems[i].id] = true
    for (let i = 0; i < ids.length; i++) {
      if (!known[ids[i]]) {
        known[ids[i]] = true
        out.push(ids[i])
      }
    }
    return { ids: out, bundleOf: bundleOf, disabledOf: disabledOf, configOf: configOf }
  }

  return new Promise((resolve) => {
    let settled = false
    const done = (payload) => {
      if (settled) return
      settled = true
      clearTimeout(guard)
      resolve(payload)
    }
    // 与 dumpDshConfig 同一道兜底闸门（内部两次 spawn 最坏 8s + 8s，这里再多给 4s）
    const guard = setTimeout(() => {
      logErr('[whale][dsh-isolate] 候选清单超时兜底（子进程回调未回来）', '')
      done({
        ok: true,
        file: file,
        profile: profile,
        exists: r.ok,
        treeError: '读取组装树超时，候选只包含 patch 文件里已有的条目',
        items: dshIsolate.candidatesOf({ patchItems: patchItems, pluginIds: [] }),
      })
    }, 20000)
    dshDump.collectDshDump({ profile: profile }, (err, payload) => {
      // dump 失败**不算整体失败**：patch 里的条目照样能隔离，只是候选少一截。
      // 这与 D26 的降级思路一致 —— 探测不出来就如实说，不把整件事判死
      const treeError = err ? ((err && err.message) || String(err)) : ''
      if (treeError) logErr('[whale][dsh-isolate] 组装树读取失败（候选降级）', treeError)
      const tree = treeError ? { ids: [], bundleOf: {}, disabledOf: {}, configOf: {} } : fromDump(payload)
      const items = dshIsolate.candidatesOf({
        patchItems: patchItems,
        pluginIds: tree.ids,
        bundleOf: tree.bundleOf,
        disabledOf: tree.disabledOf,
        configOf: tree.configOf,
      })
      done({
        ok: true,
        file: file,
        profile: profile,
        exists: r.ok,
        treeError: treeError,
        items: items,
      })
    })
  })
}

// 批量禁用（E3 的执行动作）。
// opts = { profile?, ids: string[], dryRun? }
//
// 与 E2 一样：**只算不写**（dryRun）时先把「会动哪几行」交出去，界面据此让用户过目再确认。
// 返回 plans 里的 line 是**改动前**的行号（1 基），append 的 line 为 0（表示是新加的行）。
function isolateDshPlugins(opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  const profile = String(o.profile || 'web')
  const ids = Array.isArray(o.ids) ? o.ids.map((v) => String(v == null ? '' : v).trim()).filter(Boolean) : []
  if (!ids.length) return { ok: false, error: '没有勾选任何插件' }
  if (ids.length > dshIsolate.MAX_BATCH) {
    return { ok: false, error: '一次最多隔离 ' + dshIsolate.MAX_BATCH + ' 条（当前 ' + ids.length + ' 条）' }
  }
  const file = dshPatchPath(profile)
  if (!file) return { ok: false, error: '找不到 dsh 配置目录（$DSH_HOME 与 ~/.dsh 都不存在）' }

  const cur = readTextSafe(file, '')
  const res = applyBatchDisable(cur.ok ? cur.text : '', ids)
  if (!res.ok) return { ok: false, error: res.error || '无法生成新的 patch 内容' }

  // 明确报出「一条都没动」：全选成已禁用时 plans 全是 noop，界面要说清而不是假装写成功了
  const changed = res.plans.filter((p) => p.action !== 'noop')
  if (o.dryRun === true) {
    return {
      ok: true,
      dryRun: true,
      changed: res.changed,
      file: file,
      profile: profile,
      plans: res.plans,
      changedCount: changed.length,
    }
  }
  if (!res.changed) {
    return { ok: true, changed: false, file: file, profile: profile, plans: res.plans, changedCount: 0 }
  }

  try {
    fs.mkdirSync(path.dirname(file), { recursive: true })
  } catch (err) {
    logErr('[whale][dsh-isolate] 建 patch 目录失败', errMsg(err))
    return { ok: false, error: '写入失败：' + errMsg(err) }
  }
  // 与 E2 同一取舍：这是用户手写的 dsh 配置文件，非原子写被杀会留下半份 YAML，
  // 而 dsh 对读不懂的 patch 只打一行 stderr、退出码 0（V2）
  const w = writeFileAtomicSync(file, res.text, 'utf8')
  if (!w.ok) {
    logErr('[whale][dsh-isolate] 写 patch 文件失败', w.error)
    return { ok: false, error: '写入失败：' + w.error }
  }

  // V2 的教训：写完回读磁盘，逐条确认真的成了 disabled —— 批量写更不能只信「没抛错」。
  // ⚠️ 与 E2 同口径按**生效值**核（同 id 多段时后出现的覆盖先出现的）；
  //    早先 `after.find(...)` 只认第一条，第一条恰好被后段覆盖时会把成功误报成失败。
  const back = readTextSafe(file, '')
  const after = back.ok ? parsePatch(back.text) : { items: [] }
  const mismatch = []
  for (let i = 0; i < ids.length; i++) {
    if (effectiveDisabled(after, ids[i]) !== true) mismatch.push(ids[i])
  }
  if (mismatch.length) {
    logErr('[whale][dsh-isolate] 写入后回读校验不符', mismatch.join(', '))
    return {
      ok: false,
      error: '写入后校验未通过（' + mismatch.length + ' 条未生效），已保留快照可回滚',
      file: file,
      mismatch: mismatch,
    }
  }

  log('[whale][dsh-isolate] 已批量禁用', { count: ids.length, changed: changed.length })
  return {
    ok: true,
    changed: true,
    file: file,
    profile: profile,
    plans: res.plans,
    changedCount: changed.length,
    // V2：批量禁用**即时生效**（加 disabled 是单向热重载中会生效的那一半）。
    // 所以隔离完之后 dsh 会立刻少掉这些插件，界面必须提示「隔离后 dsh 可能重启/重连」
    needsRestart: false,
  }
}

  return { listDshIsolateCandidates, isolateDshPlugins }
}

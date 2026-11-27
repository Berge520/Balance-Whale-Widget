/*
 * settings 域模块：卸载后的 patch 清理与依赖键反查。
 *
 * 从 settings/market-compat.js 原样搬出（方法体与注释未改，只换了宿主文件）。
 * 为什么单独成文件：market-compat.js 已顶到 700 行体积棘轮上限；这一片只碰 patch 文件与
 * 已装清单，和「宿主兼容 / 更新检测」没有调用关系，切割后互不影响。
 *
 * 依赖：`../log` / `../util` 叶子；`dsh` / `dshMarket` / `dshPatchPath` / `parsePatch` /
 * `removePatchItem` 由装配层注入（域模块不直接 require dsh 一族）。本模块不 require
 * market-compat / 装配层。
 */
const { readTextSafe, writeFileAtomicSync } = require('../util')
const { log, logErr } = require('../log')

module.exports = ({ dsh, dshMarket, dshPatchPath, parsePatch, removePatchItem }) => {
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

  return { shortName, patchRowsOf, cleanupPatchRows, realDepKey }
}

// public/preload/lib/legacy-cache-purge.js
/*
 * 旧派生缓存键清理（CommonJS，v1.17.0 一次性）。
 *
 * 1.17.0 把模型状态 / Codex 统计 / dsh 各缓存 / 任务栏探测 / 更新检查全部迁到本地磁盘
 * （见 disk-cache.js），同步库里那些旧值就成了僵尸数据：既不会被读，也一直占着文档库、
 * 跟着 dbStorage 一起同步。这里启动时删一次 —— **只删这几个派生键**，用户数据
 * （配置 / 账本 / 待办 / 专注 / 素材元信息 / 凭据）一律不动。
 *
 * 为什么单独成文件：这段与 store 的读写逻辑毫无关系，只是「一次性数据迁移」，
 * 放在 store.js 里既撑破它的体积棘轮，也让后来人误以为它是配置体系的一部分。
 *
 * ⚠️ 键名写成字面量：它们已从 constants.K 摘除（K 只留仍在用的键）。若改成从 K 取，
 * 拿到的是 undefined，getItem(undefined) 不报错但永远取不到，清理会静默失效。
 */
const { logErr } = require('./log')

const LEGACY_CACHE_KEYS = [
  'whale:models', 'whale:codex', 'whale:dshUsage', 'whale:dshDiagnose', 'whale:dshDump',
  'whale:dshMarket', 'whale:taskbar', 'whale:update',
  'whale:dshVersions', 'whale:dshVersionsQueried', 'whale:dshNotes',
]

// 返回删除条数（仅用于日志与单测断言）。逐键 try：单键失败不影响其它键，
// 同步库异常时下次启动还会再试，不必也不该让插件起不来。
function purgeLegacyCaches() {
  let removed = 0
  for (const key of LEGACY_CACHE_KEYS) {
    try {
      // 老版本可能写过 null / 空串，只要 key 存在就删，不判内容
      const v = utools.dbStorage.getItem(key)
      if (v === null || v === undefined) continue
      utools.dbStorage.removeItem(key)
      removed++
    } catch (err) {}
  }
  if (removed) logErr('[whale][store] 已清理旧派生缓存键', String(removed))
  return removed
}

module.exports = { purgeLegacyCaches, LEGACY_CACHE_KEYS }

/*
 * legacy-cache-purge.js 的回归测试（node --test）
 *
 * 这段是 v1.17.0 的一次性迁移：把已迁到本地磁盘的派生缓存键从 dbStorage 里删掉。
 * 它的风险全在「删错东西」与「静默失效」两侧，故钉四条：
 *   1) 清单里的键全删、返回条数正确
 *   2) 清单外的键（用户数据 / 凭据 / 仍在用的配置）一个都不动
 *   3) 值为 null / undefined 的键不算「存在」，不计数也不调用 removeItem
 *   4) 单个键读写抛错时不影响其它键（一次启动能清多少算多少，下次还会再试）
 *
 * 另钉一条防漂移：清单里凡「仍留在 constants.K」的键名，K 源码必须标注「已迁 disk-cache」，
 * 否则会被后来人误当成在用键；已从 K 摘除的键则只在本模块写字面量（从 K 取会拿到 undefined 而静默失效）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { loadLib } from './helpers/lib.mjs'

// 本文件要按用例清 require.cache 重载模块，故保留自己的 require（helpers 不做热重载，见其文件头）
const require = createRequire(import.meta.url)

// 内存版 dbStorage 桩：记录 removeItem 调用，便于断言「谁被删了 / 谁没被删」
function makeStorage(initial, opts = {}) {
  const data = new Map(Object.entries(initial))
  const removed = []
  return {
    data,
    removed,
    dbStorage: {
      getItem(key) {
        if (opts.throwOnGet === key) throw new Error('get boom')
        return data.has(key) ? data.get(key) : null
      },
      removeItem(key) {
        if (opts.throwOnRemove === key) throw new Error('remove boom')
        if (!data.has(key)) return
        data.delete(key)
        removed.push(key)
      },
    },
  }
}

// 每个用例前重置 utools 桩并重新 require（模块内部不缓存 utools 引用，但保持干净）
function fresh() {
  for (const k of Object.keys(require.cache)) {
    if (k.includes('legacy-cache-purge') || k.endsWith('log.js')) delete require.cache[k]
  }
  return loadLib('legacy-cache-purge')
}

test('清单里的键全部被删，返回删除条数', () => {
  const mod = fresh()
  const initial = {}
  for (const key of mod.LEGACY_CACHE_KEYS) initial[key] = { any: 1 }
  const st = makeStorage(initial)
  globalThis.utools = st

  const n = mod.purgeLegacyCaches()
  assert.equal(n, mod.LEGACY_CACHE_KEYS.length)
  for (const key of mod.LEGACY_CACHE_KEYS) assert.equal(st.data.has(key), false, `${key} 应已删除`)
  assert.equal(st.removed.length, mod.LEGACY_CACHE_KEYS.length)
})

test('清单外的键一个都不动（用户数据 / 凭据 / 仍在用的键）', () => {
  const mod = fresh()
  const keep = {
    'whale:cfg': { scale: 1 },
    'whale:usage': { days: {} },
    'whale:todo': [],
    'whale:focus': { v: 2, days: {}, sessions: [] },
    'whale:secrets': { apiKey: 'sk-x' },
    'other:app': 'do not touch',
  }
  const st = makeStorage({ ...keep, 'whale:models': { stale: true } })
  globalThis.utools = st

  mod.purgeLegacyCaches()
  for (const [k, v] of Object.entries(keep)) {
    assert.deepEqual(st.data.get(k), v, `${k} 不应被删 / 被改`)
    assert.equal(st.removed.includes(k), false, `${k} 不应出现在删除列表`)
  }
  assert.equal(st.removed.length, 1)
  assert.equal(st.removed[0], 'whale:models')
})

test('值为 null / undefined 的键不算存在：不计数、不调 removeItem', () => {
  const mod = fresh()
  const initial = {}
  for (const key of mod.LEGACY_CACHE_KEYS) initial[key] = null
  initial['whale:codex'] = undefined
  const st = makeStorage(initial)
  globalThis.utools = st

  const n = mod.purgeLegacyCaches()
  assert.equal(n, 0)
  assert.equal(st.removed.length, 0)
})

test('单键读写抛错不影响其它键（一次启动能清多少算多少）', () => {
  const mod = fresh()
  const initial = {}
  for (const key of mod.LEGACY_CACHE_KEYS) initial[key] = { any: 1 }
  // 第一个键 getItem 抛、第二个键 removeItem 抛，其余照常
  const badGet = mod.LEGACY_CACHE_KEYS[0]
  const badRemove = mod.LEGACY_CACHE_KEYS[1]
  const st = makeStorage(initial, { throwOnGet: badGet, throwOnRemove: badRemove })
  globalThis.utools = st

  const n = mod.purgeLegacyCaches()
  // 两个坏键没清掉；其余全清
  assert.equal(n, mod.LEGACY_CACHE_KEYS.length - 2)
  assert.equal(st.data.has(badGet), true, '读失败的那个键应保留（下次启动再试）')
  assert.equal(st.data.has(badRemove), true, '删失败的那个键应保留（下次启动再试）')
  for (const key of mod.LEGACY_CACHE_KEYS.slice(2)) assert.equal(st.data.has(key), false)
})

test('清单键名与 constants.K 的关系已在 K 里写明（防漂移）', () => {
  const mod = fresh()
  // constants.js 加载时不依赖 utools，可直接 require；只取 K 表核对键名。
  // 事实（节假日缓存 v1.17.x 迁本地后更新）：K 里**仍保留** models/codex/dshUsage/dshDiagnose/
  // dshDump/dshMarket/taskbar/cnHolidays 这 8 个键名，只为让本模块「删旧数据」时有据可依；
  // update / dshVersions / dshVersionsQueried / dshNotes 则已完全从 K 摘除、只在本模块写字面量。
  // 故这里钉的是：本清单里的键**要么**在 K 里且旁边注明已迁出，**要么**根本不在 K 里 ——
  // 不允许出现「在 K 里、却没写已迁出」的键（那说明有人把它当成在用键又加回来了）。
  const { K } = loadLib('constants')
  const kValues = Object.values(K || {})
  const kKeys = new Set(kValues)
  const retainedInK = mod.LEGACY_CACHE_KEYS.filter((k) => kKeys.has(k))
  const absentFromK = mod.LEGACY_CACHE_KEYS.filter((k) => !kKeys.has(k))
  // 两侧加起来必须正好覆盖整张清单（不重不漏）
  assert.equal(retainedInK.length + absentFromK.length, mod.LEGACY_CACHE_KEYS.length)
  // 在 K 里的那几个，K 的源码里必须写「已迁 disk-cache」作为语义标注
  const kSrc = fs.readFileSync(new URL('../public/preload/lib/constants.js', import.meta.url), 'utf8')
  for (const key of retainedInK) {
    const line = kSrc.split('\n').find((l) => l.includes(`'${key}'`)) || ''
    assert.match(line, /已迁 disk-cache/, `${key} 仍在 K 表里，但没标注「已迁 disk-cache」—— 会被误当成在用键`)
  }
})

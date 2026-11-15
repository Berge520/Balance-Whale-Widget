/*
 * models-refresh.js 的回归测试（node --test，零依赖）。
 *
 * 这个模块承接原 api.refreshModels 的整段逻辑，本轮改动的两件事必须钉住：
 *   1. 取数**并发**（限 MODEL_REFRESH_CONCURRENCY）、合并与写盘仍串行，整批只落一次盘；
 *   2. 同一时刻只跑一批（serialQueue），并发打进来的请求合并成一轮补跑 —— 否则
 *      并发的读改写会互相覆盖状态、还会把同一批请求打两遍。
 * 另外保留原有的三条写语义：瞬时失败不覆盖、普通失败写 error、force=false 跳过新鲜条目。
 *
 * ⚠️ store 的读写在这里全部打桩：必须在 require models-refresh **之前**替换
 * （模块顶层就把这些函数解构走了），所以桩放在模块顶部，各用例只改 env 里的数据。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const store = require('../public/preload/lib/store.js')

const env = {
  models: [],
  secrets: {},
  state: {},
  today: '2026-11-13',
  writes: [],
}
Object.assign(store, {
  readConfig: () => ({ models: env.models }),
  readSecrets: () => ({ models: env.secrets }),
  readModelState: () => env.state,
  writeModelState: (st) => { env.writes.push(JSON.parse(JSON.stringify(st))) },
  todayKey: () => env.today,
  keyFingerprint: () => 'fp',
})
const createModelsRefresh = require('../public/preload/lib/models-refresh.js')

const tick = () => new Promise((r) => setTimeout(r, 0))

function reset(opts) {
  const o = opts || {}
  env.models = o.models || []
  env.secrets = o.secrets || {}
  env.state = o.state || {}
  env.writes = []
}

// ── 并发取数 + 单次落盘 ──
test('并发取数（峰值不超过常量）、结果按模型原顺序合并、整批只落一次盘', async () => {
  reset({ models: ['a', 'b', 'c', 'd'].map((id) => ({ id, currency: 'CNY' })) })
  let active = 0
  let peak = 0
  const seen = []
  const refresh = createModelsRefresh({
    fetchModelBalance: async (m) => {
      seen.push(m.id)
      active++
      peak = Math.max(peak, active)
      await tick()
      active--
      return { ok: true, balance: 10 }
    },
    notifyModelLow: () => false,
  }).refreshModels

  const st = await refresh(null, true)
  assert.deepEqual(Object.keys(st).sort(), ['a', 'b', 'c', 'd'])
  assert.equal(seen.length, 4)
  assert.equal(peak, 3) // MODEL_REFRESH_CONCURRENCY = 3
  assert.equal(env.writes.length, 1) // 两段式：合并完统一写一次
  assert.equal(st.a.balance, 10)
  assert.equal(st.a.todayUsage, 0) // 当天首次刷新，没有上一笔余额可减
})

test('force=false 跳过新鲜条目；ids 只刷指定模型', async () => {
  const fresh = Date.now()
  reset({
    models: [{ id: 'a', currency: 'CNY' }, { id: 'b', currency: 'CNY' }, { id: 'c', currency: 'CNY' }],
    state: { a: { at: fresh, balance: 1 }, b: { at: 1, balance: 2 }, c: { at: 1, balance: 3 } },
  })
  const seen = []
  const refresh = createModelsRefresh({
    fetchModelBalance: async (m) => { seen.push(m.id); return { ok: true, balance: 9 } },
    notifyModelLow: () => false,
  }).refreshModels

  await refresh(null, false)
  assert.deepEqual(seen, ['b', 'c']) // a 距上次不足 MODEL_STALE_MS，懒加载不该打接口
  seen.length = 0

  await refresh(['a'], true)
  assert.deepEqual(seen, ['a']) // force 覆盖新鲜度判断，且只刷指定项
})

test('瞬时失败不覆盖状态；普通失败写入 error，旧余额保留', async () => {
  reset({
    models: [{ id: 'a', currency: 'CNY' }, { id: 'b', currency: 'CNY' }],
    state: { a: { at: 1, tokens: 5 }, b: { at: 1, balance: 3 } },
  })
  const refresh = createModelsRefresh({
    fetchModelBalance: async (m) => (m.id === 'a'
      ? { ok: false, transient: true, error: '扫描没赶上' }
      : { ok: false, error: '鉴权失败' }),
    notifyModelLow: () => false,
  }).refreshModels

  const st = await refresh(null, true)
  // transient：原样不动（连 at 都不写，否则懒加载会在一段时间内不再重试）
  assert.deepEqual(st.a, { at: 1, tokens: 5 })
  // 普通失败：记错误并打时间戳，但旧余额不清空
  assert.equal(st.b.error, '鉴权失败')
  assert.ok(st.b.at > 1)
  assert.equal(st.b.balance, 3)
})

test('查询抛异常只让该条失败，不带崩整批', async () => {
  reset({
    models: [{ id: 'a', currency: 'CNY' }, { id: 'b', currency: 'CNY' }],
    state: {},
  })
  const refresh = createModelsRefresh({
    fetchModelBalance: async (m) => {
      if (m.id === 'a') throw new Error('boom')
      return { ok: true, balance: 7 }
    },
    notifyModelLow: () => false,
  }).refreshModels

  const st = await refresh(null, true)
  assert.equal(st.a.error, 'boom')
  assert.equal(st.b.balance, 7)
  assert.equal(env.writes.length, 1)
})

// ── 排队护栏 ──
test('同一时刻只跑一批：并发调用排队 + 合并成一轮补跑', async () => {
  reset({ models: [{ id: 'a', currency: 'CNY' }, { id: 'b', currency: 'CNY' }] })
  const gates = []
  let active = 0
  let peak = 0
  const seen = []
  const refresh = createModelsRefresh({
    fetchModelBalance: async (m) => {
      seen.push(m.id)
      active++
      peak = Math.max(peak, active)
      await new Promise((r) => gates.push(r))
      active--
      return { ok: true, balance: 1 }
    },
    notifyModelLow: () => false,
  }).refreshModels

  const p1 = refresh(['a'], true)
  await tick()
  const p2 = refresh(['b'], true)
  await tick()
  assert.equal(peak, 1) // 第一批还卡在 fetch，第二批绝不能同时开跑

  gates[0]()
  await p1
  await tick()
  // 补跑只刷排队时请求的 b（并集），不会把 a 再打一遍
  assert.deepEqual(seen, ['a', 'b'])
  gates[1]()
  await p2
  assert.equal(peak, 1)
})

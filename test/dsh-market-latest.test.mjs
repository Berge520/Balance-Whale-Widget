// test/dsh-market-latest.test.mjs
// 「官方最新版」子域从 useDshMarket 拆出的契约（2026-11-20）：
// 1) 版本比较只有一份实现（useDshUtils.cmpVerText），市场域与子域共用，口径不许漂移；
// 2) 子域不许反向 require 市场域（否则成环），只收注入的读值函数；
// 3) 翻页清结论的 watch 必须保留 —— 漏了会把上一页的滞后结论当本页结论显示。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')

test('cmpVerText 唯一实现在 useDshUtils，且两域共用', () => {
  const utils = read('src/composables/dsh/useDshUtils.ts')
  assert.match(utils, /export function cmpVerText\(/)
  // 解析不出来返回 0（不报滞后）：宁可漏报不误报
  assert.match(utils, /return 0/)
  const market = read('src/composables/dsh/useDshMarket.ts')
  const latest = read('src/composables/dsh/useDshMarketLatest.ts')
  assert.match(market, /from '\.\/useDshUtils'/)
  assert.match(latest, /from '\.\/useDshUtils'/)
  // 两份定义不许再各写一份
  assert.doesNotMatch(market, /function cmpVerText\(/)
  assert.doesNotMatch(latest, /function cmpVerText\(/)
})

test('子域只收注入、不反向引用市场域', () => {
  const latest = read('src/composables/dsh/useDshMarketLatest.ts')
  assert.doesNotMatch(latest, /from '\.\/useDshMarket'/, '子域不得 require 市场域（会成环）')
  assert.match(latest, /export function useDshMarketLatest\(/)
  // 注入项：当前分页 / 实装版本 / 消息槽 / services
  for (const key of ['pageList', 'updateOf', 'flash', 'services']) {
    assert.match(latest, new RegExp(`\\b${key}\\b`), '子域缺注入项 ' + key)
  }
  // 结论按 spec 存（与 dshMarketUpdates / dshMarketCompat 同口径）
  assert.match(latest, /ref<Map<string, DshMarketRegistryLatestEntry>>/)
  assert.match(latest, /\.set\(spec, /)
})

test('翻页 / 换筛选清掉旧结论（漏了会显示上一页的滞后数）', () => {
  const latest = read('src/composables/dsh/useDshMarketLatest.ts')
  const i = latest.indexOf('function resetIfQueried()')
  assert.ok(i > 0, '缺少分页变化时的清理函数 resetIfQueried')
  const body = latest.slice(i, i + 260)
  assert.match(body, /latest\.value = new Map\(\)/)
  assert.match(body, /at\.value = 0/)
  assert.match(body, /fail\.value = 0/)
  // ⚠️ 清理 watch 必须在市场域、列表子域构造完之后注册：子域里 watch 会在构造期求值 pageList，
  //    此时分页 computed 尚未初始化 → TDZ，整个设置页 setup 挂掉（2026-11-22 白屏回归）
  assert.doesNotMatch(latest, /watch\(/, '子域内不得再 watch pageList（构造期求值会 TDZ 白屏）')
  const market = read('src/composables/dsh/useDshMarket.ts')
  const w = market.indexOf('watch(dshMarketPageList')
  const listAt = market.indexOf('useDshMarketList({')
  const latestAt = market.indexOf('useDshMarketLatest({')
  assert.ok(w > 0, '市场域缺少 pagelist 变化时的清理 watch')
  assert.ok(latestAt > 0 && listAt > latestAt && w > listAt, '清理 watch 必须在列表子域构造之后注册')
  assert.match(market.slice(w, w + 200), /dshMarketLatestResetIfQueried/)
})

test('市场域平铺子域键名，模板调用点不用改', () => {
  const market = read('src/composables/dsh/useDshMarket.ts')
  assert.match(market, /useDshMarketLatest\(\{/)
  // 子域返回值整体过桥：本文件体内不用的 dshMarketLatest / dshMarketLatestable 不能单独解构
  // （会被 no-unused-vars 拦），只能靠展开带上
  assert.match(market, /\.\.\.dshMarketLatestDomain/)
  const i = market.lastIndexOf('  return {')
  assert.ok(i > 0, '找不到市场域返回对象')
  // 去掉注释再断言：注释里会点名 dshMarketLatest / dshMarketLatestable，按 `\b` 直接匹配会误命中
  const ret = market.slice(i).replace(/\/\/[^\n]*/g, '')
  for (const key of [
    'dshMarketLatest', 'dshMarketLatestBusy', 'dshMarketLatestable', 'dshMarketExactable',
    'dshMarketLatestOf', 'dshMarketBaseVer', 'dshMarketLatestStale', 'dshMarketLatestTargets',
    'dshMarketCheckLatestPage', 'dshMarketLatestSummary',
  ]) {
    // 要么在返回对象里点名平铺，要么由 ...dshMarketLatestDomain / 子域解构值带上
    const named = new RegExp(`\\b${key}\\b`).test(ret)
    const bridged = /\.\.\.dshMarketLatestDomain/.test(ret) && new RegExp(`\\b${key}\\b`).test(market)
    assert.ok(named || bridged, '市场域返回对象缺 ' + key)
  }
  // TS2783：已解构的名字不许再在对象字面量里平铺一遍
  const destructured = ['dshMarketLatestBusy', 'dshMarketExactable', 'dshMarketLatestOf', 'dshMarketBaseVer',
    'dshMarketLatestStale', 'dshMarketLatestTargets', 'dshMarketCheckLatestPage', 'dshMarketLatestSummary']
  for (const key of destructured) {
    assert.doesNotMatch(ret, new RegExp(`\\b${key}\\b`), '重复平铺会被 spread 覆盖：' + key)
  }
  // 本文件体内不用、只靠 spread 过桥的两个
  for (const key of ['dshMarketLatest', 'dshMarketLatestable']) {
    assert.doesNotMatch(ret, new RegExp(`\\b${key}\\b`), '这两个只应由 spread 带上：' + key)
  }
})

// test/dsh-market-ops.test.mjs
// dsh 插件市场「三段式动作与回执」子域从 useDshMarket 拆出的契约（2026-11-20 第十二批）：
// 1) 子域不反向 require 父域（会成环），状态 ref / 服务 / 动作一律注入；
// 2) 七个动作只在子域留一份，父域不得残留同名实现，返回对象整体展开；
// 3) 构造点必须排在 hitOf / planPlugin 等名字的声明之后（否则 TS2448）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')
const strip = (src) => src.replace(/\/\/[^\n]*/g, '')

const KEYS = [
  'dshMarketPreviewInstallExact', 'dshMarketPreviewInstall', 'dshMarketForcePlan',
  'dshMarketRetryNow', 'dshMarketPreviewUninstall', 'dshMarketConfirm', 'dshMarketActionLabel',
]

test('子域只收注入、不反向引用父域', () => {
  const src = read('src/composables/dsh/useDshMarketOps.ts')
  assert.doesNotMatch(src, /from '\.\.\/useDsh'/, '子域不得 require 父 hook')
  assert.doesNotMatch(src, /from '\.\/useDshMarket'/, '子域不得 require 市场父域')
  assert.match(src, /export function useDshMarketOps\(/)
})

test('实现只有一份，父域无残留', () => {
  const parent = strip(read('src/composables/dsh/useDshMarket.ts'))
  const src = strip(read('src/composables/dsh/useDshMarketOps.ts'))
  for (const name of KEYS) {
    assert.match(src, new RegExp(`function ${name}\\(`), '子域缺实现：' + name)
    assert.doesNotMatch(parent, new RegExp(`function ${name}\\(`), '父域残留实现：' + name)
  }
})

test('父域返回对象整体展开三段式动作域', () => {
  const parent = strip(read('src/composables/dsh/useDshMarket.ts'))
  const i = parent.lastIndexOf('return {')
  assert.ok(i > 0, '找不到父域返回对象')
  const ret = parent.slice(i)
  assert.match(ret, /\.\.\.dshMarketOps\b/)
  // 整体展开带上这几个键，逐个点名会被 spread 覆盖（且冗余）
  for (const name of KEYS) {
    assert.doesNotMatch(ret, new RegExp(`\\b${name}\\b`), '重复平铺会被 spread 覆盖：' + name)
  }
})

test('构造点传值而非提前求值', () => {
  const parent = strip(read('src/composables/dsh/useDshMarket.ts'))
  const i = parent.indexOf('const dshMarketOps = useDshMarketOps({')
  assert.ok(i > 0, '找不到子域构造点')
  const call = parent.slice(i, parent.indexOf('  })', i))
  assert.match(call, /planPlugin: dshMarketPlanPlugin\b/)
  assert.match(call, /latestOf: dshMarketLatestOf\b/)
  // dshMarketHitOf 是 const 解构（无提升），声明必须排在构造点之前，否则 TS2448
  const hit = parent.indexOf('const { dshMarketHitOf } = dshMarketInstalled')
  assert.ok(hit > 0 && hit < i, 'dshMarketHitOf 必须先声明再注入（否则 TS2448）')
  // hitOf 走的是解构出来的同名值，不能写成子域前缀
  assert.match(call, /hitOf: dshMarketHitOf\b/)
})

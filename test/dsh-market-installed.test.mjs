// test/dsh-market-installed.test.mjs
// dsh 插件市场「已装包」子域从 useDshMarket 拆出的契约（2026-11-20 第十一批）：
// 1) 子域不反向 require 父域（会成环），目录与已装状态一律注入；
// 2) 三把判定 / 清单 / 摘要 / 说明只在子域留一份，父域不得残留同名实现；
// 3) 父域只解构 dshMarketHitOf 并由展开带上其余键，已解构的名字不许再点一遍（TS2783）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')
const strip = (src) => src.replace(/\/\/[^\n]*/g, '')

const KEYS = [
  'dshMarketInstalledOf', 'dshMarketInstalledBySpec', 'dshMarketHitOf',
  'dshMarketInstalledList', 'dshMarketInstalledFold', 'dshMarketInstalledSummary',
  'dshMarketInstalledNoteMap', 'dshMarketToggleInstalledFold',
]

test('子域只收注入、不反向引用父域', () => {
  const src = read('src/composables/dsh/useDshMarketInstalled.ts')
  assert.doesNotMatch(src, /from '\.\.\/useDsh'/, '子域不得 require 父 hook')
  assert.doesNotMatch(src, /from '\.\/useDshMarket'/, '子域不得 require 市场父域')
  assert.match(src, /export function useDshMarketInstalled\(/)
  // 纯派生 + 一枚折叠 ref：子域不得发请求（已装状态由市场域取）
  assert.doesNotMatch(strip(src), /services\./, '子域不得自己调宿主')
})

test('实现只有一份，父域无残留', () => {
  const parent = strip(read('src/composables/dsh/useDshMarket.ts'))
  const src = strip(read('src/composables/dsh/useDshMarketInstalled.ts'))
  for (const name of KEYS) {
    assert.match(src, new RegExp(`\\b${name}\\b`), '子域缺实现：' + name)
    // 父域里同名符号只允许出现在「解构某一处」
    const hits = parent.match(new RegExp(`function ${name}\\(|const ${name} = `, 'g')) || []
    assert.equal(hits.length, 0, '父域残留实现：' + name)
  }
})

test('父域只解构 dshMarketHitOf，其余由展开带上', () => {
  const parent = strip(read('src/composables/dsh/useDshMarket.ts'))
  assert.match(parent, /const \{ dshMarketHitOf \} = dshMarketInstalled/)
  const i = parent.lastIndexOf('return {')
  assert.ok(i > 0, '找不到父域返回对象')
  const ret = parent.slice(i)
  assert.match(ret, /\.\.\.dshMarketInstalled\b/)
  // dshMarketHitOf 已解构 → 可以在返回对象里点名；其余由展开带上，不许点名
  for (const name of KEYS) {
    if (name === 'dshMarketHitOf') continue
    assert.doesNotMatch(ret, new RegExp(`\\b${name}\\b`), '重复平铺会被 spread 覆盖：' + name)
  }
})

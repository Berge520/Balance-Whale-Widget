// test/dsh-actions.test.mjs
// dsh「动作发起 + 结果回执」子域从 useDsh 拆出的契约（2026-11-20 第十批）：
// 1) 子域不反向 require ../useDsh（会成环），依赖一律注入；
// 2) 动作实现只在子域留一份，父域不得残留同名 function（否则两套回执各自改状态）；
// 3) 父域用 ...dshActionsDomain 平铺返回，已解构的名字不许再点一遍（TS2783）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')
const strip = (src) => src.replace(/\/\/[^\n]*/g, '')

const ACTIONS = [
  'dshDo', 'dshClearLog', 'dshMaintain', 'dshClearLock', 'dshValueTip',
  'dshOpenPage', 'dshCopyUrl', 'dshLocatePrefix', 'dshPickDir', 'dshAutoDir',
  'dshSetPort', 'dshCopyLog',
]

test('子域只收注入、不反向引用父域', () => {
  const src = read('src/composables/dsh/useDshActions.ts')
  assert.doesNotMatch(src, /from '\.\.\/useDsh'/, '子域不得 require 父域（会成环）')
  assert.match(src, /export function useDshActions\(/)
  // 快照只读：动作域不往 dsh 上写字段（写入归 dshApply / 轮询）
  assert.doesNotMatch(strip(src), /\bdsh\.\w+\s*=[^=]/, '子域不得写快照字段')
})

test('动作实现只有一份，父域无残留', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  const src = strip(read('src/composables/dsh/useDshActions.ts'))
  for (const name of ACTIONS) {
    assert.match(src, new RegExp(`function ${name}\\(`), '子域缺实现：' + name)
    assert.doesNotMatch(parent, new RegExp(`function ${name}\\(`), '父域残留实现：' + name)
  }
  // 二段确认态仍是父域的单枚 ref：子域只经由注入的 dshConfirm 读写，不得自建一份
  assert.doesNotMatch(src, /const dshConfirm = /, '二段确认态必须共用父域那一枚')
  // 招揽态由子域创建、父域经解构拿到同一引用（两处不能各建一个 ref）
  assert.match(src, /const dshWebHint = ref\(false\)/)
  assert.equal((parent.match(/const dshWebHint/g) || []).length, 0, '父域不得再建一个 dshWebHint')
})

test('父域解构 dshWebHint 并由展开带上其余键', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  assert.match(parent, /const \{ dshWebHint \} = dshActionsDomain/)
  const i = parent.lastIndexOf('return {')
  assert.ok(i > 0, '找不到父域返回对象')
  const ret = parent.slice(i)
  assert.match(ret, /\.\.\.dshActionsDomain/)
  // dshWebHint 已解构 → 不许再平铺一遍（TS2783）；其余 12 个由展开带上，也不许点名
  for (const name of ACTIONS.concat('dshWebHint', 'dshValueFlash')) {
    assert.doesNotMatch(ret, new RegExp(`\\b${name}\\b`), '重复平铺会被 spread 覆盖：' + name)
  }
})

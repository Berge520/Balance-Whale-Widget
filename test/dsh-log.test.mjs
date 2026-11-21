// test/dsh-log.test.mjs
// dsh 日志面板子域从 useDsh 拆出的契约（2026-11-20 第七批）：
// 1) 子域不反向 require ../useDsh（会成环），只收注入的快照对象；
// 2) 「滚到底」只能有一份实现：父域各处自动展开都必须走 dshLogShow()，
//    否则出错场景展开后停在日志顶部 —— 而那正是最需要看尾部的时候；
// 3) 自动滚底的 watch 归子域，父域不许再留一份（两份会各滚一次）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')
const strip = (src) => src.replace(/\/\/[^\n]*/g, '')

test('子域只收注入、不反向引用父域', () => {
  const log = read('src/composables/dsh/useDshLog.ts')
  assert.doesNotMatch(log, /from '\.\.\/useDsh'/, '子域不得 require 父域（会成环）')
  assert.match(log, /export function useDshLog\(/)
  // 只读快照里的 log，本域不写它（写入归 dshApply / 进度回显）
  assert.match(strip(log), /dsh:\s*\{\s*log:\s*string\s*\}/)
  assert.doesNotMatch(strip(log), /dsh\.log\s*=/, '子域不得写快照的 log')
})

test('滚到底只有一份实现，且展开动作统一', () => {
  const log = read('src/composables/dsh/useDshLog.ts')
  const parent = read('src/composables/useDsh.ts')
  // 第八批起 dshSettle 搬进快照域，两处自动展开（失败 / 横幅带错）也在那边，一并计入
  const status = read('src/composables/dsh/useDshStatus.ts')
  // 第十批起启停 / 清日志 / 维护三处自动展开随动作域搬走，同样计入
  const actions = read('src/composables/dsh/useDshActions.ts')
  // 唯一的 scrollTop 赋值在子域
  assert.equal((log.match(/scrollTop = /g) || []).length, 1)
  assert.doesNotMatch(strip(parent), /scrollTop/, '父域不得再自己滚日志')
  assert.doesNotMatch(strip(status), /scrollTop/, '快照域不得自己滚日志')
  assert.doesNotMatch(strip(actions), /scrollTop/, '动作域不得自己滚日志')
  // 父域不得再手写 watch(dsh.log)（重复会各滚一次）
  assert.doesNotMatch(strip(parent), /watch\(\(\) => dsh\.log/)
  assert.doesNotMatch(strip(status), /watch\(\(\) => dsh\.log/)
  // 各处自动展开一律走 dshLogShow，而不是直接写 dshLogOpen
  assert.doesNotMatch(strip(parent), /dshLogOpen\.value\s*=/, '自动展开必须走 dshLogShow()')
  assert.doesNotMatch(strip(actions), /dshLogOpen\.value\s*=/, '自动展开必须走 dshLogShow()')
  const auto = (strip(parent).match(/dshLogShow\(\)/g) || []).length
    + (strip(status).match(/dshLogShow\(\)/g) || []).length
    + (strip(actions).match(/dshLogShow\(\)/g) || []).length
  assert.ok(auto >= 5, '自动展开点少了：' + auto)
})

test('父域从子域解构并继续对外平铺（模板零改动）', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  assert.match(parent, /useDshLog\(\{ dsh \}\)/)
  // 返回的 5 个键：dshEl 不在父域体内用 → 只能由 ...dshLogDomain 带出；
  // 其余 4 个已解构 → 不许再平铺一遍（TS2783）
  assert.match(parent, /\.\.\.dshLogDomain/)
  const i = parent.lastIndexOf('return {')
  assert.ok(i > 0, '找不到父域返回对象')
  const ret = parent.slice(i)
  // dshLogEl 由展开带上；已解构的 4 个不许再平铺一遍（TS2783）
  for (const key of ['dshLogOpen', 'setDshLogEl', 'dshLogToggle', 'dshLogShow']) {
    assert.doesNotMatch(ret, new RegExp(`\\b${key}\\b`), '重复平铺会被 spread 覆盖：' + key)
  }
})

// test/dsh-status.test.mjs
// dsh 快照 / 轮询 / 终态收尾子域从 useDsh 拆出的契约（2026-11-20 第八批）：
// 1) 子域不反向 require ../useDsh（会成环），只收注入值；
// 2) 快照对象 dsh 由子域创建、父域解构转出同一引用（市场进度子域往里写 log）；
// 3) 一份实现只留一处：dshApply / dshSettle / dshSyncPolling / onUnmounted 都不许在父域再留副本；
// 4) 版本查询那几枚状态在父域更靠后声明，只能走后置注入（setDshStatusDeps），不得当实参直接传；
// 5) 父域返回对象不许把已解构的名字再平铺一遍（TS2783），dsh / dshStatus 亦然。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')
const strip = (src) => src.replace(/\/\/[^\n]*/g, '')

test('子域只收注入、不反向引用父域', () => {
  const status = strip(read('src/composables/dsh/useDshStatus.ts'))
  assert.doesNotMatch(status, /from '\.\.\/useDsh'/, '子域不得 require 父域（会成环）')
  assert.match(status, /export function useDshStatus\(/)
  // 兄弟子域可以引用（日志面板），但只能单向
  assert.match(status, /from '\.\/useDshLog'/)
  // 不做存储/网络：快照只由宿主回传，子域自己不出网
  assert.doesNotMatch(status, /dbStorage|fetch\(/)
})

test('一份实现只留一处：父域不得残留快照域的实现', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  for (const fn of ['dshApply', 'dshSettle', 'dshStatus', 'dshSyncPolling', 'dshTickSync', 'laterStatus']) {
    assert.doesNotMatch(parent, new RegExp(`function ${fn}\\b`), '父域不得再定义：' + fn)
  }
  // 快照对象与轮询定时器归子域：父域不许再 reactive 一份 dsh / 起第二份轮询
  assert.doesNotMatch(parent, /const dsh = reactive\(/)
  assert.doesNotMatch(parent, /usePolling\(\(\) => dshStatus/)
  // 卸载清理（停轮询 / 停秒表 / 清延迟刷新）只有子域那一处
  assert.doesNotMatch(parent, /onUnmounted\(/, '父域不得再挂卸载清理')
  const status = strip(read('src/composables/dsh/useDshStatus.ts'))
  assert.match(status, /onUnmounted\(/, '卸载清理必须留在快照域')
  assert.match(status, /const dsh = reactive\(/)
})

test('后置注入：靠前的域不许把靠后声明的状态当实参传（TDZ）', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  const i = parent.indexOf('useDshStatus({')
  assert.ok(i > 0, '找不到快照域构造点')
  const call = parent.slice(i, parent.indexOf('})', i))
  for (const key of ['dshVersionsCode', 'dshVersionsQueried', 'dshAutoRefresh', 'dshQueryFailed', 'dshQueryVersions']) {
    assert.doesNotMatch(call, new RegExp(`\\b${key}\\b`), '构造实参不得含靠后声明的：' + key)
  }
  assert.match(parent, /setDshStatusDeps\(\{/)
  // 注入必须发生在快照域构造点之后
  assert.ok(parent.indexOf('setDshStatusDeps({') > i, '注入点必须在构造点之后')
})

test('返回对象：已解构的名字不再平铺（TS2783 防重复）', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  assert.match(parent, /\.\.\.dshStatusDomain/)
  const ret = parent.slice(parent.lastIndexOf('return {'))
  // dsh / dshStatus 已在函数体前段解构 → 只许由 ...dshStatusDomain 带上
  for (const key of ['dsh', 'dshStatus', 'dshApply', 'dshAsync', 'dshNow', 'laterStatus', 'setDshStatusDeps']) {
    assert.doesNotMatch(ret, new RegExp(`(^|[\\s,{])${key}\\s*[,}]`), '重复平铺会被 spread 覆盖：' + key)
  }
})

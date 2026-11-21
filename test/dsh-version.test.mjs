// test/dsh-version.test.mjs
// dsh 版本口径子域从 useDsh 拆出的契约（2026-11-20 第九批）：
// 1) 子域只收注入，不反向 require ../useDsh；
// 2) 一份实现只留一处：版本比较 / 目标版本 / 四句版本文案 / 下拉都不许在父域再留副本；
// 3) 「全卡只有一处报有没有新版」—— dshHasUpdateTip 只在子域定义，父域只转发；
// 4) 版本查询那三枚状态在父域更靠后声明，只能走 getter 后置注入（setDshVersionDeps），不得当实参传；
// 5) 父域返回对象不许把已解构的名字再平铺一遍（TS2783）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')
const strip = (src) => src.replace(/\/\/[^\n]*/g, '')

test('子域只收注入、不反向引用父域', () => {
  const v = strip(read('src/composables/dsh/useDshVersion.ts'))
  assert.doesNotMatch(v, /from '\.\.\/useDsh'/, '子域不得 require 父域（会成环）')
  assert.match(v, /export function useDshVersion\(/)
  // 纯派生域：不碰存储、不出网、不挂生命周期
  assert.doesNotMatch(v, /dbStorage|fetch\(|onUnmounted|setInterval/)
})

test('一份实现只留一处：父域不得残留版本口径的实现', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  for (const name of ['dshVerSemver', 'dshVerNewer', 'dshTargetVersion', 'dshCurVer', 'dshHasUpdateTip',
    'dshCurText', 'dshLatestLabel', 'dshVerMismatch', 'dshVersionOptions', 'dshLatestText', 'dshInstalledVer']) {
    assert.doesNotMatch(parent, new RegExp(`(function|const) ${name}\\b`), '父域不得再定义：' + name)
  }
  // 哨兵常量留在父域（父域自己使用），且只此一份；
  // dshHasVersions 已在第十四批随「主控卡界面态」搬到 ./dsh/useDshMainPanel.ts，父域只解构、不再定义
  assert.equal((parent.match(/const NEWEST_VERSION = /g) || []).length, 1)
  assert.equal((parent.match(/const dshHasVersions = /g) || []).length, 0)
})

test('后置注入：构造实参不含靠后声明的状态，注入点是 getter', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  const i = parent.indexOf('useDshVersion({')
  assert.ok(i > 0, '找不到版本域构造点')
  const call = parent.slice(i, parent.indexOf('})', i))
  for (const key of ['dshHasVersions', 'dshStateText', 'dshQueryFailed']) {
    assert.doesNotMatch(call, new RegExp(`\\b${key}\\b`), '构造实参不得含靠后声明的：' + key)
  }
  const deps = parent.indexOf('setDshVersionDeps({')
  assert.ok(deps > i, '注入点必须在构造点之后')
  // 必须传 getter 而不是值（值会立刻求值 → TDZ）
  const body = parent.slice(deps, parent.indexOf('})', deps))
  assert.equal((body.match(/Of: \(\) => /g) || []).length, 3)
})

test('返回对象：已解构的名字不再平铺（TS2783 防重复）', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  assert.match(parent, /\.\.\.dshVersionDomain/)
  const ret = parent.slice(parent.lastIndexOf('return {'))
  for (const key of ['dshInstalledVer', 'setDshVersionDeps', 'dshTargetVersion', 'dshVerNewer']) {
    assert.doesNotMatch(ret, new RegExp(`(^|[\\s,{])${key}\\s*[,}]`), '重复平铺会被 spread 覆盖：' + key)
  }
})

// test/dsh-main-panel.test.mjs
// dsh 主控卡界面态子域从 useDsh 拆出的契约（2026-11-20 第十四批）：
// 1) 子域只收注入，不反向 require ../useDsh；
// 2) 一份实现只留一处：状态一句话 / Node 一行 / 忙态 / 四个折叠动作 / 自动刷新开关不许在父域再留副本；
// 3) dshFolds 由父域持有（说明域也读它的 notes 一格），子域只接收引用、不得自己 reactive 一份；
// 4) dshConfirm 用 getter/setter 薄壳注入，且声明早于两个构造点（否则 TDZ）；
// 5) 靠后声明的查询状态走 setDshPanelDeps 后置注入，注入点在构造点之后、dshQueryVersions 取出之后；
// 6) dshToggleNotes 留在父域（要读说明域的 dshNotesFresh），不在子域；
// 7) 父域返回对象不许把已解构的名字再平铺一遍（TS2783）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')
const strip = (src) => src.replace(/\/\/[^\n]*/g, '')

test('子域只收注入、不反向引用父域', () => {
  const v = strip(read('src/composables/dsh/useDshMainPanel.ts'))
  assert.doesNotMatch(v, /from '\.\.\/useDsh'/, '子域不得 require 父域（会成环）')
  assert.match(v, /export function useDshMainPanel\(/)
  // 纯界面态：只有两处存储读写（自动刷新开关），不挂生命周期、不出网
  assert.doesNotMatch(v, /fetch\(|onUnmounted|setInterval/)
  assert.equal((v.match(/dbStorage\./g) || []).length, 2, '只许读写 whale:dshAutoRefreshVersions 两处')
})

test('一份实现只留一处：父域不得残留界面态的实现', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  for (const name of ['dshStateText', 'dshNodeText', 'dshBusy', 'dshHasVersions', 'DSH_QUERY_MSG',
    'dshAutoRefresh', 'dshToggleAutoRefresh', 'dshToggleTrouble', 'dshToggleAdvanced',
    'dshToggleHelp', 'dshConfirmCancel', 'dshToggleVersions']) {
    assert.doesNotMatch(parent, new RegExp(`(function|const) ${name}\\b`), '父域不得再定义：' + name)
  }
  // 自动刷新键名也是子域唯一持有
  assert.doesNotMatch(parent, /KEY_DSH_AUTO_REFRESH/, '持久化键只许子域持有')
})

test('dshFolds 由父域持有，子域不自建 reactive 副本', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  const v = strip(read('src/composables/dsh/useDshMainPanel.ts'))
  assert.equal((parent.match(/const dshFolds = reactive\(/g) || []).length, 1, '折叠区只能父域建一份')
  assert.doesNotMatch(v, /reactive/, '子域不得自建 reactive（会与父域脱钩）')
  // dshToggleNotes 留在父域：要读 dshNotesFresh（说明域）
  assert.match(parent, /function dshToggleNotes\(\)/)
  assert.doesNotMatch(v, /dshToggleNotes/, '写在界面态子域必然漂移（两处各写「何时取」）')
})

test('dshConfirm 声明早于两个构造点，且以 getter/setter 薄壳注入', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  const decl = parent.indexOf('const dshConfirm = ref(')
  assert.ok(decl > 0, '找不到 dshConfirm 声明')
  assert.ok(decl < parent.indexOf('useDshActions({'), 'dshConfirm 必须早于动作域构造点')
  assert.ok(decl < parent.indexOf('useDshMainPanel({'), 'dshConfirm 必须早于界面态域构造点')
  const shells = parent.match(/dshConfirm: \{ get value\(\)/g) || []
  assert.equal(shells.length, 2, '两处都只能传 getter/setter 薄壳')
})

test('后置注入：靠后声明的查询状态走 setDshPanelDeps，且在说明域之后', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  const build = parent.indexOf('useDshMainPanel({')
  const call = parent.slice(build, parent.indexOf('})', build))
  for (const key of ['dshVersionsQueried', 'dshQueryFailed', 'dshQueryVersions']) {
    assert.doesNotMatch(call, new RegExp(`\\b${key}\\b`), '构造实参不得含靠后声明的：' + key)
  }
  const deps = parent.indexOf('setDshPanelDeps({')
  assert.ok(deps > build, '注入点必须在构造点之后')
  assert.ok(deps > parent.indexOf('const { dshQueryVersions, ...dshQueryState } = queryDomain'),
    '注入点必须在 dshQueryVersions 取出之后（第十五批起来自查询链路子域）')
  const body = parent.slice(deps, parent.indexOf('})', deps))
  // 每枚靠后声明的状态都必须传 getter（ref 的 .value 要实时可读）。
  // 不是硬编码个数：新增注入项（如 dshMarketBusyOf）只要走 getter 就算合规 ——
  // 断言的是「注入项一律 getter」这条纪律，不是「恰好两枚」这个当时的数字。
  assert.ok((body.match(/Of: \(\) => /g) || []).length >= 2, '靠后声明的状态一律传 getter')
  // 反向兜底：不允许出现直接把 ref 传进去的写法（.value 会冻在构造那一刻）
  assert.doesNotMatch(body, /\bOf:(?! \(\) => )/, '注入项必须是 getter，不能传值')
  assert.match(body, /dshQueryVersionsRun: dshQueryVersions/)
})

test('返回对象：子域整体展开，已解构的名字不再平铺（TS2783 防重复）', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  assert.match(parent, /\.\.\.dshPanelDomain/)
  const ret = parent.slice(parent.lastIndexOf('return {'))
  for (const key of ['dshHasVersions', 'dshStateText', 'setDshPanelDeps', 'dshAutoRefresh', 'DSH_QUERY_MSG']) {
    assert.doesNotMatch(ret, new RegExp(`(^|[\\s,{])${key}\\s*[,}]`), '重复平铺会被 spread 覆盖：' + key)
  }
})

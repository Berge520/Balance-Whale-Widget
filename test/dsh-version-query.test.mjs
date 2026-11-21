// test/dsh-version-query.test.mjs
// 「查询可用版本」链路从 useDsh 拆出的契约（2026-11-20 第十五批）：
// 1) 子域只收注入，不反向 require ../useDsh；
// 2) 四枚状态与发起收尾只留一处，父域不许再留副本；
// 3) 子域不得自己重建快照对象 dsh，也不得写 dbStorage（查过标记由宿主随快照带回）；
// 4) 构造顺序：查询链路子域早于说明域（说明域要读查询四态），且实参不含靠后声明；
// 5) 三处后置注入（快照域 / 版本域 / 界面态域）都在查询四态与 dshQueryVersions 取出之后；
// 6) 父域返回对象不许把已解构的 dshQueryVersions 再平铺一遍（TS2783）。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')
const strip = (src) => src.replace(/\/\/[^\n]*/g, '')
const SUB = 'src/composables/dsh/useDshVersionQuery.ts'

test('子域只收注入、不反向引用父域，不重建快照、不写存储', () => {
  const v = strip(read(SUB))
  assert.match(v, /export function useDshVersionQuery\(/)
  assert.doesNotMatch(v, /from '\.\.\/useDsh'/, '子域不得 require 父域（会成环）')
  assert.doesNotMatch(v, /reactive\(|onUnmounted|setInterval/, '子域只做一次性探测，不挂轮询')
  assert.doesNotMatch(v, /dbStorage|getItem|setItem/, '查过标记由宿主随快照带回，页面不写同步库')
  // dsh 是快照对象，必须由父域传入，子域不许自己造一份
  assert.doesNotMatch(v, /const dsh = reactive/, '快照对象必须由父域注入')
})

test('一份实现只留一处：父域与说明域都不得残留查询链路的实现', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  const notes = strip(read('src/composables/dsh/useDshNotes.ts'))
  for (const name of ['dshQueryVersions', 'dshQueryFailed', 'dshVersionsQueried', 'dshVersionsCode']) {
    assert.doesNotMatch(parent, new RegExp(`(function|const) ${name}\\b`), '父域不得再定义：' + name)
    assert.doesNotMatch(notes, new RegExp(`(function|const) ${name}\\b`), '说明域不得再定义：' + name)
  }
  assert.doesNotMatch(parent, /dshQueryToken/, '查询令牌只许子域持有')
  assert.doesNotMatch(notes, /\bdshQueryToken\b|\blistVersions\b/, '说明域不再发起版本查询')
  // 说明域仍要 dshStatus（取数期间快轮询），但不该再收查询四态
  for (const key of ['dshQueryFailed', 'dshVersionsQueried', 'dshVersionsCode']) {
    assert.doesNotMatch(notes, new RegExp(`\\b${key}\\b`), '说明域入参不该再有：' + key)
  }
})

test('构造顺序：查询链路子域早于说明域，两者实参都不含靠后声明', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  const q = parent.indexOf('useDshVersionQuery({')
  const n = parent.indexOf('useDshNotes({')
  assert.ok(q > 0 && n > 0, '两个构造点都要在')
  assert.ok(q < n, '说明域要读查询四态，必须建在查询链路子域之后')
  const qCall = parent.slice(q, parent.indexOf('})', q))
  for (const key of ['dshQueryFailed', 'dshVersionsQueried', 'dshVersionsCode', 'dshQueryVersions']) {
    assert.doesNotMatch(qCall, new RegExp(`\\b${key}\\b`), '查询子域构造实参不得含它自己产出的：' + key)
  }
  assert.match(qCall, /dshStatus: \(\) => dshStatus\(\)/, '立刻刷新走箭头薄壳，别传未赋值的引用')
  assert.match(qCall, /DSH_QUERY_MSG/, '哨兵文案由界面态子域注入')
})

test('三处后置注入都在查询四态与 dshQueryVersions 取出之后', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  const pick = parent.indexOf('} = queryDomain')
  assert.ok(pick > 0, '找不到从 queryDomain 取值的解构')
  for (const call of ['setDshStatusDeps({', 'setDshVersionDeps({', 'setDshPanelDeps({']) {
    const at = parent.indexOf(call)
    assert.ok(at > pick, call + ' 必须在查询四态取出之后')
  }
  // 三处注入都用 getter，保持实时可读
  const ver = parent.slice(parent.indexOf('setDshVersionDeps({'))
  assert.match(ver, /dshQueryFailedOf: \(\) => dshQueryFailed\.value/)
})

test('返回对象：查询子域整体展开，已解构的 dshQueryVersions 不再平铺（TS2783 防重复）', () => {
  const parent = strip(read('src/composables/useDsh.ts'))
  assert.match(parent, /\.\.\.queryDomain/)
  const ret = parent.slice(parent.lastIndexOf('return {'))
  assert.doesNotMatch(ret, /(^|[\s,{])dshQueryVersions\s*[,}]/, '重复平铺会被 spread 覆盖')
})

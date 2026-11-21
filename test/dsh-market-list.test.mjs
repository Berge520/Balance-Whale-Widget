// test/dsh-market-list.test.mjs
// dsh 插件市场「列表视图」子域从 useDshMarket 拆出的契约（2026-11-20 第十三批）：
// 1) 子域不反向 require 父域（会成环），四份快照与 hitOf 一律注入；
// 2) 筛选 / 排序 / 分类 chip / 更新判定与文案 / 分页只在子域留一份，父域不得残留同名实现；
// 3) 父域返回对象整体展开子域，且已解构的名字不再逐个点名（否则 TS2783 / no-unused-vars）；
// 4) 构造点必须在已装包一族之后（hitOf 从这里取），否则 TS2448。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

const read = (rel) => fs.readFileSync(new URL(`../${rel}`, import.meta.url), 'utf8')
const strip = (src) => src.replace(/\/\/[^\n]*/g, '')

const FUNCS = [
  // 写入口（点一下改一项的包装）
  'dshMarketToggleCatExpand', 'dshMarketPickCategory', 'dshMarketSetKeyword', 'dshMarketSetState',
  'dshMarketToggleOnlyUpdate', 'dshMarketToggleOnlyCompat', 'dshMarketPageTo',
  // 更新判定与文案
  'dshMarketUpdateOf', 'dshMarketHasUpdate', 'dshMarketPlainDep', 'dshMarketPlainDepTip',
  'dshMarketVersionText', 'dshMarketUpdateTip',
  // 排序 / 分类
  'dshMarketPickSort', 'dshMarketSortTip', 'dshMarketCategoryText',
]
// computed 形态的派生（不能用 function 断言）
const COMPUTED = [
  'dshMarketSortLabel', 'dshMarketCategories', 'dshMarketCategoryCount', 'dshMarketCategorySplit',
  'dshMarketCategoryZh', 'dshMarketList', 'dshMarketPageList', 'dshMarketPageItems',
]
const DERIVED = ['dshMarketCatExpand', 'dshMarketKeyword', 'dshMarketCategory', 'dshMarketState',
  'dshMarketSort', 'dshMarketSortDesc', 'dshMarketPageNo', 'dshMarketOnlyUpdate', 'dshMarketOnlyCompat']

test('子域只收注入、不反向引用父域', () => {
  const src = read('src/composables/dsh/useDshMarketList.ts')
  assert.doesNotMatch(src, /from '\.\.\/useDsh'/, '子域不得 require 父 hook')
  assert.doesNotMatch(src, /from '\.\/useDshMarket'/, '子域不得 require 市场父域')
  assert.match(src, /export function useDshMarketList\(/)
})

test('实现只有一份，父域无残留', () => {
  const parent = strip(read('src/composables/dsh/useDshMarket.ts'))
  const src = strip(read('src/composables/dsh/useDshMarketList.ts'))
  for (const name of FUNCS) {
    assert.match(src, new RegExp(`function ${name}\\(`), '子域缺实现：' + name)
    assert.doesNotMatch(parent, new RegExp(`function ${name}\\(`), '父域残留实现：' + name)
  }
  for (const name of COMPUTED) {
    assert.match(src, new RegExp(`const ${name} = computed`), '子域缺派生值：' + name)
    assert.doesNotMatch(parent, new RegExp(`const ${name} = computed`), '父域残留声明：' + name)
  }
  for (const name of DERIVED) {
    assert.match(src, new RegExp(`const ${name} = (ref|reactive)`), '子域缺状态：' + name)
    assert.doesNotMatch(parent, new RegExp(`const ${name} = (ref|reactive)`), '父域残留声明：' + name)
  }
  // 分页常量也只许有一份
  assert.match(src, /const DSH_MARKET_PAGE\b/)
  assert.doesNotMatch(parent, /const DSH_MARKET_PAGE\b/)
})

test('父域返回对象整体展开列表视图域', () => {
  const parent = strip(read('src/composables/dsh/useDshMarket.ts'))
  const i = parent.lastIndexOf('return {')
  assert.ok(i > 0, '找不到父域返回对象')
  const ret = parent.slice(i)
  assert.match(ret, /\.\.\.dshMarketListDomain\b/)
  // 上面已解构的名字再点名会被 spread 覆盖（TS2783），lint 也会报未用
  for (const name of ['dshMarketList', 'dshMarketPlainDep', 'dshMarketPlainDepTip', 'dshMarketUpdateOf',
    'dshMarketPageList', 'dshMarketOnlyUpdate', 'dshMarketOnlyCompat']) {
    assert.doesNotMatch(ret, new RegExp(`\\b${name}\\b`), '重复平铺会被 spread 覆盖：' + name)
  }
})

test('构造点在已装包一族之后，hitOf 传同名值', () => {
  const parent = strip(read('src/composables/dsh/useDshMarket.ts'))
  const i = parent.indexOf('const dshMarketListDomain = useDshMarketList({')
  assert.ok(i > 0, '找不到子域构造点')
  const call = parent.slice(i, parent.indexOf('  })', i))
  assert.match(call, /hitOf: dshMarketHitOf\b/)
  // dshMarketHitOf 是 const 解构（无提升），声明必须排在构造点之前，否则 TS2448
  const hit = parent.indexOf('const { dshMarketHitOf } = dshMarketInstalled')
  assert.ok(hit > 0 && hit < i, 'dshMarketHitOf 必须先声明再注入（否则 TS2448）')
})

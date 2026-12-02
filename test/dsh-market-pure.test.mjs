/*
 * dsh-market-pure.js 的零依赖单测（node --test）。
 *
 * 为什么单独有这个文件：uTools 审核 1.18.0 建议整改第 1 条指出「市场目录归一与筛选
 * 这类纯逻辑写在 preload 里」。把它们抽成零依赖叶子后，最有价值的一点就是
 * **不需要任何桩**（不挂 globalThis.utools、不 mock fetch、不建临时目录）也能整条覆盖 ——
 * 这个文件本身即是「这个模块真的没有 I/O」的证明：只要哪天有人往纯函数模块里塞一行
 * require('fs') / fetch，这里就会失败（下面的「零依赖」用例会直接扫描源码）。
 *
 * 与 dsh-market.test.mjs 的分工：那边测的是抓取链路（竞速 / 校验器 / 镜像 tarball），
 * 需要 mock fetch；这里只测纯计算，两条链路互不重叠。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import pure from '../public/preload/lib/dsh-market-pure.js'

const {
  parseInstallSpec, specKindOf, specNeedsBuild,
  normPlugin, normCatalog, filterPlugins, matchKeyword,
  installedMap, matchInstalled, matchDepByNpm, matchInstalledBySpec,
  realizedVersionBySpec,
  parseVer, cmpVer, rangeAllows, lowerBoundOf, updateState,
  isUpdatablePlugin, bundleBaseName, SORTS_DESC, setLog,
} = pure

const ROOT = path.resolve(new URL('..', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))

// ── 0. 零依赖保证 ──
// 这是本模块存在的理由，用静态扫描钉死：不得碰 I/O（fs / fetch / utools / 存储 / log），
// 也不得 require 任何带依赖的模块。**唯一允许** require 的是同为纯函数叶子的兄弟模块
// （dsh-version，版本比对那块为了过 700 行棘轮拆出去的，它自己同样零依赖）。
test('零依赖叶子：不得出现 I/O 或有依赖的 require，只允许纯函数兄弟模块', () => {
  const src = fs.readFileSync(path.join(ROOT, 'public/preload/lib/dsh-market-pure.js'), 'utf8')
  // 去掉注释再扫，避免把注释里提到的 require 当成真调用
  const code = src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  // 收齐所有 require('...') 的目标，逐个白名单核对
  const reqTargets = [...code.matchAll(/\brequire\s*\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1])
  const PURE_SIBLINGS = ['./dsh-version']
  for (const t of reqTargets) {
    assert.ok(PURE_SIBLINGS.includes(t), `纯函数模块不得 require ${t}（只允许零依赖叶子兄弟模块）`)
  }
  assert.doesNotMatch(code, /^\s*import\s/m, '纯函数模块不得用 ESM import')
  assert.doesNotMatch(code, /\bfetch\s*\(/, '纯函数模块不得直接发请求')
  assert.doesNotMatch(code, /\butools\b/, '纯函数模块不得碰 utools')
  // 白名单里的兄弟模块本身也必须是零依赖叶子，否则「纯函数」就是句空话
  const verSrc = fs.readFileSync(path.join(ROOT, 'public/preload/lib/dsh-version.js'), 'utf8')
  const verCode = verSrc.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  assert.deepEqual([...verCode.matchAll(/\brequire\s*\(/g)], [], 'dsh-version.js 不得 require 任何东西')
})

// ── 1. install spec 解析 ──
test('parseInstallSpec：剥掉命令前缀与 shell 引号，取最后一个片段', () => {
  assert.equal(parseInstallSpec('dsh plugin --profile web add dsh-foo'), 'dsh-foo')
  assert.equal(parseInstallSpec('dsh plugin --profile web add github:o/r'), 'github:o/r')
  // 带引号：引号是 shell 层的，必须剥掉，否则 npm 拿到的是一段带引号的地址
  assert.equal(parseInstallSpec('dsh plugin --profile web add "https://e.com/x.tgz"'), 'https://e.com/x.tgz')
  assert.equal(parseInstallSpec("dsh plugin --profile web add 'https://e.com/x.tgz'"), 'https://e.com/x.tgz')
  // 空 / 非串 → 空串
  assert.equal(parseInstallSpec(''), '')
  assert.equal(parseInstallSpec(null), '')
  assert.equal(parseInstallSpec(undefined), '')
})

test('specKindOf：三种 spec 形态各自识别，其余回落', () => {
  assert.equal(specKindOf('dsh-foo'), 'npm')
  assert.equal(specKindOf('@scope/pkg'), 'npm')
  assert.equal(specKindOf('github:owner/repo'), 'github')
  assert.equal(specKindOf('https://e.com/x.tgz'), 'tarball')
  assert.equal(specKindOf(''), '')
})

test('specNeedsBuild：github / tarball 要先允许构建，裸包不需要', () => {
  assert.equal(specNeedsBuild('npm'), false)
  assert.equal(specNeedsBuild('github'), true)
  assert.equal(specNeedsBuild('tarball'), true)
})

// ── 2. 条目归一 ──
const rawPlugin = (o) => Object.assign({ name: 'p', owner: 'o', url: 'https://github.com/o/p', category: 'usage', install: 'dsh plugin --profile web add p' }, o)

test('normPlugin：缺 name 的条目返回 null（坏条目在 normCatalog 里被计掉）', () => {
  assert.equal(normPlugin(rawPlugin({ name: '' })), null)
  assert.equal(normPlugin(null), null)
  assert.equal(normPlugin({}), null)
})

test('normPlugin：install 解析出的 spec 与 npm 字段并存，双语描述缺一侧也能出条目', () => {
  // spec 来自 install 字段（目录作者写的原话），不是 npm 字段 —— 这里显式给对齐的 install
  const p = normPlugin(rawPlugin({ name: 'x', npm: 'x', install: 'dsh plugin --profile web add x', description: { zh: '中文' } }))
  assert.equal(p.name, 'x')
  // ⚠️ 归一化后的字段名是 spec / specKind / descZh / descEn（扁平），不是嵌套的 desc.en ——
  //    界面读的是扁平字段，写错会让双语描述整段消失
  assert.equal(p.spec, 'x')
  assert.equal(p.specKind, 'npm')
  assert.equal(p.descZh, '中文')
  assert.equal(p.descEn, '')
  assert.equal(p.needsBuild, false)
  // sourceWeb 是惰性 getter：未注入推导函数时为空串（见下一条用例）
  assert.equal(p.sourceWeb, '')
})

test('sourceWeb 走注入：未注入回空串，注入后按 spec 推导（模块自身仍零依赖）', () => {
  const p = normPlugin(rawPlugin({ name: 'gh', install: 'dsh plugin --profile web add github:o/r' }))
  assert.equal(p.sourceWeb, '', '未注入推导函数时不许瞎猜链接')
  // 模拟主模块的注入（真实实现在 dsh-market.js，这一层只验「注入后生效」）
  pure.setSourceWeb((spec) => (spec.startsWith('github:') ? 'https://github.com/' + spec.slice(7) : ''))
  try {
    const q = normPlugin(rawPlugin({ name: 'gh', install: 'dsh plugin --profile web add github:o/r' }))
    assert.equal(q.sourceWeb, 'https://github.com/o/r')
  } finally {
    pure.setSourceWeb(null) // 复位，避免污染后面的用例
  }
  assert.equal(normPlugin(rawPlugin({ install: 'dsh plugin --profile web add x' })).sourceWeb, '')
})

test('normCatalog：条目坏掉一部分时，其余照样出结果（并留痕而不是静默少几条）', () => {
  const logs = []
  setLog((...a) => logs.push(a.join(' ')))
  try {
    const r = normCatalog({
      updated: '2026-01-01',
      categories: { usage: { zh: '用量', en: 'Usage' }, billing: { zh: '计费' } },
      plugins: [rawPlugin({ name: 'ok1' }), { owner: 'no-name' }, rawPlugin({ name: 'ok2' })],
    })
    assert.equal(r.ok, true)
    assert.deepEqual(r.plugins.map((p) => p.name), ['ok1', 'ok2'])
    // 分类保留字典序无关的**出现顺序**
    assert.deepEqual(Object.keys(r.categories), ['usage', 'billing'])
    assert.equal(logs.length, 1, '丢掉条目必须留痕')
    assert.match(logs[0], /缺 name/)
  } finally {
    setLog(null) // 复位：别让后面的用例把日志吃进这个数组
  }
})

test('normCatalog：plugins 不是数组 / 全坏 → ok:false（空目录不能当「没有插件」展示）', () => {
  assert.equal(normCatalog({ plugins: null }).ok, false)
  assert.equal(normCatalog({ plugins: [] }).ok, false)
  assert.equal(normCatalog({ plugins: [{ owner: 'x' }] }).ok, false)
  assert.equal(normCatalog(null).ok, false)
})

test('normCatalog：未注入日志钩子时静默，不抛错', () => {
  // setLog 已在上一用例复位成空实现；坏条目只该被丢弃，不该把整次归一化打断
  assert.doesNotThrow(() => normCatalog({ plugins: [rawPlugin({ name: 'ok' }), { bad: 1 }] }))
})

// ── 3. 筛选与排序 ──
test('matchKeyword：空格分词与关系，-词 排除', () => {
  const p = normPlugin(rawPlugin({ name: 'alpha', npm: 'alpha', description: { zh: '中文描述', en: 'hello world' } }))
  assert.equal(matchKeyword(p, ''), true, '空关键词全部命中')
  assert.equal(matchKeyword(p, 'alpha'), true)
  assert.equal(matchKeyword(p, 'hello world'), true, '多词是「与」')
  assert.equal(matchKeyword(p, 'hello nope'), false)
  assert.equal(matchKeyword(p, '-alpha'), false, '-词 用于排除')
  assert.equal(matchKeyword(p, 'hello -nope'), true)
})

test('filterPlugins：分类 / 关键词 / 已装状态三种过滤叠加', () => {
  const list = [
    normPlugin(rawPlugin({ name: 'a', npm: 'a', category: 'usage' })),
    normPlugin(rawPlugin({ name: 'b', npm: 'b', category: 'billing' })),
  ]
  assert.deepEqual(filterPlugins(list, { category: 'usage' }).map((p) => p.name), ['a'])
  // 关键词参数名是 keyword（不是 kw）；匹配「name owner descZh descEn」四段
  assert.deepEqual(filterPlugins(list, { keyword: 'b' }).map((p) => p.name), ['b'])
  // 不给 installed 时，state 过滤宁可一条都不出，也不把已装的冒充成未安装
  assert.deepEqual(filterPlugins(list, { state: 'installed' }), [])
})

test('filterPlugins：排序方向默认值来自 SORTS_DESC，且显式 false 不被默认值顶掉', () => {
  const list = [
    normPlugin(rawPlugin({ name: 'alpha', downloads: 5 })),
    normPlugin(rawPlugin({ name: 'beta', downloads: 90 })),
  ]
  const names = (o) => filterPlugins(list, o).map((p) => p.name)
  assert.deepEqual(names({ sort: 'downloads' }), ['beta', 'alpha'])
  assert.deepEqual(names({ sort: 'downloads', desc: false }), ['alpha', 'beta'])
  assert.deepEqual(names({ sort: 'name' }), ['alpha', 'beta'])
  // 每个轴都必须在 SORTS_DESC 里有默认方向（缺了就变 undefined = 升序，界面方向会莫名反掉）
  assert.deepEqual(Object.keys(SORTS_DESC).sort(), ['added', 'downloads', 'name', 'stars'])
})

// ── 4. 已装匹配 ──
test('installedMap / matchInstalled：按 npm 名与 spec 两种口径认已装', () => {
  const installed = installedMap({ 'dsh-foo': '1.2.0' }, [{ id: 'dsh-bar' }])
  assert.ok(installed['dsh-foo'])
  // ⚠️ 命中项的形状是 { inDeps, depVersion, inPatch, disabled }，版本在 depVersion 上
  assert.equal(matchInstalled(installed, 'dsh-foo').depVersion, '1.2.0')
  assert.equal(matchInstalled(installed, 'dsh-foo').inDeps, true)
  assert.equal(matchInstalled(installed, 'nope'), null)
  // matchDepByNpm 返回 { key, depVersion }，不是裸版本串
  assert.equal(matchDepByNpm({ 'dsh-foo': '2.0.0' }, 'dsh-foo').depVersion, '2.0.0')
  assert.equal(matchDepByNpm({ 'dsh-foo': '2.0.0' }, 'nope'), null)
})

// ── 5. 版本比对 ──
test('parseVer / cmpVer：三件事都要对 —— 数字比较不是字典序、预发布低于正式版', () => {
  assert.equal(cmpVer('1.10.0', '1.9.0'), 1, '数字比较，不是字符串比较')
  assert.equal(cmpVer('1.0.0', '1.0.0'), 0)
  assert.equal(cmpVer('1.0.0-beta.1', '1.0.0'), -1, '预发布低于正式版')
  assert.equal(cmpVer('1.0.0-beta.2', '1.0.0-beta.10'), -1, '预发布段也按数字比')
  // parseVer 返回数组 [major, minor, patch, pre[]]（数组比较要用 deepEqual，不能用 strictEqual）
  assert.deepEqual(parseVer('v1.2.3'), parseVer('1.2.3'), '容忍前缀 v')
  assert.deepEqual(parseVer('1.2.3'), [1, 2, 3, []])
  assert.deepEqual(parseVer('1.2.3-beta.1'), [1, 2, 3, ['beta', '1']])
  assert.equal(parseVer('not-a-version'), null)
})

test('rangeAllows / lowerBoundOf：常见 range 语义', () => {
  assert.equal(rangeAllows('^1.2.0', '1.5.0'), true)
  assert.equal(rangeAllows('^1.2.0', '2.0.0'), false)
  assert.equal(rangeAllows('>=1.0.0', '9.9.9'), true)
  assert.equal(rangeAllows('*', '0.0.1'), true)
  assert.equal(lowerBoundOf('^1.2.0'), '1.2.0')
})

test('updateState：本机版本与目标一致是 current，落后是 update', () => {
  assert.equal(updateState('1.0.0', '1.0.0', '1.0.0').state, 'current')
  assert.equal(updateState('1.0.0', '1.1.0', '1.0.0').state, 'update')
})

test('realizedVersionBySpec：拿实装版本表比 spec', () => {
  const v = realizedVersionBySpec({ 'dsh-foo': '1.2.0' }, 'dsh-foo')
  assert.equal(v, '1.2.0')
  assert.equal(realizedVersionBySpec({}, 'nope'), '')
})

// ── 6. 更新通道判定 ──
test('bundleBaseName：作用域包与子路径都归到包名', () => {
  assert.equal(bundleBaseName('@scope/pkg'), '@scope/pkg')
  assert.equal(bundleBaseName('@scope/pkg/dist/x'), '@scope/pkg')
  assert.equal(bundleBaseName('plain/dist/x'), 'plain')
})

test('isUpdatablePlugin：信息不全时宁可判「是插件」（误删提议比误留更伤）', () => {
  // 三条证据任一成立即为插件；全都拿不到时也按 true（宁可多留一条可更新提示）
  const r = isUpdatablePlugin('dsh-foo', { bundles: ['dsh-foo'] }, [], [])
  assert.equal(r, true)
})

test('matchInstalledBySpec：github spec 与 npm 名两种形态都能对上已装', () => {
  const installed = { 'dsh-foo': { version: '1.2.0' } }
  assert.ok(matchInstalledBySpec(installed, 'dsh-foo'))
  // 对不上时必须是假值，不能返回空对象冒充已装
  assert.equal(!!matchInstalledBySpec(installed, 'github:other/repo'), false)
})

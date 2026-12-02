/*
 * check-shared.mjs 的**自检**（node --test，零依赖）。
 *
 * 思路同上游 ci-audit-selftest.mjs：门禁「坏了也会绿」这件事，只有反过来喂坏样本才暴露。
 * 本脚本最关键的一处防线是 **「两侧都读失败不得被判成一致」** ——
 *   marker 写错 → 两侧都抛同一条错误串 → 朴素的 `new Set(values).size === 1` 会判「一致」，
 *   门禁被绕过（脚本末尾 failed.length 分支专门拦这个）。
 * 下面就把这条、以及「不一致必红 / 一致必绿」逐条钉死。
 *
 * 样本经 CS_ROOT / CS_CHECKS 注入；真实构建不设这两个变量，走脚本内置的 CHECKS。
 */
import test, { after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SCRIPT = path.join(ROOT, 'scripts', 'check-shared.mjs')

// 每个用例一座临时样本仓库，跑完统一删（见下面的 after）：不删的话每轮 npm test
// 在 %TEMP% 里攒十几个 whale-cs-selftest-*
const tmpRoots = []
function makeRepo(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-cs-selftest-'))
  tmpRoots.push(root)
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(root, rel)
    fs.mkdirSync(path.dirname(p), { recursive: true })
    fs.writeFileSync(p, content)
  }
  return root
}

function runScript({ root, checks }) {
  return spawnSync(process.execPath, [SCRIPT], {
    env: { ...process.env, CS_ROOT: root, CS_CHECKS: JSON.stringify(checks) },
    encoding: 'utf8',
  })
}

after(() => {
  for (const root of tmpRoots) fs.rmSync(root, { recursive: true, force: true })
})

// 一条「两文件取同一 marker」的最小用例
const twoWay = (name, marker, fileA, fileB, kind = 'number') => ({
  name,
  parts: [
    { file: fileA, pick: kind, marker },
    { file: fileB, pick: kind, marker },
  ],
})

// 气泡参数拆到 src/bubble/bubble-metrics.js 后（体积棘轮），真实的三条校验改从那儿取数。
// 取数 marker 带了 `export ` 前缀，而渲染器里已不再有这些常量 —— 这里直接钉住「取数列指向新文件」，
// 防止有人把路径改回渲染器：改回去时 bubbleFontFromJs('export const BUBBLE_FONT =') 取不到值，
// 三条气泡校验会整体失效（两侧都读失败 → 被「两侧都读失败必红」那条逻辑兜住，但文案会变成
// 一句莫名其妙的「读失败」）。本用例把失败点提前到文件名这一层。
test('气泡参数取数指向 bubble-metrics.js（拆出后不得指回渲染器）', () => {
  const script = fs.readFileSync(SCRIPT, 'utf8')
  // 常量声明在文件顶部，校验块在中部 —— 两段分开断言，别指望一个切片同时含两者
  assert.match(script, /const BUBBLE_METRICS = 'src\/bubble\/bubble-metrics\.js'/)
  const block = script.slice(
    script.indexOf("name: '气泡字号基准 BUBBLE_FONT'"),
    script.indexOf("name: '到点留言长度上限"),
  )
  assert.ok(block.length > 0, '应能切出三条气泡校验的代码块')
  assert.doesNotMatch(block, /file: BUBBLE_RENDER/)
  // 三条校验都必须带 export 前缀取数：新文件里常量是导出的，不带前缀取不到
  assert.match(block, /bubbleFontFromJs\('export const BUBBLE_FONT ='\)/)
  assert.match(block, /themeDefaultFromJs\('export const THEMES ='\)/)
  assert.match(block, /uDivisorFromJsComment\('export const BUBBLE_FONT ='\)/)
})

test('基线：两处同值必须全绿', () => {
  const root = makeRepo({
    'a.js': 'const WIN_PAD = 200\n',
    'b.js': 'const WIN_PAD = 200\n',
  })
  const r = runScript({ root, checks: [twoWay('窗口留白', 'const WIN_PAD', 'a.js', 'b.js')] })
  assert.equal(r.status, 0, `应通过：\n${r.stdout}${r.stderr}`)
  assert.match(r.stdout, /一致/)
})

test('不一致必红：两处不同值被点名', () => {
  const root = makeRepo({
    'a.js': 'const WIN_PAD = 200\n',
    'b.js': 'const WIN_PAD = 999\n',
  })
  const r = runScript({ root, checks: [twoWay('窗口留白', 'const WIN_PAD', 'a.js', 'b.js')] })
  assert.equal(r.status, 1, '不一致应退出非 0')
  assert.match(r.stderr, /不一致/)
})

test('两侧都读失败必红：marker 两边都写错时不得被判成「一致」（门禁绕过回归）', () => {
  const root = makeRepo({
    'a.js': 'const OTHER = 1\n',
    'b.js': 'const OTHER = 2\n',
  })
  // marker 在两边都不存在 → 两处都抛错误。若判等逻辑是 `new Set([err,err]).size===1`，
  // 就会被误判成一致、静默放行 —— 这正是这条用例要钉死的。
  const r = runScript({ root, checks: [twoWay('幽灵键', 'const GHOST', 'a.js', 'b.js')] })
  assert.equal(r.status, 1, '两侧都读失败必须退出非 0')
  assert.match(r.stderr, /读取失败/)
})

test('单侧读失败必红：一处有、一处没有', () => {
  const root = makeRepo({
    'a.js': 'const WIN_PAD = 200\n',
    'b.js': 'const OTHER = 1\n',
  })
  const r = runScript({ root, checks: [twoWay('窗口留白', 'const WIN_PAD', 'a.js', 'b.js')] })
  assert.equal(r.status, 1, '单侧读失败应退出非 0')
  assert.match(r.stderr, /读取失败/)
})

test('字符串 / 字面量三种 pick 都能跑通', () => {
  const root = makeRepo({
    'a.js': "const DEFAULT_SKIN = 'DSniang02'\n",
    'b.js': "const DEFAULT_SKIN = 'DSniang02'\n",
    // 字面量比对会压掉空白，故两边缩进不同也应判一致（键顺序必须相同，脚本不排序）
    'c.js': 'const PEAK_HOURS = { a: 1, b: 2 }\n',
    'd.js': 'const PEAK_HOURS = {a:1,b:2}\n',
  })
  const r = runScript({
    root,
    checks: [
      twoWay('默认形象', 'const DEFAULT_SKIN', 'a.js', 'b.js', 'string'),
      twoWay('峰谷表', 'const PEAK_HOURS =', 'c.js', 'd.js', 'literal'),
    ],
  })
  assert.equal(r.status, 0, `应通过：\n${r.stdout}${r.stderr}`)
})

test('真实仓库（不注入）跑一遍仍绿：内置 CHECKS 全一致', () => {
  const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' })
  assert.equal(r.status, 0, `真实仓库应通过：\n${r.stdout}${r.stderr}`)
  assert.match(r.stdout, /全部副本一致/)
})

// ── 安全不变量（uTools 审核 1.16.0 固化的三条构建期闸门）──
// 这类判定是「单文件里不许出现某种形态」，与「两处同值」无关，故用 pick:'raw' + 命名 compare。
// 每条都要**正反两向**：好样本必绿、坏样本必红 —— 只测绿等于没测（闸门空转也会绿）。
const invariant = (name, file) => ({
  name,
  compare: name,
  parts: [
    { file, pick: 'raw' },
    { file, pick: 'raw' },
  ],
})
const EXPORT_OK = `function exportAll(opts) {
  const o = opts || {}
  const outPath = ticket.consume('dsh-export', o.outPath)
  if (!outPath) return { ok: false }
  return { ok: true, exportPath: outPath }
}
`
const OPEN_DIR_OK = `  openDir(key) {
    const dirs = { skins: () => skins.dir() }
    const pick = dirs[String(key || '')]
    if (!pick) return { ok: false, path: '' }
    return shellOpen(pick(), String(key))
  },
  other() { return 1 },
`
const SECRET_OK = `function getSecrets() {
  return { hasPassword: !!s.password, passwordTail: tail(s.password) }
}
`

test('安全不变量：好样本必绿（三条）', () => {
  const root = makeRepo({
    'export.js': EXPORT_OK,
    'settings.js': OPEN_DIR_OK,
    'secret-view.js': SECRET_OK,
  })
  const r = runScript({
    root,
    checks: [
      invariant('dshExportNeedsTicket', 'export.js'),
      invariant('openDirTakesKeyOnly', 'settings.js'),
      invariant('secretViewNoPlain', 'secret-view.js'),
    ],
  })
  assert.equal(r.status, 0, `应通过：\n${r.stdout}${r.stderr}`)
})

test('安全不变量：导出落点改回裸路径必红（两条形态各测一次）', () => {
  const noConsume = EXPORT_OK.replace("ticket.consume('dsh-export', o.outPath)", 'o.outPath')
  const rawPath = EXPORT_OK.replace('const o = opts || {}', 'const o = opts || {}\n  const p = String(o.outPath)')
  for (const [label, src] of [['删掉 ticket.consume', noConsume], ['直接 String(o.outPath)', rawPath]]) {
    const root = makeRepo({ 'export.js': src })
    const r = runScript({ root, checks: [invariant('dshExportNeedsTicket', 'export.js')] })
    assert.equal(r.status, 1, `${label} 必须判红：\n${r.stdout}${r.stderr}`)
    assert.match(r.stderr, /不一致/)
  }
})

test('安全不变量：openDir 枚举表被拆掉 / 入参拼进路径必红', () => {
  const noDirs = OPEN_DIR_OK.replace('const dirs = { skins: () => skins.dir() }', 'const dirs2 = {}')
  const joinKey = OPEN_DIR_OK.replace(
    'const pick = dirs[String(key || \'\')]',
    'const p2 = path.resolve(key)',
  )
  for (const [label, src] of [['去掉 dirs 枚举表', noDirs], ['path.resolve(key)', joinKey]]) {
    const root = makeRepo({ 'settings.js': src })
    const r = runScript({ root, checks: [invariant('openDirTakesKeyOnly', 'settings.js')] })
    assert.equal(r.status, 1, `${label} 必须判红：\n${r.stdout}${r.stderr}`)
    assert.match(r.stderr, /不一致/)
  }
})

test('安全不变量：getSecrets 明文透传必红', () => {
  const leak = SECRET_OK.replace('hasPassword: !!s.password,', 'password: s.password,')
  const root = makeRepo({ 'secret-view.js': leak })
  const r = runScript({ root, checks: [invariant('secretViewNoPlain', 'secret-view.js')] })
  assert.equal(r.status, 1, `明文透传必须判红：\n${r.stdout}${r.stderr}`)
  assert.match(r.stderr, /明文透传/)
})

// ── 安全不变量 4：素材导入只认一次性票（审核点名原案，反而最该防回退）──
const MEDIA_OK = `function importFile(opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  const file = ticket.consume('media', o.ticket)
  if (!file) return { ok: false }
  return { ok: true, file }
}
function other() { return 1 }
`
const SKIN_OK = `function importSkinFromPath(tk, name, thumb) {
  const filePath = ticket.consume('skin', tk)
  if (!filePath) return { ok: false }
  return { ok: true }
}
function other() { return 1 }
`

test('安全不变量：素材导入好样本必绿（媒体 / 形象）', () => {
  const root = makeRepo({ 'media.js': MEDIA_OK, 'skins.js': SKIN_OK })
  const r = runScript({
    root,
    checks: [
      invariant('mediaImportNeedsTicket', 'media.js'),
      invariant('skinImportNeedsTicket', 'skins.js'),
    ],
  })
  assert.equal(r.status, 0, `应通过：\n${r.stdout}${r.stderr}`)
})

test('安全不变量：媒体导入改回直用 o.filePath 必红（两种形态）', () => {
  // 形态一：删掉 ticket.consume，直接拿 o.filePath
  const noConsume = MEDIA_OK.replace("ticket.consume('media', o.ticket)", 'String(o.filePath || \'\')')
  // 形态二：票还在，但旁边又冒出 `const f2 = o.filePath`
  const extraRaw = MEDIA_OK.replace('if (!file)', 'const f2 = o.filePath\n  if (!file)')
  for (const [label, src] of [['删掉 ticket.consume', noConsume], ['同时读 o.filePath', extraRaw]]) {
    const root = makeRepo({ 'media.js': src })
    const r = runScript({ root, checks: [invariant('mediaImportNeedsTicket', 'media.js')] })
    assert.equal(r.status, 1, `${label} 必须判红：\n${r.stdout}${r.stderr}`)
    assert.match(r.stderr, /不一致/)
  }
})

test('安全不变量：形象导入删掉 ticket.consume / 首参改回裸路径必红', () => {
  const noConsume = SKIN_OK.replace("ticket.consume('skin', tk)", 'tk')
  // 首参改成 filePath：等于又把裸路径当入口（票号语义被抹掉）
  const rawParam = SKIN_OK.replace('function importSkinFromPath(tk,', 'function importSkinFromPath(filePath,')
    .replace("const filePath = ticket.consume('skin', tk)", '')
  for (const [label, src] of [['删掉 ticket.consume', noConsume], ['首参改成 filePath', rawParam]]) {
    const root = makeRepo({ 'skins.js': src })
    const r = runScript({ root, checks: [invariant('skinImportNeedsTicket', 'skins.js')] })
    assert.equal(r.status, 1, `${label} 必须判红：\n${r.stdout}${r.stderr}`)
    assert.match(r.stderr, /不一致/)
  }
})

// ── 安全不变量 6/7：profile 路径与 registry fetch 的白名单收敛面 ──
// 这两条按文件清单读真实源码（不是读 part 传进来的 src），故好样本要把清单铺齐。
const PROFILE_GUARD_FILES = [
  'public/preload/lib/settings/dsh-patch.js',
  'public/preload/lib/dsh-backup.js',
  'public/preload/lib/dsh-dump.js',
  'public/preload/lib/diagnostics.js',
  'public/preload/lib/settings/market-compat.js',
  'public/preload/lib/settings/market-pnpm.js',
]
const REGISTRY_GUARD_FILES = [
  'public/preload/lib/dsh-host-compat.js',
  'public/preload/lib/dsh-market.js',
]
const PREFIX_GUARD_FILES = [
  'public/preload/lib/assets-packs.js',
  'public/preload/lib/skin-packs.js',
]
const IPC_GUARD_FILES = [
  'public/preload/lib/ipc.js',
]
function guardRepo(overrides = {}) {
  const files = {}
  for (const rel of PROFILE_GUARD_FILES) files[rel] = 'const pf = validProfile(profile)\n'
  for (const rel of REGISTRY_GUARD_FILES) files[rel] = 'const registry = safeWebUrl(o.registry)\n'
  for (const rel of PREFIX_GUARD_FILES) files[rel] = 'const p = safeWebUrl(prefix)\n'
  for (const rel of IPC_GUARD_FILES) files[rel] = 'const a = safeWebUrl(data && data.url)\nconst b = safeWebUrl(data && data.url)\n'
  return makeRepo(Object.assign(files, overrides))
}

test('安全不变量：profile / registry 白名单好样本必绿', () => {
  const root = guardRepo()
  const r = runScript({
    root,
    checks: [
      invariant('profilePathsUseWhitelist', PROFILE_GUARD_FILES[0]),
      invariant('registryFetchUsesWhitelist', REGISTRY_GUARD_FILES[0]),
    ],
  })
  assert.equal(r.status, 0, `应通过：\n${r.stdout}${r.stderr}`)
})

test('安全不变量：任一 profile 路径点或 registry fetch 点丢了白名单必红', () => {
  for (const rel of PROFILE_GUARD_FILES) {
    const root = guardRepo({ [rel]: 'const pf = String(profile || \'web\')\n' })
    const r = runScript({ root, checks: [invariant('profilePathsUseWhitelist', PROFILE_GUARD_FILES[0])] })
    assert.equal(r.status, 1, `${rel} 丢了 validProfile 必须判红`)
    assert.match(r.stderr, /validProfile 白名单/)
  }
  for (const rel of [...REGISTRY_GUARD_FILES, ...PREFIX_GUARD_FILES, ...IPC_GUARD_FILES]) {
    const bad = rel.endsWith('packs.js') ? 'const p = String(prefix || \'\')\n'
      : IPC_GUARD_FILES.includes(rel) ? 'const url = String(data && data.url || \'\').trim()\n'
        : 'const registry = String(o.registry || \'\')\n'
    const root = guardRepo({ [rel]: bad })
    const r = runScript({ root, checks: [invariant('registryFetchUsesWhitelist', REGISTRY_GUARD_FILES[0])] })
    assert.equal(r.status, 1, `${rel} 丢了 safeWebUrl 必须判红`)
    assert.match(r.stderr, /safeWebUrl 白名单/)
  }
})

test('安全不变量：IPC 两个外链入口只修一处也必须判红', () => {
  const oneFixed = 'const a = safeWebUrl(data && data.url)\nconst b = String(data && data.url || \'\').trim()\n'
  const root = guardRepo({ [IPC_GUARD_FILES[0]]: oneFixed })
  const r = runScript({ root, checks: [invariant('registryFetchUsesWhitelist', REGISTRY_GUARD_FILES[0])] })
  assert.equal(r.status, 1, '两处入口只白名单一次必须判红')
  assert.match(r.stderr, /当前 1 处/)
})

// ── 闸门自身「还挂着」的自检（securityGatesWired）──
// 上面 7 条只证明「判定函数有效」，证不了「它还挂在 CHECKS 里」：
// 有人把某条从数组里删掉 / 注释掉，构建照样绿，门禁静默少一道。
// 故三层兜底：真实仓库跑一遍必须全过 / 源码核对每条都单独挂着 / 真实文件被改坏必须判红。
test('安全不变量：7 条闸门在真实仓库上都真跑了一遍', () => {
  const r = spawnSync(process.execPath, [SCRIPT], { encoding: 'utf8' })
  assert.equal(r.status, 0, `真实仓库应通过：\n${r.stdout}${r.stderr}`)
  assert.match(r.stdout, /安全不变量：7 条闸门在真实仓库上全通过 一致/)
})

test('安全不变量：每条闸门都单独挂在 CHECKS 上（漏挂即红）', () => {
  const src = fs.readFileSync(SCRIPT, 'utf8')
  // 只看「真实构建用」的 CHECKS 分支：注入分支在上，取第一个 `\n  : [` 之后
  const realBranch = src.slice(src.indexOf('\n  : ['))
  const gateNames = realBranch.match(/name: '安全不变量：[^']+'/g) || []
  // 7 条单条闸门 + 1 条汇总自检
  assert.equal(gateNames.length, 8, `安全不变量条目数应为 8，实际：${gateNames.join(' / ')}`)
  for (const fn of ['dshExportNeedsTicket', 'openDirTakesKeyOnly', 'secretViewNoPlain', 'mediaImportNeedsTicket', 'skinImportNeedsTicket', 'profilePathsUseWhitelist', 'registryFetchUsesWhitelist']) {
    // 单条挂载形如 `compare: (src, file) => fn(src, file)`；汇总自检里是 `g.fn(...)`，不会误命中
    assert.match(realBranch, new RegExp(`compare: \\(src, file\\) => ${fn}\\(`), `${fn} 没有单独挂在 CHECKS 上`)
  }
  assert.match(realBranch, /compare: \(src, file\) => securityGatesWired\(/, '汇总自检 securityGatesWired 没挂在 CHECKS 上')
})

test('安全不变量：真实文件被改坏时，汇总自检必须判红', () => {
  // 汇总自检读的是相对路径，样本仓库必须带齐 7 条闸门涉及的真实文件；
  // 这里只坏 dsh-export.js（删掉 ticket.consume），验证「真读文件」而不是空转。
  const files = {}
  for (const rel of [
    'public/preload/lib/dsh-export.js', 'public/preload/lib/settings/open-dir.js', 'public/preload/lib/secret-view.js',
    'public/preload/lib/media.js', 'public/preload/lib/skins.js',
    ...PROFILE_GUARD_FILES, ...REGISTRY_GUARD_FILES, ...PREFIX_GUARD_FILES, ...IPC_GUARD_FILES,
  ]) files[rel] = fs.readFileSync(path.join(ROOT, rel), 'utf8')
  files['public/preload/lib/dsh-export.js'] = files['public/preload/lib/dsh-export.js']
    .replace("ticket.consume('dsh-export'", "String('dsh-export'")
  const root = makeRepo(files)
  const r = runScript({ root, checks: [invariant('securityGatesWired', 'public/preload/lib/settings/open-dir.js')] })
  assert.equal(r.status, 1, `真实文件被改坏必须判红：\n${r.stdout}${r.stderr}`)
  assert.match(r.stderr, /dsh-export：/)
})

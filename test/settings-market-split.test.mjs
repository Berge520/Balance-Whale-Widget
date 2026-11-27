/*
 * market-compat 拆分后的两片子模块冒烟测试（node --test）。
 *
 * 背景：market-compat.js 顶到 700 行体积棘轮上限后，把两片自包含实现原样搬到
 * settings/market-pnpm.js 与 settings/market-patch.js。纯搬移没有新逻辑，但「工厂接线」
 * 是新的：装配层仍按 28 个同名键取用，键少了 / 参数传错都会在运行期才炸。
 * 这里直接加载两个子模块，钉住：
 *   1. pnpm 包装的「成功不重试 / 只重试白名单 / root-add 才补 -w / store 语境能透传」；
 *   2. patch 清理的「只清真存在的 id / 写完回读 / 依赖键反查」。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadLib, utoolsStub, withStub } from './helpers/lib.mjs'

let tmpRoots = []
function mkTmp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-market-split-'))
  tmpRoots.push(dir)
  return dir
}
test.afterEach(() => {
  for (const dir of tmpRoots) { try { fs.rmSync(dir, { recursive: true, force: true }) } catch (_) {} }
  tmpRoots = []
})

// log.js 在模块加载时用 utools.getPath 算日志落点；把桩带进加载期，测试日志才不会写进真实 %TEMP%。
function loadPnpm(home) {
  const factory = withStub({ utools: utoolsStub({ userData: home }) }, () => loadLib('settings/market-pnpm'))
  return factory({ dshBackup: { dshHome: () => home } })
}
function loadPatch() {
  return loadLib('settings/market-patch')
}

// ── market-pnpm ──
test('market-pnpm：compatText 拼 reason + 建议，认不出返回空串', () => {
  const ops = loadPnpm(mkTmp())
  assert.equal(ops.compatText(null), '')
  assert.equal(ops.compatText({ code: null }), '')
  const text = ops.compatText({ code: 'x', reason: '原因', hint: '下一步' })
  assert.equal(text, '原因\n建议：下一步')
})

test('market-pnpm：成功时只跑一次、不重试', async () => {
  const home = mkTmp()
  const ops = loadPnpm(home)
  const calls = []
  const run = (extra) => { calls.push(extra); return Promise.resolve({ ok: true, code: 0 }) }
  const r = await ops.runPnpmWithCompat('web', run)
  assert.equal(r.retried, false)
  assert.equal(r.cls.code, null)
  assert.deepEqual(calls, [[]])
})

test('market-pnpm：网络抖动按白名单原样重试一次', async () => {
  const home = mkTmp()
  const ops = loadPnpm(home)
  const calls = []
  const run = (extra) => {
    calls.push(extra)
    return calls.length === 1
      ? Promise.resolve({ ok: false, code: 1, out: 'ECONNRESET' })
      : Promise.resolve({ ok: true, code: 0 })
  }
  const r = await withStub({ utools: utoolsStub({ userData: home }) }, () => ops.runPnpmWithCompat('web', run))
  assert.equal(r.retried, true)
  assert.deepEqual(calls, [[], []], '同 argv 重试，不额外加参数')
})

test('market-pnpm：root-add 仅在 workspace 存在时补 -w 重试', async () => {
  const withWs = mkTmp()
  fs.mkdirSync(path.join(withWs, 'profiles', 'web'), { recursive: true })
  fs.writeFileSync(path.join(withWs, 'profiles', 'web', 'pnpm-workspace.yaml'), 'packages: []\n')
  const ops = loadPnpm(withWs)
  const calls = []
  const run = (extra) => {
    calls.push(extra)
    return calls.length === 1
      ? Promise.resolve({ ok: false, code: 1, out: 'ERR_PNPM_ADDING_TO_ROOT' })
      : Promise.resolve({ ok: true, code: 0 })
  }
  const r = await withStub({ utools: utoolsStub({ userData: withWs }) }, () => ops.runPnpmWithCompat('web', run))
  assert.equal(r.retried, true)
  assert.deepEqual(calls, [[], ['-w']])

  // 没有 workspace 时补 -w 会撞 NOT_A_WORKSPACE：一次都不重试
  const noWs = mkTmp()
  const ops2 = loadPnpm(noWs)
  const calls2 = []
  const r2 = await withStub({ utools: utoolsStub({ userData: noWs }) }, () => ops2.runPnpmWithCompat('web', (extra) => {
    calls2.push(extra)
    return Promise.resolve({ ok: false, code: 1, out: 'ERR_PNPM_ADDING_TO_ROOT' })
  }))
  assert.equal(r2.retried, false)
  assert.deepEqual(calls2, [[]])
})

test('market-pnpm：unexpected-store 的 store 语境能透传到分类结果', async () => {
  const home = mkTmp()
  const profileDir = path.join(home, 'profiles', 'web')
  fs.mkdirSync(profileDir, { recursive: true })
  fs.writeFileSync(path.join(profileDir, 'pnpm-workspace.yaml'), "storeDir: 'C:\\store\\v3'\n")
  const ops = loadPnpm(home)
  const saved = process.env.PNPM_CONFIG_STORE_DIR
  process.env.PNPM_CONFIG_STORE_DIR = 'D:\\other\\v3'
  try {
    const out = [
      'ERR_PNPM_UNEXPECTED_STORE',
      'The store is currently linked from the store at "C:\\store\\v3"',
      'but pnpm wants to use the store at "D:\\other\\v3"',
    ].join('\n')
    const r = await ops.runPnpmWithCompat('web', () => Promise.resolve({ ok: false, code: 1, out: out }))
    assert.equal(r.cls.code, 'unexpected-store')
    assert.match(r.cls.hint, /PNPM_CONFIG_STORE_DIR/, '装配层注入的 store 语境必须真的用上')
    assert.equal(r.retried, false, 'store 对不上不自动重试')
  } finally {
    if (saved === undefined) delete process.env.PNPM_CONFIG_STORE_DIR
    else process.env.PNPM_CONFIG_STORE_DIR = saved
  }
})

// ── market-patch ──
function patchOps(over = {}) {
  const deps = {
    dsh: { installedDeps: () => ({}), validPkgName: (n) => n },
    dshMarket: { matchInstalledBySpec: () => false },
    dshPatchPath: () => '',
    parsePatch: () => ({ items: [] }),
    removePatchItem: () => ({ ok: true, changed: false }),
    ...over,
  }
  return loadPatch()(deps)
}

test('market-patch：shortName 优先整名，其次去 scope 的短名', () => {
  const ops = patchOps()
  assert.equal(ops.shortName('@scope/foo', { '@scope/foo': '1' }), '@scope/foo')
  assert.equal(ops.shortName('@scope/foo', { foo: '1' }), 'foo')
  assert.equal(ops.shortName('@scope/foo', {}), '@scope/foo')
})

test('market-patch：patchRowsOf 只收 patch 里真存在的 id（oid / 包名 / 短名）', () => {
  const home = mkTmp()
  const file = path.join(home, 'cordis.patch.yml')
  fs.writeFileSync(file, '- id: foo\n')
  const ops = patchOps({
    dsh: { installedDeps: () => ({ '@scope/foo': '1.0.0' }) },
    dshPatchPath: () => file,
    parsePatch: () => ({ items: [{ id: 'foo' }, { id: '@scope/foo' }, { id: 'other' }] }),
  })
  assert.deepEqual(ops.patchRowsOf('web', '@scope/foo', 'foo'), ['foo', '@scope/foo'])
  // patch 文件读不到：不猜、返回空
  const missing = patchOps({ dshPatchPath: () => path.join(home, 'nope.yml') })
  assert.deepEqual(missing.patchRowsOf('web', '@scope/foo', 'foo'), [])
})

test('market-patch：cleanupPatchRows 空清单直接成功；写入后回读校验通过才算成功', () => {
  const home = mkTmp()
  const file = path.join(home, 'cordis.patch.yml')
  fs.writeFileSync(file, '- id: foo\n')
  const ops = patchOps({
    dshPatchPath: () => file,
    parsePatch: (text) => ({ items: text.includes('foo') ? [{ id: 'foo' }] : [] }),
    removePatchItem: () => ({ ok: true, changed: true, removed: 1, text: '- id: bar\n' }),
  })
  assert.deepEqual(ops.cleanupPatchRows('web', []), { ok: true, removed: 0, ids: [] })
  const r = withStub({ utools: utoolsStub({ userData: home }) }, () => ops.cleanupPatchRows('web', ['foo']))
  assert.equal(r.ok, true)
  assert.equal(r.removed, 1)
  assert.equal(fs.readFileSync(file, 'utf8'), '- id: bar\n', '新内容必须真的落盘')
})

test('market-patch：realDepKey 按 spec 反查 profile 里的真实键名', () => {
  const ops = patchOps({
    dsh: {
      installedDeps: () => ({ 'dsh-usage': '1.0.0', other: '2.0.0' }),
      validPkgName: (n) => n,
    },
    dshMarket: { matchInstalledBySpec: (one, spec) => Object.keys(one)[0] === 'dsh-usage' && spec === 'dsh-usage@1' },
  })
  assert.equal(ops.realDepKey('web', 'dsh-usage@1'), 'dsh-usage')
  assert.equal(ops.realDepKey('web', 'nope@1'), '')
})

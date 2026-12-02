/*
 * 渲染层入参白名单回归（uTools 审核 1.16.0 路径穿越 / 2.2 请求任意 URL）。
 *
 * 背景：profile 既是路径片段又是 child_process argv，registry / customUrl 会进 fetch。
 * 白名单本身是纯函数，最容易在「补一个入口时漏掉另一个入口」里退化；这里把
 * 收敛点的行为钉死：非法 profile 一律不进路径，非法 registry 一律不发请求。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const util = require('../public/preload/lib/util.js')
const { safeWebUrl } = require('../public/preload/lib/market-link.js')
const dshMarket = require('../public/preload/lib/dsh-market.js')
const hostCompat = require('../public/preload/lib/dsh-host-compat.js')
const skinPacks = require('../public/preload/lib/skin-packs.js')
const assetsPacks = require('../public/preload/lib/assets-packs.js')

test('validProfile：合法 profile 原样返回，路径穿越 / 分隔符 / 空值一律拒绝', () => {
  for (const p of ['web', 'default-2', 'A.b_c', '  web  ']) {
    assert.ok(util.validProfile(p), `应放行 ${p}`)
  }
  assert.equal(util.validProfile('web'), 'web')
  assert.equal(util.validProfile('  web  '), 'web')
  for (const bad of ['../evil', 'a/b', 'a\\b', '@scope', '.', '..', '', '   ', null, undefined, {}, [], 'a b', 'a:b']) {
    assert.equal(util.validProfile(bad), '', `应拒绝 ${JSON.stringify(bad)}`)
  }
  // 数字按字符串归一后仍是合法 profile 名（与历史 dsh.js#PROFILE_RE 的 String() 口径一致）
  assert.equal(util.validProfile(123), '123')
})

test('safeWebUrl：只放行 http(s) 绝对 URL', () => {
  assert.equal(safeWebUrl('https://registry.npmmirror.com/npm/'), 'https://registry.npmmirror.com/npm/')
  assert.equal(safeWebUrl('http://127.0.0.1:4873'), 'http://127.0.0.1:4873/')
  for (const bad of ['file:///C:/Windows/System32/calc.exe', 'javascript:alert(1)', 'data:text/html,x', '//evil.com', '/relative', '']) {
    assert.equal(safeWebUrl(bad), '', `应拒绝 ${bad}`)
  }
})

test('buildSources：非法 customUrl 丢弃、非法 registry 回落内置镜像', () => {
  const sources = dshMarket.buildSources({
    customUrl: 'file:///C:/Windows/System32/calc.exe',
    registry: 'javascript:alert(1)',
    mirror: true,
  })
  assert.equal(sources.length, 1)
  assert.equal(sources[0].kind, 'mirror')
  assert.equal(sources[0].url, dshMarket.MIRROR_REGISTRY)
})

test('registryLatest：页面传非法 registry 时不请求它，回落内置镜像', async () => {
  dshMarket.clearCache()
  const calls = []
  const pkg = 'security-guard-bad-registry-' + Date.now()
  const r = await dshMarket.registryLatest([{ pkg, key: 'k' }], {
    registry: 'file:///C:/Windows/System32/calc.exe',
    fetchImpl: async (url) => {
      calls.push(String(url))
      return { ok: true, json: async () => ({ version: '1.0.0' }) }
    },
  })
  assert.equal(calls.length, 1)
  assert.ok(calls[0].startsWith('https://'), '实际请求必须是内置 https 镜像：' + calls[0])
  assert.ok(!calls[0].startsWith('file:'), 'file: 绝不能进 fetch')
  assert.equal(r.results.k.version, '1.0.0')
})

test('下载源前缀：非法 prefix 整条丢弃，合法 http(s) 前缀排最前', () => {
  const bad = 'file:///C:/Windows/System32/'
  const skinChain = skinPacks._sourceChain(bad)
  assert.ok(!skinChain.some((u) => String(u).startsWith('file:')), 'file: 前缀不能进候选链')
  const origin = assetsPacks._fileUrl('sounds', 'demo', 'mp3')
  const assetChain = assetsPacks._sourceChain(bad, origin)
  assert.ok(!assetChain.some((u) => String(u).startsWith('file:')), 'file: 前缀不能进候选链')
  const good = assetsPacks._sourceChain('https://proxy.example/', origin)
  assert.ok(good[0].startsWith('https://proxy.example/'), '合法前缀仍应排最前')
})

test('dshHostCompat.lookup：非法 registry 一项请求都不发', async () => {
  hostCompat.clearCache()
  let calls = 0
  const pkg = 'security-guard-host-' + Date.now()
  const r = await hostCompat.lookup([pkg], {
    registry: 'file:///C:/Windows/System32/calc.exe',
    fetchImpl: async () => { calls++; throw new Error('不该被调用') },
  })
  assert.equal(calls, 0)
  assert.equal(r.facts[pkg], hostCompat.UNAVAILABLE)
})

/*
 * scripts/sync-version.mjs 的自检（node --test，零依赖）。
 *
 * 版本号真源在 package.json，但传播有四处：package-lock.json 的顶层与 packages.""、
 * plugin.json、constants.js。历史坑是锁文件两处靠手工同步，发版时 package.json 已到
 * 1.18.0、锁文件还停在 1.17.3，而 prebuild 没有任何闸门看得见。这里用临时目录
 * 逐处钉死「干净不改 / 漂移全改 / 结构缺字段报错」，并要求当前仓库四处一致。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { syncVersion } from '../scripts/sync-version.mjs'

const repoRoot = fileURLToPath(new URL('../', import.meta.url))

function quiet(fn) {
  const log = console.log
  console.log = () => {}
  try {
    return fn()
  } finally {
    console.log = log
  }
}

function fixture(t, opts = {}) {
  const {
    version = '1.0.0', lockTop = '1.0.0', lockPkg = '1.0.0',
    plugin = '1.0.0', constant = '1.0.0', eol = '\n',
  } = opts
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-version-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  const write = (rel, obj) => {
    const abs = path.join(root, rel)
    fs.mkdirSync(path.dirname(abs), { recursive: true })
    fs.writeFileSync(abs, JSON.stringify(obj, null, 2).split('\n').join(eol) + eol)
  }
  write('package.json', opts.noVersion ? { name: 'fixture' } : { name: 'fixture', version })
  write('package-lock.json', opts.noPackages
    ? { name: 'fixture', version: lockTop, lockfileVersion: 3 }
    : { name: 'fixture', version: lockTop, lockfileVersion: 3, packages: { '': { version: lockPkg } } })
  write('public/plugin.json', { version: plugin, features: [] })
  fs.mkdirSync(path.join(root, 'public', 'preload', 'lib'), { recursive: true })
  fs.writeFileSync(
    path.join(root, 'public', 'preload', 'lib', 'constants.js'),
    `${opts.noConstant ? 'const OTHER = 1' : `const PLUGIN_VERSION = '${constant}'`}\nmodule.exports = {}\n`,
  )
  return root
}

const lockOf = (root) => JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'))
const pluginOf = (root) => JSON.parse(fs.readFileSync(path.join(root, 'public', 'plugin.json'), 'utf8'))
const constantOf = (root) =>
  fs.readFileSync(path.join(root, 'public', 'preload', 'lib', 'constants.js'), 'utf8')
    .match(/const PLUGIN_VERSION = '([^']*)'/)?.[1]

test('四处同版本时不写任何文件', (t) => {
  const root = fixture(t, { version: '2.3.4', lockTop: '2.3.4', lockPkg: '2.3.4', plugin: '2.3.4', constant: '2.3.4' })
  const before = ['package-lock.json', 'public/plugin.json', 'public/preload/lib/constants.js']
    .map((rel) => fs.readFileSync(path.join(root, rel), 'utf8'))
  const result = quiet(() => syncVersion({ root }))
  assert.equal(result.version, '2.3.4')
  assert.deepEqual(result.changed, [])
  const after = ['package-lock.json', 'public/plugin.json', 'public/preload/lib/constants.js']
    .map((rel) => fs.readFileSync(path.join(root, rel), 'utf8'))
  assert.deepEqual(after, before)
})

test('四处全漂移时一次同步到 package.json 的版本', (t) => {
  const root = fixture(t, { version: '3.0.0' })
  const result = quiet(() => syncVersion({ root }))
  assert.deepEqual(result.changed, ['package-lock.json', 'public/plugin.json', 'public/preload/lib/constants.js'])
  assert.equal(lockOf(root).version, '3.0.0')
  assert.equal(lockOf(root).packages[''].version, '3.0.0')
  assert.equal(pluginOf(root).version, '3.0.0')
  assert.equal(constantOf(root), '3.0.0')
})

test('锁文件只漂一处时两处一起修（packages."" 不能漏）', (t) => {
  const root = fixture(t, {
    version: '4.1.0', lockTop: '4.1.0', lockPkg: '0.9.0', plugin: '4.1.0', constant: '4.1.0',
  })
  const result = quiet(() => syncVersion({ root }))
  assert.deepEqual(result.changed, ['package-lock.json'])
  assert.equal(lockOf(root).version, '4.1.0')
  assert.equal(lockOf(root).packages[''].version, '4.1.0')
})

test('CRLF 文件同步后仍是 CRLF，不制造整文件 diff', (t) => {
  const root = fixture(t, { version: '5.0.0', eol: '\r\n' })
  quiet(() => syncVersion({ root }))
  for (const rel of ['package-lock.json', 'public/plugin.json']) {
    const raw = fs.readFileSync(path.join(root, rel), 'utf8')
    assert.ok(raw.includes('\r\n'), `${rel} 丢了 CRLF`)
    assert.ok(!raw.replace(/\r\n/g, '').includes('\n'), `${rel} 出现了混合换行`)
  }
})

test('package.json 缺 version 直接报错', (t) => {
  const root = fixture(t, { noVersion: true })
  assert.throws(() => quiet(() => syncVersion({ root })), /package.json 缺少 version/)
})

test('锁文件缺 packages."" 直接报错，不静默跳过', (t) => {
  const root = fixture(t, { noPackages: true, version: '2.0.0' })
  assert.throws(() => quiet(() => syncVersion({ root })), /缺少 packages\."" 节点/)
})

test('constants.js 缺 PLUGIN_VERSION 声明直接报错', (t) => {
  const root = fixture(t, { noConstant: true, version: '2.0.0' })
  assert.throws(() => quiet(() => syncVersion({ root })), /未找到 PLUGIN_VERSION/)
})

test('当前仓库四处版本一致', () => {
  const version = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf8')).version
  assert.equal(lockOf(repoRoot).version, version)
  assert.equal(lockOf(repoRoot).packages[''].version, version)
  assert.equal(pluginOf(repoRoot).version, version)
  assert.equal(constantOf(repoRoot), version)
  assert.match(version, /^\d+\.\d+\.\d+$/)
})

/*
 * 统一取模块 helper 的回归测试（node --test）。
 *
 * helper 本身出错不会报错、只会让下游测试拿着错的模块或「以为有桩其实没有」，
 * 所以这里钉住的是**语义**，不只是路径：
 *   1) 路径解析与写法无关（'util' / 'util.js' / './util.js' 等价，与测试文件所在层级无关）
 *   2) lib 全是**调用期**读 utools —— 桩必须配 withStub 才能在调用时被看见
 *   3) loadLib 默认加载完就摘桩（只覆盖模块体读全局的那一类），不污染下一个测试
 *   4) 空名字直接报错，不静默返回 undefined
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadLib, loadModule, libPath, utoolsStub, withStub } from './helpers/lib.mjs'

test('loadLib / libPath：三种写法解析到同一个文件', () => {
  const a = libPath('util')
  assert.equal(libPath('util.js'), a)
  assert.equal(libPath('./util.js'), a)
  assert.ok(fs.existsSync(a), '解析出的路径必须真实存在')
})

test('libPath：路径与测试文件所在层级无关（从 helpers/ 里调也指向项目根）', () => {
  assert.ok(libPath('util').endsWith(path.join('public', 'preload', 'lib', 'util.js')))
})

test('withStub：桩在调用期可见（data-dir 落到桩给的 userData）', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-helper-'))
  try {
    const { baseDir, dataDir } = loadLib('data-dir')
    // baseDir 是**调用期**读 utools.getPath('userData')，所以必须把调用也放进作用域
    assert.equal(withStub({ utools: utoolsStub({ userData: dir }) }, baseDir), dir)
    assert.equal(withStub({ utools: utoolsStub({ userData: dir }) }, () => dataDir('cache')), path.join(dir, 'cache'))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('withStub：结束后还原（原有全局有值时还原，没有时删掉）', () => {
  globalThis.__whaleKeep = 'origin'
  withStub({ __whaleKeep: 'stub', __whaleTemp: 1 }, () => {
    assert.equal(globalThis.__whaleKeep, 'stub')
    assert.equal(globalThis.__whaleTemp, 1)
  })
  assert.equal(globalThis.__whaleKeep, 'origin')
  assert.equal('__whaleTemp' in globalThis, false)
  delete globalThis.__whaleKeep
})

test('withStub：fn 抛错时也还原', () => {
  assert.throws(() => withStub({ __whaleThrow: 1 }, () => { throw new Error('boom') }), /boom/)
  assert.equal('__whaleThrow' in globalThis, false)
})

test('loadLib：默认加载完就摘桩（不把桩留给下一个测试）', () => {
  const mod = loadLib('util', { stub: { __whaleHelperProbe: { hit: 1 } } })
  assert.equal(typeof mod.num, 'function', 'util.num 应可直接用')
  assert.equal('__whaleHelperProbe' in globalThis, false, '默认必须还原')
})

test('loadModule：restore:false 时桩留到 cleanup，之后自行还原', () => {
  const { mod, cleanup } = loadModule('util', {
    stub: { __whaleHelperKeep: { hit: 2 } },
    restore: false,
  })
  try {
    assert.equal(typeof mod.num, 'function')
    assert.deepEqual(globalThis.__whaleHelperKeep, { hit: 2 }, '清理前桩必须还在')
  } finally {
    cleanup()
  }
  assert.equal('__whaleHelperKeep' in globalThis, false)
})

test('loadModule：无桩时 cleanup 是空操作，可无脑调用', () => {
  const { mod, cleanup } = loadModule('util')
  assert.equal(typeof mod.num, 'function')
  cleanup()
})

test('loadLib / libPath：空模块名直接报错，不静默返回 undefined', () => {
  assert.throws(() => loadLib(''), /不能为空/)
  assert.throws(() => loadLib('./'), /不能为空/)
  assert.throws(() => libPath(''), /不能为空/)
})

test('utoolsStub：默认是安全空实现，存储写入不报错也不落盘', () => {
  const stub = utoolsStub()
  assert.equal(stub.getPath('userData'), '')
  assert.equal(stub.getPath('temp'), '', '非 userData 键一律空串，调用方应自行走兜底')
  assert.equal(stub.dbStorage.getItem('k'), null)
  assert.equal(stub.dbStorage.setItem('k', 1), true)
  assert.equal(stub.dbCryptoStorage.getItem('k'), null)
  assert.equal(stub.isDev(), false)
})

test('utoolsStub：可覆盖字段（如精确控制 getPath）', () => {
  const stub = utoolsStub({ getPath: (k) => '/x/' + k, isDev: () => true })
  assert.equal(stub.getPath('temp'), '/x/temp')
  assert.equal(stub.isDev(), true)
})

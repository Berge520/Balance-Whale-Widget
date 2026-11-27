/*
 * pnpm-store.js 的回归测试（node --test，零依赖、零 utools 桩）。
 *
 * 这个模块只做一件事：把「pnpm 的 store 到底由哪一层决定」所需的事实读出来
 * （profile 的 pnpm-workspace.yaml 写法、环境变量、node_modules/.modules.yaml 记录），
 * 交给 pnpm-compat 生成建议。事实读错，建议就会指向一个改了也没用的地方 ——
 * 上游 #244 / #715 的真实体验就是「照着提示改完，下一次报同样的错」。
 *
 * ⚠️ 本文件**不挂 utools 桩**：pnpm-store 只 require Node 内置 + util.readText。
 *    若哪天它引了 log / utools / constants，这里会在 require 阶段就崩。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadLib } from './helpers/lib.mjs'

const store = loadLib('pnpm-store')

let tmpRoot = ''
function mkTmp() {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-pnpm-store-'))
  return tmpRoot
}
test.afterEach(() => {
  if (tmpRoot) { try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch (_) {} tmpRoot = '' }
})

// ── readStorePin：驼峰 / kebab / 没有 ──
test('readStorePin：驼峰 storeDir 视为生效，kebab store-dir 标记为不生效', () => {
  assert.deepEqual(store.readStorePin("storeDir: 'C:\\pnpm\\store\\v3'\n"), {
    path: 'C:\\pnpm\\store\\v3', honoured: true,
  })
  // pnpm 11 只认驼峰；kebab 只在 stderr 留一行 WARN 就当没写
  assert.deepEqual(store.readStorePin("store-dir: 'D:\\store\\v10'\n"), {
    path: 'D:\\store\\v10', honoured: false,
  })
  assert.equal(store.readStorePin(''), null)
  assert.equal(store.readStorePin(null), null)
  assert.equal(store.readStorePin('packages:\n  - plugins/*\n'), null)
})

test('readStorePin：无引号与行尾空白都能读，只取顶层那一行', () => {
  assert.deepEqual(store.readStorePin('storeDir: C:/pnpm/store/v3   \n'), {
    path: 'C:/pnpm/store/v3', honoured: true,
  })
  // 缩进行不是顶层键：不能被当成 store 配置
  assert.equal(store.readStorePin('  storeDir: C:/nested\n'), null)
})

// ── storeFromEnvironment：只认 PNPM_CONFIG_STORE_DIR ──
test('storeFromEnvironment：大小写不敏感地认 pnpm_config_store_dir', () => {
  assert.deepEqual(store.storeFromEnvironment({ PNPM_CONFIG_STORE_DIR: 'D:\\store' }), {
    name: 'PNPM_CONFIG_STORE_DIR', value: 'D:\\store',
  })
  assert.deepEqual(store.storeFromEnvironment({ pnpm_config_store_dir: 'D:\\store' }), {
    name: 'pnpm_config_store_dir', value: 'D:\\store',
  })
  assert.equal(store.storeFromEnvironment({}), null)
  // npm_config_store_dir 实测不生效：认它会把用户指去一个改了也没用的变量
  assert.equal(store.storeFromEnvironment({ npm_config_store_dir: 'D:\\store' }), null)
})

// ── recordedStore：node_modules/.modules.yaml 里记录的 store ──
test('recordedStore：从 .modules.yaml 取 storeDir；文件缺失 / 无该键返回空串', () => {
  const root = mkTmp()
  const modules = path.join(root, 'node_modules')
  fs.mkdirSync(modules, { recursive: true })
  fs.writeFileSync(path.join(modules, '.modules.yaml'), 'hoistPattern:\n  - "*"\nstoreDir: C:\\pnpm\\store\\v3\n')
  assert.equal(store.recordedStore(root), 'C:\\pnpm\\store\\v3')
  assert.equal(store.recordedStore(path.join(root, 'nope')), '')
  assert.equal(store.recordedStore(''), '')
})

// ── contextOf：一次读齐 ──
test('contextOf：pin / env / linked 一起返回；profile 目录为空返回 null', () => {
  const root = mkTmp()
  fs.writeFileSync(path.join(root, 'pnpm-workspace.yaml'), "storeDir: 'C:\\pnpm\\store\\v3'\n")
  const modules = path.join(root, 'node_modules')
  fs.mkdirSync(modules, { recursive: true })
  fs.writeFileSync(path.join(modules, '.modules.yaml'), 'storeDir: C:\\pnpm\\store\\v3\n')

  const saved = process.env.PNPM_CONFIG_STORE_DIR
  process.env.PNPM_CONFIG_STORE_DIR = 'D:\\other-store'
  try {
    const ctx = store.contextOf(root)
    assert.deepEqual(ctx.pin, { path: 'C:\\pnpm\\store\\v3', honoured: true })
    assert.deepEqual(ctx.env, { name: 'PNPM_CONFIG_STORE_DIR', value: 'D:\\other-store' })
    assert.equal(ctx.linked, 'C:\\pnpm\\store\\v3')
  } finally {
    if (saved === undefined) delete process.env.PNPM_CONFIG_STORE_DIR
    else process.env.PNPM_CONFIG_STORE_DIR = saved
  }
  assert.equal(store.contextOf(''), null)
})

test('contextOf：只有 .yml 的 profile 也能读到 pin', () => {
  const root = mkTmp()
  fs.writeFileSync(path.join(root, 'pnpm-workspace.yml'), "store-dir: 'E:\\store'\n")
  const ctx = store.contextOf(root)
  assert.deepEqual(ctx.pin, { path: 'E:\\store', honoured: false })
  assert.equal(ctx.linked, '')
})

/*
 * 统一从 public/preload/lib 取模块（node --test 专用）。
 *
 * ⚠️ 只给**新增**测试用；存量测试按改动顺路迁，不做一次性全量改写
 *   （docs/spec/13-evolution.md §13.6）。理由：87 个存量测试的桩形态并不统一
 *   （require 前挂 globalThis.utools / 纯静态读源码 / 临时目录），
 *   一次性重写等于把语义改写冒充成机械替换。
 *
 * 为什么需要这个文件：lib 是 CommonJS，而测试是 ESM（package.json `type` 为 module），
 * 每个测试都得自己写一遍 `createRequire` + 路径拼接；87 个测试各写一遍的结果是
 * 「拆一个 lib 文件要改一百余处测试」。这里把路径解析收一处。
 *
 * 关于桩的时点（已逐文件核实，勿想当然）：lib 里**没有**模块在求值期读 utools ——
 *   store / data-dir / disk-cache / notify / skins / sounds 等全部是**函数体内**才
 *   `utools.xxx()`。这决定了两件事：
 *     · 桩必须在 withStub 的回调里**连同调用一起**执行，否则模块一被调用就读不到桩，
 *       会静默走兜底分支（实测 data-dir 直接落到系统临时目录，且测试不会报错）；
 *     · loadLib 的 `stub` 选项只覆盖「模块体里读全局」这一种将来可能出现的情形，
 *       调用期一律以 withStub 为准。
 *
 * 模块缓存：同一路径只会被 require 一次。需要「干净重来」的模块请自己提供 reset()
 *   （如 path-ticket.js），本模块**不做**热重载 —— 清缓存会让别的模块持有的旧引用
 *   与新实例并存，比不重载更危险。
 *
 * 典型用法：
 *   import { loadLib, utoolsStub, withStub } from './helpers/lib.mjs'
 *   const { baseDir } = loadLib('data-dir')
 *   const dir = withStub({ utools: utoolsStub({ userData: tmp }) }, baseDir)
 */
import { createRequire } from 'node:module'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const require = createRequire(import.meta.url)

// ⚠️ 必须是**绝对路径**：createRequire 解析相对 id 时以本文件所在目录为基准
// （test/helpers/），写 'public/preload/lib/x.js' 会变成 test/helpers/public/... 直接找不到。
// 这里从本文件位置反推项目根（test/helpers → test → 根），与测试文件放哪一层无关。
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const LIB_DIR = path.join(ROOT, 'public', 'preload', 'lib')

// 名字 → 绝对路径。只做「补 .js」与「去掉前导 ./」两件事，其余原样交给 require.resolve
function libFile(name) {
  const rel = String(name || '').replace(/^\.?[\\/]+/, '')
  if (!rel) throw new Error('lib 模块名不能为空')
  return path.join(LIB_DIR, rel.endsWith('.js') ? rel : rel + '.js')
}

/**
 * 挂桩执行 fn，结束后把被替换的全局原样还原。返回 fn 的返回值。
 *
 * 为什么要有它：lib **全是调用期读 utools**（已核实，见文件头），所以桩不能「加载完就摘」——
 *   摘了之后 loadLib 返回的模块一被调用就看不到桩，会静默走兜底分支（实测 data-dir 直接落到
 *   系统临时目录，测试还「通过」了一半）。把桩的作用域显式框在回调里，调用期才拿得到。
 *
 * @template T
 * @param {object} stub 键即全局名（通常只有 utools）
 * @param {() => T} fn 在这个作用域内完成加载与调用
 * @returns {T}
 */
export function withStub(stub, fn) {
  const saved = applyStub(stub)
  try {
    return fn()
  } finally {
    restoreStub(saved)
  }
}

/**
 * 取一个 lib 模块。
 *
 * @param {string} name 文件名，可带 .js（'store' 与 'store.js' 等价）；也允许子目录（'settings/todo'）
 * @param {object} [opts]
 * @param {object} [opts.stub] 挂到 globalThis 上的桩，键即全局名（通常只有 utools）
 * @param {boolean} [opts.restore] 默认 true：**加载完就把桩摘掉**。因为 lib 全是调用期读全局，
 *   这时桩只对「模块体里读全局」生效，**调用阶段看不见** —— 要真正用上桩请配 `withStub`，
 *   或传 `restore:false`（返还在 `cleanup` 里，自己负责还原）
 * @returns {{ mod: any, cleanup: () => void }} 说明见上
 */
export function loadModule(name, opts = {}) {
  const { stub, restore = true } = opts
  const id = libFile(name)
  // 无桩就直接加载，不给调用方添 cleanup 负担
  if (!stub) return { mod: require(id), cleanup: () => {} }
  const saved = applyStub(stub)
  const mod = require(id)
  const cleanup = () => restoreStub(saved)
  if (restore) cleanup()
  return { mod, cleanup }
}

// applyStub / restoreStub 抽出来给 loadModule 与 withStub 共用，保证「还原」只有一份实现
function applyStub(stub) {
  const entries = Object.entries(stub || {})
  const saved = entries.map(([key]) => [key, key in globalThis ? globalThis[key] : undefined, key in globalThis])
  for (const [key, value] of entries) globalThis[key] = value
  return saved
}

function restoreStub(saved) {
  for (const [key, prev, had] of saved) {
    if (had) globalThis[key] = prev
    else delete globalThis[key]
  }
}

/**
 * 取一个 lib 模块（最常用写法）。等价于 `loadModule(name, { restore: true }).mod`。
 *
 * ⚠️ 传了 stub 也**看不到**调用期的桩 —— lib 全是调用期读 utools。需要桩生效请用 withStub。
 *
 * @param {string} name 同 loadModule
 * @param {object} [opts] 同 loadModule
 * @returns {any} 模块导出
 */
export function loadLib(name, opts = {}) {
  return loadModule(name, opts).mod
}

/**
 * 取 lib 模块路径（不加载）。给需要「读源码文本做静态断言」的测试用 ——
 * 那类测试（如 boot-intro）不执行模块，只断言源码里有某个字符串。
 *
 * @param {string} name 同 loadLib
 * @returns {string} 可直接喂给 fs.readFileSync 的绝对路径
 */
export function libPath(name) {
  return require.resolve(libFile(name))
}

/**
 * 造一个最小 utools 桩：只带常见只读路径，按需覆盖。
 *
 * 高频用法是「让 data-dir 落到临时目录」，故把 userData 指到 dir；
 * 其余方法给安全默认值（返回空串 / 空对象），避免 lib 里 `utools.xxx()` 直接抛 TypeError。
 *
 * ⚠️ 存储类默认值是**只读空实现**（getItem 恒 null、setItem 恒 true）：
 *    需要断言读写的测试请显式传入自己的内存实现，避免默认桩悄悄吞掉写入。
 * ⚠️ getPath 对非 userData 的键返回空串，**不代表**「这台机器没有临时目录」——
 *    data-dir 的兜底链会因此继续往下走，需要精确控制落点时自己传全部键。
 *
 * @param {object} [over] 覆盖或追加字段
 * @param {string} [over.userData] userData 目录（默认空串）
 * @returns {object} 可直接作为 loadLib 的 stub.utools
 */
export function utoolsStub(over = {}) {
  const { userData, ...rest } = over
  const base = {
    getPath: (k) => (k === 'userData' ? (userData || '') : ''),
    isDev: () => false,
    dbStorage: { getItem: () => null, setItem: () => true, removeItem: () => true },
    dbCryptoStorage: { getItem: () => null, setItem: () => true, removeItem: () => true },
  }
  return { ...base, ...rest }
}

/**
 * 造一个「日志与用户数据落在独占临时目录」的 utools 桩 + 目录清理器。
 *
 * 为什么要有它（2026-11-29 修日志污染）：大量测试手写 `getPath: () => os.tmpdir()`，
 * log.js 在**模块加载时**就取 getPath('temp') 当日志落盘位，直接把测试日志写进
 * 用户真实的 %TEMP%\whale-debug.log（实测 56 个测试文件共 8 千多行、把真实现场
 * 挤进轮转 .1）。日志是用户取证材料（log.js 头注释），测试不得污染它。
 *
 * 本桩让每个测试文件独占一个 mkdtemp 临时目录，getPath 对**所有键**都返回它
 * （旧写法 `() => os.tmpdir()` 对所有键返回同一个真实目录，这里只是把目录换成
 * 独占的，语义不变）；进程结束后由 node:test 的 after 钩子清理。用法：
 *
 *   import { utoolsTempStub } from './helpers/lib.mjs'
 *   const { stub, cleanup } = utoolsTempStub()
 *   globalThis.utools = {
 *     ...stub,
 *     dbStorage: { ... },            // 按需覆盖
 *   }
 *   after(() => cleanup())
 *
 * @param {object} [over] 覆盖或追加字段（同 utoolsStub；getPath 已固定指向独占目录）
 * @returns {{ stub: object, cleanup: () => void }}
 */
export function utoolsTempStub(over = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-utools-'))
  const { userData, ...rest } = over || {}
  const stub = {
    getPath: () => dir,
    isDev: () => false,
    dbStorage: { getItem: () => null, setItem: () => true, removeItem: () => true },
    dbCryptoStorage: { getItem: () => null, setItem: () => true, removeItem: () => true },
    ...rest,
  }
  if (userData) stub.getPath = (k) => (k === 'userData' ? userData : dir)
  const cleanup = () => {
    try { fs.rmSync(dir, { recursive: true, force: true }) } catch { /* 目录已不存在 */ }
  }
  return { stub, cleanup }
}

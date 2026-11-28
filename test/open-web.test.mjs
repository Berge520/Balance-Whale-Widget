/*
 * open-web.js（内置浏览器打开通用网址）：node --test
 *
 * 为什么单测：它是挂件菜单「对话页」打开的宿主侧执行者 —— 内置浏览器（ubrowser）
 * 不可用 / 启动失败 / 加载失败时都要回落系统浏览器；回落漏了，用户点了「对话页」
 * 会没有任何反应。三种结局 + 两种「不算失败」的边界都要钉：
 *   · ubrowser 缺失 / goto 同步抛 → 立即回落 shellOpenExternal
 *   · goto().run() 返回非 Promise（老版本）→ 按「已发起」算，不回落（免得开两遍）
 *   · goto().run() 的 Promise reject：用户自己先关窗（release() 为真）→ 不回落；
 *     真失败 → 回落 shellOpenExternal
 *
 * ⚠️ 为什么不用 withStub：它是同步实现（try { return fn() } finally { restore }），
 *   async 回调里桩在 Promise 结算前就被还原，测的是假路径（首版测试正是这样：
 *   「用户关窗」用例假通过 —— 桩还原后 ubrowser 不存在走了回落分支，计数版本没被调）。
 *   异步用例照 dsh-web-alive.test.mjs 的手动挂桩写法：每个测试自持桩、try/finally 恢复。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import { loadLib } from './helpers/lib.mjs'

// ── 最小 utools 桩：只让 log.js 能定位日志目录 ──
const baseStub = {
  getPath: () => os.tmpdir(),
  dbStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
}
globalThis.utools = baseStub

const { openUrlInBuiltin } = loadLib('open-web')

function makeStub(over = {}) {
  let shellCalls = 0
  const urls = []
  const st = {
    ...baseStub,
    shellOpenExternal: (u) => { shellCalls++; urls.push(u); return true },
    ...over,
  }
  return {
    stub: st,
    shellCalls: () => shellCalls,
    shellUrls: () => urls,
  }
}

// 手动挂桩 + 恢复。所有用例（含同步的）都必须走 here —— openUrlInBuiltin 内部读的是
// globalThis.utools，不挂桩就落到模块加载时的 baseStub（没有 shellOpenExternal），
// 首版的三个同步用例正是这样「造了 stub 没挂上」而误报失败的。
async function withUtools(stub, fn) {
  const prev = globalThis.utools
  globalThis.utools = stub
  try {
    return await fn()
  } finally {
    globalThis.utools = prev
  }
}

test('ubrowser 不存在 → 立即回落系统浏览器', () => {
  const { stub, shellCalls, shellUrls } = makeStub() // 无 ubrowser
  const url = 'https://chat.deepseek.com/'
  withUtools(stub, () => {
    assert.equal(openUrlInBuiltin(url), true, '回落成功也算「已发起」')
    assert.equal(shellCalls(), 1)
    assert.deepEqual(shellUrls(), [url])
  })
})

test('ubrowser.goto 同步抛 → 回落系统浏览器', () => {
  const { stub, shellCalls } = makeStub({ ubrowser: { goto: () => { throw new Error('boom') } } })
  withUtools(stub, () => {
    assert.equal(openUrlInBuiltin('https://chat.deepseek.com/'), true)
    assert.equal(shellCalls(), 1)
  })
})

test('goto().run() 返回非 Promise（老版本）→ 按已发起算，不回落', () => {
  const { stub, shellCalls } = makeStub({ ubrowser: { goto: () => ({ run: () => undefined }) } })
  withUtools(stub, () => {
    assert.equal(openUrlInBuiltin('https://chat.deepseek.com/'), true)
    assert.equal(shellCalls(), 0, '老版本无回执，不重复开第二遍')
  })
})

test('run() reject 且用户已关窗（release 为真）→ 不回落', async () => {
  const { stub, shellCalls } = makeStub({
    ubrowser: {
      goto: () => ({ run: () => Promise.reject(new Error('window closed')) }),
      release: () => true,
    },
  })
  await withUtools(stub, async () => {
    assert.equal(openUrlInBuiltin('https://chat.deepseek.com/'), true)
    await new Promise((r) => setTimeout(r, 20)) // run() 的 reject 走 then，异步
    assert.equal(shellCalls(), 0, '用户自己关的窗不该再弹一次系统浏览器')
  })
})

test('run() reject 且非用户关窗 → 回落系统浏览器', async () => {
  const { stub, shellCalls, shellUrls } = makeStub({
    ubrowser: {
      goto: () => ({ run: () => Promise.reject(new Error('load failed')) }),
      release: () => false,
    },
  })
  await withUtools(stub, async () => {
    assert.equal(openUrlInBuiltin('https://chat.deepseek.com/'), true)
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(shellCalls(), 1)
    assert.deepEqual(shellUrls(), ['https://chat.deepseek.com/'])
  })
})

test('run() resolve → 只内置浏览器，不回落', async () => {
  const { stub, shellCalls } = makeStub({ ubrowser: { goto: () => ({ run: () => Promise.resolve() }) } })
  await withUtools(stub, async () => {
    assert.equal(openUrlInBuiltin('https://chat.deepseek.com/'), true)
    await new Promise((r) => setTimeout(r, 20))
    assert.equal(shellCalls(), 0)
  })
})
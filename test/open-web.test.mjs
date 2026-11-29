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
 * 另一半是「越点越多」的回归线（用户报的原始问题）：同站点已开的窗口要复用，
 * 加载期间连点要吞掉，别一个窗口接一个窗口地开。
 *
 * ⚠️ 每个用例用**各自独立的 origin**：模块里有一道按 origin 记的「建窗进行中」短锁，
 *   同 origin 的用例会互相污染（老版本无回执那条锁留 3s，后面的用例会被当成重复点击）。
 *
 * ⚠️ 为什么不用 withStub：它是同步实现（try { return fn() } finally { restore }），
 *   async 回调里桩在 Promise 结算前就被还原，测的是假路径（首版测试正是这样：
 *   「用户关窗」用例假通过 —— 桩还原后 ubrowser 不存在走了回落分支，计数版本没被调）。
 *   异步用例照 dsh-web-alive.test.mjs 的手动挂桩写法：每个测试自持桩、try/finally 恢复。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { loadLib } from './helpers/lib.mjs'

// ── 日志目录隔离（2026-11-29）：log.js 模块加载时取 getPath('temp') 当落盘位，
//    旧写法写进用户真实 %TEMP%\whale-debug.log。每文件独占 mkdtemp 目录并清理。──
const LOG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-log-openweb-'))
test.after(() => { try { fs.rmSync(LOG_DIR, { recursive: true, force: true }) } catch (_) {} })

// ── 最小 utools 桩：只让 log.js 能定位日志目录 ──
const baseStub = {
  getPath: () => LOG_DIR,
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

// run() 的 then 回调排在微任务队列之后（老实现里还叠过一层 setTimeout），给一拍够用的等待
const tick = () => new Promise((r) => setTimeout(r, 20))

test('ubrowser 不存在 → 立即回落系统浏览器', () => {
  const { stub, shellCalls, shellUrls } = makeStub() // 无 ubrowser
  const url = 'https://no-ubrowser.example/'
  withUtools(stub, () => {
    assert.equal(openUrlInBuiltin(url), true, '回落成功也算「已发起」')
    assert.equal(shellCalls(), 1)
    assert.deepEqual(shellUrls(), [url])
  })
})

test('ubrowser.goto 同步抛 → 回落系统浏览器', () => {
  const { stub, shellCalls } = makeStub({ ubrowser: { goto: () => { throw new Error('boom') } } })
  withUtools(stub, () => {
    assert.equal(openUrlInBuiltin('https://goto-throw.example/'), true)
    assert.equal(shellCalls(), 1)
  })
})

test('goto().run() 返回非 Promise（老版本）→ 按已发起算，不回落', () => {
  const { stub, shellCalls } = makeStub({ ubrowser: { goto: () => ({ run: () => undefined }) } })
  withUtools(stub, () => {
    assert.equal(openUrlInBuiltin('https://legacy-no-promise.example/'), true)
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
    assert.equal(openUrlInBuiltin('https://closed-by-user.example/'), true)
    await tick()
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
    assert.equal(openUrlInBuiltin('https://load-failed.example/'), true)
    await tick()
    assert.equal(shellCalls(), 1)
    assert.deepEqual(shellUrls(), ['https://load-failed.example/'])
  })
})

test('run() resolve → 只内置浏览器，不回落', async () => {
  const { stub, shellCalls } = makeStub({ ubrowser: { goto: () => ({ run: () => Promise.resolve() }) } })
  await withUtools(stub, async () => {
    assert.equal(openUrlInBuiltin('https://resolve-only.example/'), true)
    await tick()
    assert.equal(shellCalls(), 0)
  })
})

// ── 「越点越多」相关：复用已开窗口 / 连点保护 ──

test('同站点已开着窗口 → 只投 show() 复用，不新建也不回落', async () => {
  const calls = []
  const stub = {
    ...baseStub,
    shellOpenExternal: () => { calls.push(['shell']); return true },
    // 已在同一站点的子路径上（对话页回到聊天路由）
    getIdleUBrowsers: () => [{ id: 7, url: 'https://chat.deepseek.com/a/chat/s/abc' }],
    ubrowser: {
      goto: (u) => { calls.push(['goto', u]); return { run: () => Promise.resolve() } },
      show: () => ({ run: (id) => { calls.push(['show', id]); return Promise.resolve() } }),
      release: () => false,
    },
  }
  await withUtools(stub, async () => {
    assert.equal(openUrlInBuiltin('https://chat.deepseek.com/'), true)
    await tick()
    assert.deepEqual(calls, [['show', 7]], '已开窗口只顶到前台，不再 goto 出第二个窗口')
  })
})

test('已开窗口在别的站点 → 不复用，正常新建', async () => {
  const calls = []
  const stub = {
    ...baseStub,
    shellOpenExternal: () => { calls.push(['shell']); return true },
    getIdleUBrowsers: () => [{ id: 9, url: 'http://127.0.0.1:3099/' }], // dsh Web UI 那种窗口
    ubrowser: {
      goto: (u) => { calls.push(['goto', u]); return { run: () => Promise.resolve() } },
      show: () => ({ run: (id) => { calls.push(['show', id]); return Promise.resolve() } }),
      release: () => false,
    },
  }
  await withUtools(stub, async () => {
    assert.equal(openUrlInBuiltin('https://other-site.example/'), true)
    await tick()
    assert.deepEqual(calls, [['goto', 'https://other-site.example/']])
  })
})

test('旧版没有 show() → 仍按「已复用」算，不新建', () => {
  let gotoCalls = 0
  const { stub, shellCalls } = makeStub({
    getIdleUBrowsers: () => [{ id: 3, url: 'https://no-show.example/x' }],
    ubrowser: { goto: () => { gotoCalls++; return { run: () => Promise.resolve() } } },
  })
  withUtools(stub, () => {
    assert.equal(openUrlInBuiltin('https://no-show.example/'), true)
    assert.equal(gotoCalls, 0, '窗口已经开着，没有 show() 也不能再开一个')
    assert.equal(shellCalls(), 0)
  })
})

test('show() 同步抛 → 回落到新建窗口（点击不能没反应）', async () => {
  const calls = []
  const stub = {
    ...baseStub,
    shellOpenExternal: () => { calls.push(['shell']); return true },
    getIdleUBrowsers: () => [{ id: 5, url: 'https://show-throw.example/p' }],
    ubrowser: {
      goto: (u) => { calls.push(['goto', u]); return { run: () => Promise.resolve() } },
      show: () => { throw new Error('gone') },
      release: () => false,
    },
  }
  await withUtools(stub, async () => {
    assert.equal(openUrlInBuiltin('https://show-throw.example/'), true)
    await tick()
    assert.deepEqual(calls, [['goto', 'https://show-throw.example/']])
  })
})

test('加载期间连点同站点 → 只建一个窗口', async () => {
  let gotoCalls = 0
  let settle
  const pending = new Promise((resolve) => { settle = resolve })
  const stub = {
    ...baseStub,
    shellOpenExternal: () => true,
    // 关键：正在加载的窗口不算空闲，这里必须返回空表，模拟「第一次还没加载完」
    getIdleUBrowsers: () => [],
    ubrowser: {
      goto: () => { gotoCalls++; return { run: () => pending } },
      show: () => ({ run: () => Promise.resolve() }),
      release: () => false,
    },
  }
  await withUtools(stub, async () => {
    assert.equal(openUrlInBuiltin('https://double-click.example/'), true)
    assert.equal(openUrlInBuiltin('https://double-click.example/'), true, '第二次点击按已发起处理')
    assert.equal(openUrlInBuiltin('https://double-click.example/'), true)
    assert.equal(gotoCalls, 1, '连点三下只建一个窗口')
    settle()
    await tick()
  })
})

test('第一次打开收尾后再点 → 复用那个窗口，不新建', async () => {
  const calls = []
  const idle = []
  const stub = {
    ...baseStub,
    shellOpenExternal: () => { calls.push(['shell']); return true },
    getIdleUBrowsers: () => idle,
    ubrowser: {
      goto: (u) => {
        calls.push(['goto', u])
        // 模拟 uTools 的行为：run 结算后窗口进入空闲列表
        return { run: () => Promise.resolve([{ id: 11, url: u }]) }
      },
      show: () => ({ run: (id) => { calls.push(['show', id]); return Promise.resolve() } }),
      release: () => false,
    },
  }
  await withUtools(stub, async () => {
    assert.equal(openUrlInBuiltin('https://reuse-after-settle.example/'), true)
    await tick()
    idle.push({ id: 11, url: 'https://reuse-after-settle.example/' })
    assert.equal(openUrlInBuiltin('https://reuse-after-settle.example/'), true)
    await tick()
    assert.deepEqual(calls, [
      ['goto', 'https://reuse-after-settle.example/'],
      ['show', 11]
    ], '第二次点击复用第一次的窗口')
  })
})

/*
 * ubrowser-win.js（uBrowser 窗口复用 + 连点保护）：node --test
 *
 * 为什么单测：它是「点一次开一个、越点越多」的唯一防线 —— open-web（挂件菜单「对话页」）
 * 与 dsh-web（「打开 Web UI」）两处都靠它。退回「每次 run(窗口选项)」就会重新变成
 * 连点几下叠几个窗口，而且这种回归不会有任何报错，只有用户看得见。
 *
 * ⚠️ 每个用例用**各自独立的 origin**：模块里的连点锁是按 origin 记的模块级状态，
 *   同 origin 的用例会互相污染（前一条的锁还在，后一条被当成重复点击）。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { loadLib } from './helpers/lib.mjs'

// ── 日志目录隔离：log.js 模块加载时取 getPath('temp') 当日志落盘位 ──
const LOG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-log-ubwin-'))
test.after(() => { try { fs.rmSync(LOG_DIR, { recursive: true, force: true }) } catch (_) {} })

const baseStub = { getPath: () => LOG_DIR }
globalThis.utools = baseStub

const { originOf, findOpened, revealOpened, isOpening, beginOpen } = loadLib('ubrowser-win')

async function withUtools(stub, fn) {
  const prev = globalThis.utools
  globalThis.utools = stub
  try {
    return await fn()
  } finally {
    globalThis.utools = prev
  }
}

test('originOf：合法取 origin，非法返回空串（空串一律不复用）', () => {
  assert.equal(originOf('https://chat.deepseek.com/a/chat'), 'https://chat.deepseek.com')
  assert.equal(originOf('http://127.0.0.1:3080/?token=x'), 'http://127.0.0.1:3080')
  assert.equal(originOf('not a url'), '')
  assert.equal(originOf(''), '')
})

test('findOpened：同站点子路径也算同一个窗口', async () => {
  const stub = {
    ...baseStub,
    getIdleUBrowsers: () => [{ id: 7, url: 'http://127.0.0.1:3080/a/chat/s/1' }],
  }
  await withUtools(stub, () => {
    const hit = findOpened('http://127.0.0.1:3080/?token=abc')
    assert.ok(hit, '同 origin 的不同路径应命中')
    assert.equal(hit.id, 7)
  })
})

test('findOpened：别的站点绝不误认（dsh 的 127.0.0.1 与对话页互不干扰）', async () => {
  const stub = {
    ...baseStub,
    getIdleUBrowsers: () => [{ id: 9, url: 'http://127.0.0.1:3080/' }],
  }
  await withUtools(stub, () => {
    assert.equal(findOpened('https://chat.deepseek.com/'), null)
  })
})

test('findOpened：旧版 uTools 没有 getIdleUBrowsers → null（等于不支持复用，走新建）', async () => {
  await withUtools({ ...baseStub }, () => {
    assert.equal(findOpened('https://no-api.example/'), null)
  })
})

test('findOpened：API 抛错也按「没找到」处理，不把开窗流程带崩', async () => {
  const stub = { ...baseStub, getIdleUBrowsers: () => { throw new Error('boom') } }
  await withUtools(stub, () => {
    assert.equal(findOpened('https://throw-api.example/'), null)
  })
})

test('revealOpened：只投 show().run(id)，不 goto（页面现场要留住）', async () => {
  const calls = []
  const stub = {
    ...baseStub,
    ubrowser: {
      goto: (u) => { calls.push(['goto', u]); return { run: () => Promise.resolve() } },
      show: () => ({ run: (id) => { calls.push(['show', id]); return Promise.resolve() } }),
    },
  }
  await withUtools(stub, () => {
    assert.equal(revealOpened(11, 'https://reveal.example/'), true)
    assert.deepEqual(calls, [['show', 11]], '顶到前台就够了，重新导航会丢掉用户正在打的字')
  })
})

test('revealOpened：旧版没有 show() → 仍按「已复用」算（不许为了露脸再开一个）', async () => {
  await withUtools({ ...baseStub, ubrowser: { goto: () => ({ run: () => Promise.resolve() }) } }, () => {
    assert.equal(revealOpened(12, 'https://no-show.example/'), true)
  })
})

test('revealOpened：show() 同步抛 → 返回 false，交给调用方新建（点击不能没反应）', async () => {
  const stub = { ...baseStub, ubrowser: { show: () => { throw new Error('gone') } } }
  await withUtools(stub, () => {
    assert.equal(revealOpened(13, 'https://show-throw.example/'), false)
  })
})

test('连点锁：beginOpen 到释放之间，同站点算「正在打开」', () => {
  const origin = 'https://lock-one.example'
  assert.equal(isOpening(origin), false)
  const end = beginOpen(origin)
  assert.equal(isOpening(origin), true, '建窗期间应拦住重复点击')
  end()
  assert.equal(isOpening(origin), false, '释放后应允许下一次打开')
  end() // 重复释放不许抛（多个出口都会调它）
  assert.equal(isOpening(origin), false)
})

test('连点锁：空 origin 不加锁，也不会误判成「正在打开」', () => {
  const end = beginOpen('')
  assert.equal(isOpening(''), false)
  end()
})

test('连点锁：不同站点互不影响', () => {
  const endA = beginOpen('https://lock-a.example')
  assert.equal(isOpening('https://lock-b.example'), false, 'A 建窗不该挡住 B')
  endA()
})

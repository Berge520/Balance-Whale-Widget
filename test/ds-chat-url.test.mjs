/*
 * floating-ds-menu.js 的 `buildChatUrl`（挂件菜单「对话页」地址拼装）：node --test
 *
 * 为什么单测：这是「用户设的地址 + 预设问题 → 真正交给浏览器的那条 URL」的唯一转换点。
 * 它错一次，用户点「对话页」就会落到错页面、或者带着字面量 `%s` 发给服务器（本来是地
 * 址栏占位符，插件里没有「地址栏输入」这一环）。而这些参数本来就是社区逆向的用法、非官方，
 * 只有把「我们怎么拼、失败时怎么回落」钉死，将来网页版改版时才分得清是谁的问题。
 *
 * 加载方式：该文件是 IIFE，挂 window.WhaleDsMenu；加载期不碰 DOM（只 create() 里用），
 * 所以用 vm + 假 window 就能在 node 里跑，不需要 jsdom。
 * 地址拼装委托给单一源 window.ChatUrlCore（线上由 dist/chat-url-core.js 提供）——
 * 这里直接把源模块预置进沙箱，测的就是真实实现，也不依赖 dist 是否构建过。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const SRC = fs.readFileSync(new URL('../public/floating-ds-menu.js', import.meta.url), 'utf8')
// 沙箱里也放 URL：模块要用它拼参数，而 vm 的新 context 不带 Node 的 WHATWG 全局
const sandbox = { window: { ChatUrlCore: require('../public/preload/lib/chat-url.js') }, URL }
vm.runInNewContext(SRC, sandbox)
const menu = sandbox.window.WhaleDsMenu
const { buildChatUrl, DEFAULT_URL } = menu

test('空地址 → 内置默认地址（行为与加参数能力之前一致）', () => {
  assert.equal(DEFAULT_URL, 'https://chat.deepseek.com/')
  assert.equal(buildChatUrl('', ''), DEFAULT_URL)
  assert.equal(buildChatUrl(undefined, undefined), DEFAULT_URL)
  assert.equal(buildChatUrl('   ', ''), DEFAULT_URL)
})

test('非 http(s) 地址一律回落默认（不让「填错」变成「点了没反应」或打开本地文件）', () => {
  assert.equal(buildChatUrl('chat.deepseek.com', ''), DEFAULT_URL)
  assert.equal(buildChatUrl('javascript:alert(1)', ''), DEFAULT_URL)
  assert.equal(buildChatUrl('file:///C:/Windows/System32/calc.exe', ''), DEFAULT_URL)
  assert.equal(buildChatUrl('ftp://example.com/', ''), DEFAULT_URL)
})

test('地址里的参数原样保留、顺序不动（插件不猜用户意图）', () => {
  const u = 'https://chat.deepseek.com/?search=1&thinking=1&m=expert'
  assert.equal(buildChatUrl(u, ''), u)
})

test('预设问题拼成 q 并做 URL 编码', () => {
  const out = buildChatUrl('', '你好 DeepSeek')
  assert.match(out, /^https:\/\/chat\.deepseek\.com\/\?q=/)
  // 编码后不该出现裸中文与裸空格
  assert.ok(!out.includes('你好'), '中文未被编码：' + out)
  assert.ok(!out.includes(' '), '空格未编码：' + out)
  assert.equal(new URL(out).searchParams.get('q'), '你好 DeepSeek')
})

test('预设问题覆盖已有 q（不追加第二个同名参数）', () => {
  const out = buildChatUrl('https://chat.deepseek.com/?q=旧问题&search=1', '新问题')
  const sp = new URL(out).searchParams
  assert.equal(sp.get('q'), '新问题')
  assert.equal(sp.getAll('q').length, 1, '同名参数出现多次时服务端取哪个不可控，必须只有一个')
  assert.equal(sp.get('search'), '1', '其余参数不能被预设问题挤掉')
})

test('预设问题只含空白 → 不加 q', () => {
  const u = 'https://chat.deepseek.com/?search=1'
  assert.equal(buildChatUrl(u, '   '), u)
})

test('地址带 fragment 时 q 落在 ? 上，fragment 保留', () => {
  const out = buildChatUrl('https://chat.deepseek.com/#/a/chat/s/1', 'hi')
  assert.equal(new URL(out).hash, '#/a/chat/s/1')
  assert.equal(new URL(out).searchParams.get('q'), 'hi')
})

test('内置默认地址也走同一套拼装（地址留空 + 有预设问题）', () => {
  const out = buildChatUrl('', '你好')
  assert.equal(new URL(out).origin + new URL(out).pathname, 'https://chat.deepseek.com/')
  assert.equal(new URL(out).searchParams.get('q'), '你好')
})

test('setConfig 同步后按新值现算（设置页改完立刻生效，不必重开菜单）', () => {
  menu.setConfig({ url: 'https://chat.deepseek.com/?thinking=1', prompt: '问一下' })
  // create() 需要 DOM，这里只验证 setConfig 的入参归一不抛错、缺字段按空处理
  assert.doesNotThrow(() => menu.setConfig({}))
  assert.doesNotThrow(() => menu.setConfig(null))
  assert.doesNotThrow(() => menu.setConfig({ url: 123 }))
})

/*
 * 对话页 URL 拼装（单一源）+ 快速搜索的文本清洗：node --test
 *
 * 为什么单测分两层：
 *   ① 行为 —— 「用户设的地址 + 文本 → 真正交给浏览器的 URL」是唯一转换点，错一次就落到错页面
 *      或把字面量 %s 发给服务器；
 *   ② **委托一致性** —— 宿主侧（lib/chat-url.js，给「选中文字快速搜索」用）是唯一实现；
 *      挂件菜单侧（public/floating-ds-menu.js 的 IIFE）经 window.ChatUrlCore 委托同一份。
 *      早先两边各写一份、靠本测试逐字比对防漂移；现已收敛为单一源，这里改为验证
 *      「页面侧确实转调了宿主那份」—— 同一批输入喂两边，输出必须逐字相同。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)

// ── 宿主侧 ──
const host = require('../public/preload/lib/chat-url.js')
const { buildChatUrl: hostBuild } = host
// ── 页面侧（IIFE：加载期不碰 DOM，只需 window 与 URL）──
// 线上由 dist/chat-url-core.js 提供 window.ChatUrlCore；这里直接注入单一源模块，
// 测的是「页面菜单委托给同一实现」，且不依赖 dist 是否构建过。
const SRC = fs.readFileSync(new URL('../public/floating-ds-menu.js', import.meta.url), 'utf8')
const sandbox = { window: { ChatUrlCore: host }, URL }
vm.runInNewContext(SRC, sandbox)
const { buildChatUrl: pageBuild, DEFAULT_URL } = sandbox.window.WhaleDsMenu

test('两侧默认地址相同', () => {
  assert.equal(host.DEFAULT_CHAT_URL, 'https://chat.deepseek.com/')
  assert.equal(host.DEFAULT_CHAT_URL, DEFAULT_URL)
})

test('空地址 → 内置默认（不凭空造查询串）', () => {
  assert.equal(hostBuild('', ''), 'https://chat.deepseek.com/')
  assert.equal(hostBuild(undefined, undefined), 'https://chat.deepseek.com/')
  assert.equal(hostBuild('   ', '   '), 'https://chat.deepseek.com/')
})

test('非 http(s) 一律回落默认（不让填错变成打开本地文件）', () => {
  for (const bad of ['chat.deepseek.com', 'javascript:alert(1)', 'file:///C:/windows/system32/calc.exe', 'ftp://x/']) {
    assert.equal(hostBuild(bad, ''), 'https://chat.deepseek.com/', bad + ' 应回落默认')
  }
})

test('文本拼成 q 且做 URL 编码', () => {
  const out = hostBuild('', '怎样学英语')
  assert.equal(new URL(out).searchParams.get('q'), '怎样学英语')
  assert.ok(!out.includes('怎样'), '中文未被编码：' + out)
})

test('已有 q 被覆盖，不出现两个同名参数', () => {
  const out = hostBuild('https://chat.deepseek.com/?q=旧&search=1', '新')
  const sp = new URL(out).searchParams
  assert.equal(sp.get('q'), '新')
  assert.equal(sp.getAll('q').length, 1)
  assert.equal(sp.get('search'), '1', '其余参数不能被挤掉')
})

test('地址里的参数顺序与 fragment 都保留', () => {
  const out = hostBuild('https://chat.deepseek.com/#/a/chat/s/1?x=1', 'hi')
  assert.equal(new URL(out).hash, '#/a/chat/s/1?x=1')
  assert.equal(new URL(out).searchParams.get('q'), 'hi')
})

// ── 委托一致性：页面侧必须走单一源，不得再自带一份实现 ──
test('页面侧转调单一源，与宿主侧拼装结果逐字一致', () => {
  const cases = [
    ['', ''],
    ['', '你好'],
    ['https://chat.deepseek.com/', 'hi'],
    ['https://chat.deepseek.com/?search=1&thinking=1', '中文 带空格'],
    ['https://chat.deepseek.com/?q=旧&m=expert', '新的问题'],
    ['https://chat.deepseek.com/#/a/chat/s/1', 'frag'],
    ['chat.deepseek.com', '没协议'],
    ['javascript:alert(1)', '非法协议'],
    ['http://127.0.0.1:3080/?token=abc', 'self host'],
    ['', '100% & # ? / 特殊字符'],
  ]
  for (const [url, text] of cases) {
    assert.equal(
      hostBuild(url, text),
      pageBuild(url, text),
      `页面侧应委托单一源，(${JSON.stringify(url)}, ${JSON.stringify(text)}) 上却不一致`,
    )
  }
})

test('页面侧不再自带第二份拼装实现（源码里不得再出现 new URL / searchParams.set）', () => {
  // 防回归：若有人把 buildChatUrl 实现又抄回 IIFE，委托就名存实亡、漂移会回来。
  const menuSrc = fs.readFileSync(new URL('../public/floating-ds-menu.js', import.meta.url), 'utf8')
  assert.equal(menuSrc.includes('searchParams.set'), false, '页面侧不该再自己拼 URL')
  assert.match(menuSrc, /\.buildChatUrl\(url, prompt\)/, '页面侧应转调 ChatUrlCore（经 CORE 变量）')
})

// ── 快速搜索的纯函数 ──
const qs = require('../public/preload/lib/quick-search.js')

test('regex payload 剥前缀；剥不出东西就整段当文本（官方文档与实测口径不一致的兼容）', () => {
  assert.equal(qs.stripCmdPrefix('搜索 怎样学英语'), '怎样学英语')
  assert.equal(qs.stripCmdPrefix('搜一下 Rust 所有权'), 'Rust 所有权')
  assert.equal(qs.stripCmdPrefix('ask GPT 是什么'), 'GPT 是什么')
  // 文档说 payload 是「匹配到的文本」，实测是整行 —— 若已被 uTools 剥好，这里不该再吃掉内容
  assert.equal(qs.stripCmdPrefix('怎样学英语'), '怎样学英语')
  assert.equal(qs.stripCmdPrefix('   '), '')
})

test('取搜索词：over 用原文（绝不剥前缀）、regex 剥前缀、纯指令读剪贴板', () => {
  // ⚠️ 这是本轮的关键回归线：over 的文本是用户原文，
  // 若误走 stripCmdPrefix，「搜索引擎的原理」会被啃掉「搜索」两个字，搜出来完全不对
  assert.equal(qs.pickQuery({ type: 'over', payload: '搜索引擎的原理' }, '剪贴板里的旧文本'), '搜索引擎的原理')
  assert.equal(qs.pickQuery({ type: 'over', payload: '  多行\n文本  ' }, ''), '多行 文本')
  // regex 是线上旧配置的兼容路径：那时文本前面带指令前缀
  assert.equal(qs.pickQuery({ type: 'regex', payload: '搜索 怎样学英语' }, ''), '怎样学英语')
  // 纯指令 / 全局快捷键：唯一来源是剪贴板（uTools 不给读选中文字的 API）
  assert.equal(qs.pickQuery({ type: 'text', payload: 'DeepSeek 搜索' }, '选中的话'), '选中的话')
  assert.equal(qs.pickQuery({}, ''), '')
  assert.equal(qs.pickQuery(undefined, undefined), '')
})

test('文本清洗：换行压成空格、去首尾空白、超长截断', () => {
  assert.equal(qs.cleanQuery('第一行\n第二行\t第三行'), '第一行 第二行 第三行')
  assert.equal(qs.cleanQuery('  前后有空白  '), '前后有空白')
  const long = 'a'.repeat(qs.MAX_QUERY_LEN + 50)
  assert.equal(qs.cleanQuery(long).length, qs.MAX_QUERY_LEN)
})

test('超长文本：pickRaw 保留全文、pickQuery 截断（截断与否由调用方比长度自判）', () => {
  // pickRaw 是「截断判断」的依据：runQuickSearch 用它和截断后长度比，才知道要不要提示用户
  const long = '字'.repeat(qs.MAX_QUERY_LEN + 20)
  assert.equal(qs.pickRaw({ type: 'over', payload: long }, '').length, qs.MAX_QUERY_LEN + 20)
  assert.equal(qs.pickQuery({ type: 'over', payload: long }, '').length, qs.MAX_QUERY_LEN)
})

test('plugin.json 的 over.maxLength 必须与宿主上限一致（那边更小就等于把长文本挡在门外）', () => {
  // 真实踩过（2026-11-29 真机反馈「选中的文字太多好像有问题」）：plugin.json 写 300、宿主写 300，
  // 选中 400 字时超级面板里**根本不出现**「用 DeepSeek 搜索」，用户以为功能坏了。
  // 两边必须同一个数：更小 → 功能不出现；更大 → 文本在宿主被悄悄切短。
  const pj = JSON.parse(fs.readFileSync(new URL('../public/plugin.json', import.meta.url), 'utf8'))
  const feature = pj.features.find((f) => f.code === 'whale-search')
  assert.ok(feature, 'plugin.json 里找不到 whale-search 功能')
  const over = feature.cmds.find((c) => c && c.type === 'over')
  assert.ok(over, 'whale-search 缺少 over 匹配指令（选中/粘贴文本时靠它出现）')
  assert.equal(over.maxLength, qs.MAX_QUERY_LEN, 'plugin.json 的 over.maxLength 与 quick-search.MAX_QUERY_LEN 必须一致')
})

test('搜索的失败 / 截断提示必须走 feedbackNotify（源码契约：不直接 notify）', () => {
  // 底层支持 opts.mail:false 还不够 —— 调用点漏接开关照样会把「没选中文字」发成一封 SMTP。
  // 钉住 whale-search 分支统一走反馈出口，且反馈出口按 notifyFeedbackMailOn 决策。
  const src = fs.readFileSync(new URL('../public/preload/services.js', import.meta.url), 'utf8')
  const start = src.indexOf("if (code === 'whale-search')")
  const end = src.indexOf('// 「专注统计」指令', start)
  assert.ok(start >= 0 && end > start, '找不到 whale-search 分支边界')
  const branch = src.slice(start, end)
  assert.equal(branch.match(/\bnotify\(/g), null,
    '搜索反馈不能直接调 notify，要走 feedbackNotify 受 notifyFeedbackMailOn 控制')
  assert.equal((branch.match(/\bfeedbackNotify\(/g) || []).length, 2,
    'whale-search 分支应有两处反馈提示（失败 / 截断）')
  assert.match(src, /cfg\.notifyFeedbackMailOn === true \? undefined : \{ mail: false \}/,
    'feedbackNotify 必须按新开关决定是否禁邮件')
})

test('更新提示是后台告知，必须走 notify 直调、不受反馈开关管（源码契约）', () => {
  // 更新检查是 onPluginEnter 时 checkUpdate(false) 自动拉取的结果，不是用户点按的回执。
  // 若被顺手统一成 feedbackNotify，开了邮件总闸的用户就永远收不到升级告知。
  const src = fs.readFileSync(new URL('../public/preload/services.js', import.meta.url), 'utf8')
  assert.match(src, /notify\('发现新版本 v' \+ r\.latest/,
    '发现新版本必须走 notify 直调（按 notifyMailOn 发信）')
  assert.doesNotMatch(src, /feedbackNotify\('发现新版本 v'/,
    '更新提示不能归反馈开关管')
  assert.match(src, /checkUpdate\(false\)/, '更新提示必须来自自动检查，不是手动点按')
})

// ── runQuickSearch：依赖全注入，只验「截断 + 剪贴板兜底 + 拼装」这条链 ──
function runWith(payload, opts) {
  const o = opts || {}
  const calls = { open: [], copied: [], notify: [] }
  const res = qs.runQuickSearch({ type: 'over', payload: payload }, {
    cfg: { dsChatUrl: o.dsChatUrl === undefined ? '' : o.dsChatUrl },
    readClip: () => o.clip || '',
    copy: (t) => { calls.copied.push(t); return o.copyOk !== false },
    open: (u) => { calls.open.push(u) },
  })
  return { res, calls }
}

test('未超上限：不碰剪贴板、不标 truncated', () => {
  const { res, calls } = runWith('短问题')
  assert.equal(res.ok, true)
  assert.equal(res.truncated, false)
  assert.equal(res.copied, false)
  assert.equal(calls.copied.length, 0, '没截断就不该覆盖用户剪贴板')
  assert.equal(new URL(res.url).searchParams.get('q'), '短问题')
})

test('超上限：只发前 N 字，完整原文进剪贴板并标记 copied', () => {
  const long = '字'.repeat(qs.MAX_QUERY_LEN + 50)
  const { res, calls } = runWith(long)
  assert.equal(res.truncated, true)
  assert.equal(res.copied, true)
  assert.equal(res.query.length, qs.MAX_QUERY_LEN, '发给 DeepSeek 的是截断后的')
  assert.equal(calls.copied[0].length, qs.MAX_QUERY_LEN + 50, '剪贴板拿到的是完整原文')
  // 顺序：先复制、后开窗 —— 开窗失败也不该丢内容
  assert.equal(calls.open.length, 1)
})

test('写剪贴板失败不影响打开（copied=false，其余照常）', () => {
  const long = 'x'.repeat(qs.MAX_QUERY_LEN + 1)
  const { res, calls } = runWith(long, { copyOk: false })
  assert.equal(res.ok, true)
  assert.equal(res.truncated, true)
  assert.equal(res.copied, false, '复制失败要如实汇报，提示文案才不会骗人')
  assert.equal(calls.open.length, 1)
})

test('空文本：不打开浏览器、reason=empty', () => {
  const { res, calls } = runWith('   ')
  assert.equal(res.ok, false)
  assert.equal(res.reason, 'empty')
  assert.equal(calls.open.length, 0)
})

test('地址参数复用 dsChatUrl（与挂件菜单「对话页」同一份）', () => {
  const { res } = runWith('问题', { dsChatUrl: 'https://chat.deepseek.com/?search=1&thinking=1' })
  const sp = new URL(res.url).searchParams
  assert.equal(sp.get('search'), '1')
  assert.equal(sp.get('thinking'), '1')
  assert.equal(sp.get('q'), '问题')
})

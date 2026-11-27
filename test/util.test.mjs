/*
 * util.js 的回归测试（node --test，零依赖）。
 *
 * ⚠️ 本文件**刻意不挂任何 utools 桩**，这是对 util.js 依赖边界（D21 硬禁令）的
 * 唯一有效自检：util.js 一旦 require 了 log.js（→ utools）或 constants.js，
 * 这里会在 import 阶段直接炸，而不是等到某个运行分支才暴露。
 * 构建流程不会拦下越界引入，所以必须靠这个测试守住。
 *
 * 覆盖：
 *   1. num 把各种脏值收敛成有限数
 *   2. dayKeyFromTs / dayAdd 的本地时区归日与跨月跨年
 *   3. homeDir 的三种调用形态 + env 优先 + `~` 展开 + relative 两种口径（D22）
 *   4. readTextSafe 的 ENOENT/ENOTDIR 静默 vs 真故障带 reason（D23）
 *   5. walkDir 的 match / maxDepth / sort / silent 与 errors 收集
 *   6. decodeOutput / incompleteUtf8Tail：「UTF-8 被窗口切断」不等于 GBK
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { loadLib } from './helpers/lib.mjs'

const util = loadLib('util')

// ── 夹具 ──
let tmpRoot = ''
function mkTmp() {
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-util-'))
  return tmpRoot
}
function cleanup() {
  if (tmpRoot) { try { fs.rmSync(tmpRoot, { recursive: true, force: true }) } catch (_) {} tmpRoot = '' }
}
test.afterEach(cleanup)

// ── num ──
test('num 把 undefined/null/NaN/字符串脏值一律收敛成 0，合法数字原样通过', () => {
  assert.equal(util.num(undefined), 0)
  assert.equal(util.num(null), 0)
  assert.equal(util.num('abc'), 0)
  assert.equal(util.num(NaN), 0)
  assert.equal(util.num(Infinity), 0)
  assert.equal(util.num(''), 0)
  assert.equal(util.num(0), 0)
  assert.equal(util.num('12'), 12)
  assert.equal(util.num(-3.5), -3.5)
})

// ── 日期 ──
test('dayKeyFromTs 按本地时区归日，不按 UTC（东八区 00:30 必须算当天）', () => {
  // 2026-09-19 00:30 本地时间
  const ts = new Date(2026, 8, 19, 0, 30, 0).getTime()
  assert.equal(util.dayKeyFromTs(ts), '2026-09-19')
  // 23:30 也还是同一天
  const late = new Date(2026, 8, 19, 23, 30, 0).getTime()
  assert.equal(util.dayKeyFromTs(late), '2026-09-19')
})

test('dayAdd 正确跨月、跨年，且不因时区偏移回退一天', () => {
  assert.equal(util.dayAdd('2026-09-19', 1), '2026-09-20')
  assert.equal(util.dayAdd('2026-09-30', 1), '2026-10-01')
  assert.equal(util.dayAdd('2026-12-31', 1), '2027-01-01')
  assert.equal(util.dayAdd('2026-03-01', -1), '2026-02-28')
  assert.equal(util.dayAdd('2026-09-19', 0), '2026-09-19')
})

// ── homeDir ──
test('homeDir 支持「字符串 env 名」与「对象形态」两种调用，对象形态不会退化成 [object Object]', () => {
  mkTmp()
  process.env.WHALE_TEST_HOME = tmpRoot
  try {
    // 对象形态（曾因参数解析写错而恒返回 ''，是本模块最贵的一个坑）
    assert.equal(util.homeDir({ env: 'WHALE_TEST_HOME', fallback: '.no-such-dir-xyz' }), tmpRoot)
    // candidates 形态直接给绝对路径
    assert.equal(util.homeDir({ candidates: [tmpRoot] }), tmpRoot)
  } finally {
    delete process.env.WHALE_TEST_HOME
  }
})

// 家目录写禁用的机器（如 Win11 下 C:\Users\<name> 被 ACL 收紧）没法在家目录侧建目录，
// 这里给出统一跳过理由，避免把环境问题伪装成回归。
// 判据必须实测一次 mkdir —— accessSync(W_OK) 在本机仍报可写，真正 mkdir 才 EPERM。
const HOME_ERR = (() => {
  const probe = path.join(os.homedir(), '.whale-wtest-' + Date.now())
  try {
    fs.mkdirSync(probe)
    fs.rmdirSync(probe)
    return ''
  } catch (e) {
    return `家目录不可写（${e.code}），跳过依赖它的用例`
  }
})()

test('homeDir 环境变量不存在时回退 fallback，两者都不存在返回空串', { skip: HOME_ERR }, () => {
  const home = os.homedir()
  const fallbackName = '.whale-util-fallback-' + Date.now()
  const fb = path.join(home, fallbackName)
  // 先确认本用例的前提：这个 fallback 目录不存在
  assert.equal(fs.existsSync(fb), false)
  try {
    assert.equal(util.homeDir({ env: 'WHALE_TEST_NOPE', fallback: fallbackName }), '')
    // 建出来之后就能命中 fallback
    fs.mkdirSync(fb)
    assert.equal(util.homeDir({ env: 'WHALE_TEST_NOPE', fallback: fallbackName }), fb)
  } finally {
    try { fs.rmdirSync(fb) } catch (_) {}
  }
})

test('homeDir 只在 expand:true 时展开 `~`（D22：codex 口径不展开，dsh 口径展开）', { skip: HOME_ERR }, () => {
  // 用一个**必定不存在**的 `~` 下的路径，避开各平台对裸 `~` 的实际解析差异：
  // 不展开时原始串 '~/no-such-sub' 不可能存在于文件系统；展开后才指向家目录下的同名路径，
  // 我们把它建出来，从而只验证「展开确实发生了」这一件事
  const home = os.homedir()
  const sub = '.whale-util-tilde-' + Date.now()
  process.env.WHALE_TEST_TILDE = '~/' + sub
  const expected = path.join(home, sub)
  try {
    // 家目录下还没这个目录：两种口径都命中不了
    assert.equal(util.homeDir({ env: 'WHALE_TEST_TILDE', fallback: '.no-such-dir-xyz', expand: true }), '')
    fs.mkdirSync(expected)
    // 不传 expand → 沿用 codex 口径：'~/xxx' 原样丢给 existsSync，命中不了
    assert.equal(util.homeDir({ env: 'WHALE_TEST_TILDE', fallback: '.no-such-dir-xyz' }), '')
    // expand:true → 展开成家目录，命中
    assert.equal(util.homeDir({ env: 'WHALE_TEST_TILDE', fallback: '.no-such-dir-xyz', expand: true }), expected)
  } finally {
    delete process.env.WHALE_TEST_TILDE
    try { fs.rmdirSync(expected) } catch (_) {}
  }
})

test('homeDir relative 只在 expand 之后仍非绝对路径时按 cwd 解析（dsh 口径）', () => {
  mkTmp()
  const rel = path.relative(process.cwd(), tmpRoot)
  // 同上：不建真实相对目录就无法命中，这里只验证「不抛错、返回字符串」
  process.env.WHALE_TEST_REL = rel
  try {
    const r = util.homeDir({ env: 'WHALE_TEST_REL', fallback: '.no-such-dir-xyz', expand: true, relative: true })
    assert.equal(typeof r, 'string')
  } finally {
    delete process.env.WHALE_TEST_REL
  }
})

test('homeDir / expandHome：os.homedir() 抛错时不掀掉整张候选表（E1 静默失效回归）', () => {
  // 背景：homedir() 在 Windows 上依赖 USERPROFILE / HOMEDRIVE+HOMEPATH，三者都被清掉时它会**抛错**。
  // 早先 `path.join(os.homedir(), fallback)` 裸调，异常被候选探测的 catch 整个吞掉 →
  // 候选表中途断掉、函数返回 ''，而 '' 在调用方等于「用户没配 DSH_HOME」→ 快照列表空、
  // 备份报「没有可备份的文件」、诊断假通过，全程零日志。这里把 homedir 打成必抛，钉住：
  //   1) 不往外抛异常
  //   2) env 命中的候选照常返回（候选表不因 homedir 失败而整张报废）
  //   3) expand:true 且取不到家目录时退回「不展开」而不是抛错
  mkTmp()
  const real = os.homedir
  os.homedir = () => { throw new Error('simulated: no home dir') }
  process.env.WHALE_TEST_HDBOMB = tmpRoot
  process.env.WHALE_TEST_HDBOMB_TILDE = '~/whale-homedir-bomb'
  try {
    // env 命中：与 homedir 无关，必须照常返回
    assert.equal(util.homeDir({ env: 'WHALE_TEST_HDBOMB', fallback: '.no-such-dir-xyz' }), tmpRoot)
    // env 未命中：homedir 抛错 → 跳过该候选 → 返回空串（不抛）
    assert.equal(util.homeDir({ env: 'WHALE_TEST_NOPE', fallback: '.no-such-dir-xyz' }), '')
    // expand:true 且需要 homedir：退回不展开，不抛
    assert.equal(util.homeDir({ env: 'WHALE_TEST_HDBOMB_TILDE', fallback: '.no-such-dir-xyz', expand: true }), '')
  } finally {
    os.homedir = real
    delete process.env.WHALE_TEST_HDBOMB
    delete process.env.WHALE_TEST_HDBOMB_TILDE
  }
})

// ── readTextSafe ──
test('readTextSafe 读成功返回文本与 ok:true', () => {
  const root = mkTmp()
  const f = path.join(root, 'a.txt')
  fs.writeFileSync(f, 'hello 世界', 'utf8')
  const r = util.readTextSafe(f)
  assert.equal(r.ok, true)
  assert.equal(r.text, 'hello 世界')
  assert.equal(r.reason, '')
})

test('readTextSafe 对 ENOENT / ENOTDIR 静默（reason 为空）—— 这是诊断里的预期分支', () => {
  const root = mkTmp()
  // 文件不存在
  const missing = util.readTextSafe(path.join(root, 'nope.txt'))
  assert.equal(missing.ok, false)
  assert.equal(missing.reason, '')
  assert.equal(missing.text, null)
  // 路径中有一段是文件，不是目录
  const f = path.join(root, 'plain.txt')
  fs.writeFileSync(f, 'x')
  const notdir = util.readTextSafe(path.join(f, 'child.txt'))
  assert.equal(notdir.ok, false)
  assert.equal(notdir.reason, '')
})

test('readTextSafe 对真故障回报 reason（D23：不能笼统当成「缺失」）', () => {
  const root = mkTmp()
  const dirAsFile = path.join(root, 'a-directory')
  fs.mkdirSync(dirAsFile)
  // 把目录当文件读：Linux/macOS 是 EISDIR，Windows 是 EACCES/EPERM，都属真故障
  const r = util.readTextSafe(dirAsFile)
  if (process.platform === 'win32') {
    // Windows 上 readFileSync 目录通常直接抛 EISDIR（Node 已做归一），无论哪种都要求 reason 非空
    assert.equal(r.ok, false)
    assert.notEqual(r.reason, '')
  } else {
    assert.equal(r.ok, false)
    assert.equal(r.reason, 'EISDIR')
  }
})

test('readTextSafe 可指定 fallback 文本，失败时原样返回', () => {
  const root = mkTmp()
  const r = util.readTextSafe(path.join(root, 'none.txt'), '默认值')
  assert.equal(r.ok, false)
  assert.equal(r.text, '默认值')
})

// ── readText / readJsonSafe ──
test('readText 读不到返回 fallback（默认空串），不抛异常', () => {
  const root = mkTmp()
  assert.equal(util.readText(path.join(root, 'no.txt')), '')
  assert.equal(util.readText(path.join(root, 'no.txt'), 'fb'), 'fb')
})

test('readJsonSafe 解析对象成功，读不到 / 非法 JSON / 非对象一律返回 null', () => {
  const root = mkTmp()
  const good = path.join(root, 'good.json')
  fs.writeFileSync(good, JSON.stringify({ name: 'x', version: '1.0.0' }))
  assert.deepEqual(util.readJsonSafe(good), { name: 'x', version: '1.0.0' })
  // 非法 JSON
  const bad = path.join(root, 'bad.json')
  fs.writeFileSync(bad, '{ not json')
  assert.equal(util.readJsonSafe(bad), null)
  // 合法 JSON 但不是对象（数字 / 数组里的 null）
  const scalar = path.join(root, 'scalar.json')
  fs.writeFileSync(scalar, '42')
  assert.equal(util.readJsonSafe(scalar), null)
  // 读不到
  assert.equal(util.readJsonSafe(path.join(root, 'none.json')), null)
})

// ── walkDir ──
function buildTree() {
  const root = mkTmp()
  const sub = path.join(root, 'a', 'b')
  fs.mkdirSync(sub, { recursive: true })
  fs.writeFileSync(path.join(root, 'root.jsonl'), '1')
  fs.writeFileSync(path.join(root, 'skip.txt'), '2')
  fs.writeFileSync(path.join(root, 'a', 'mid.jsonl'), '3')
  fs.writeFileSync(path.join(sub, 'deep.jsonl'), '4')
  return root
}

test('walkDir 递归收集文件，match 支持正则与函数两种形态', () => {
  const root = buildTree()
  const byRe = util.walkDir(root, { match: /\.jsonl$/i })
  assert.equal(byRe.files.length, 3)
  assert.ok(byRe.files.every((f) => f.endsWith('.jsonl')))
  const byFn = util.walkDir(root, { match: (n) => n === 'skip.txt' })
  assert.equal(byFn.files.length, 1)
  assert.ok(byFn.files[0].endsWith('skip.txt'))
  // 不给 match 则全部收
  assert.equal(util.walkDir(root).files.length, 4)
})

test('walkDir maxDepth 生效：默认 6 能到深层，限制为 1 就够不到', () => {
  const root = buildTree()
  // deep.jsonl 在 root/a/b/ 下，深度 2
  const d1 = util.walkDir(root, { match: /\.jsonl$/i, maxDepth: 1 })
  assert.equal(d1.files.some((f) => f.endsWith('deep.jsonl')), false)
  const d2 = util.walkDir(root, { match: /\.jsonl$/i, maxDepth: 2 })
  assert.equal(d2.files.some((f) => f.endsWith('deep.jsonl')), true)
})

test('walkDir 默认排序，sort:false 时保留 readdir 顺序', () => {
  const root = buildTree()
  const sorted = util.walkDir(root, { match: /\.jsonl$/i }).files
  assert.deepEqual(sorted, sorted.slice().sort())
  const raw = util.walkDir(root, { match: /\.jsonl$/i, sort: false }).files
  assert.equal(raw.length, sorted.length)
})

test('walkDir 根目录不存在时返回空数组且不抛错；silent:false 时把原因收进 errors', () => {
  const missing = path.join(os.tmpdir(), 'whale-walk-nope-' + Date.now())
  const quiet = util.walkDir(missing)
  assert.deepEqual(quiet.files, [])
  assert.deepEqual(quiet.errors, [])
  const loud = util.walkDir(missing, { silent: false })
  assert.deepEqual(loud.files, [])
  assert.equal(loud.errors.length, 1)
  assert.ok(loud.errors[0].dir)
  assert.ok(loud.errors[0].reason)
})

// ── normalizePath ──
test('normalizePath 收敛为绝对路径；空值返回空串，不做 realpath（D25）', () => {
  assert.equal(util.normalizePath(''), '')
  assert.equal(util.normalizePath(null), '')
  const root = mkTmp()
  const p = path.join(root, 'a', '..', 'b')
  assert.equal(util.normalizePath(p), path.join(root, 'b'))
})

// ── errMsg ──
test('errMsg 收敛各种错误形态：Error 取 message，字符串原样，空值回默认文案', () => {
  assert.equal(util.errMsg(new Error('boom')), 'boom')
  assert.equal(util.errMsg('plain string'), 'plain string')
  // 无 message 的对象：走「原值」分支，仍产出字符串（不会变成 [object Object]）
  assert.equal(util.errMsg({ code: 'E1' }), '[object Object]')
  assert.equal(util.errMsg(null), '未知错误')
  assert.equal(util.errMsg(undefined), '未知错误')
  assert.equal(util.errMsg(''), '未知错误')
  // 自定义 fallback
  assert.equal(util.errMsg(null, '读失败'), '读失败')
  // Error 带空 message：|| 链落到 String(err) = 'Error'（与 7 份原拷贝行为一致，
  // 不会走到 fallback）—— 钉住这个真实口径，别想当然以为是 fallback
  assert.equal(util.errMsg(new Error(''), '兜底'), 'Error')
})

// ── sha256 ──
test('sha256 对 Buffer / 字符串给出一致的已知摘要（字节版）', () => {
  // 已知向量：sha256('abc') = ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad
  const expectAbc = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
  assert.equal(util.sha256('abc'), expectAbc)
  assert.equal(util.sha256(Buffer.from('abc')), expectAbc)
  // 空输入也有确定摘要
  assert.equal(util.sha256(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
})

// ── stamp ──
test('stamp 三种精度互不串味：min / sec / day（含日期级分隔符为 -）', () => {
  const ts = new Date(2026, 8, 22, 21, 42, 43).getTime() // 2026-09-22 21:42:43 本地
  assert.equal(util.stamp(ts), '20260922-2142')          // 默认 min
  assert.equal(util.stamp(ts, 'min'), '20260922-2142')
  assert.equal(util.stamp(ts, 'sec'), '20260922-214243')
  assert.equal(util.stamp(ts, 'day'), '2026-09-22')      // 走 dayKeyFromTs，分隔符是 -
})

// ── hhmm ──
test('hhmm 输出本地 HH:mm，单位数补零', () => {
  const ts = new Date(2026, 8, 22, 9, 5, 0).getTime()
  assert.equal(util.hhmm(ts), '09:05')
  const midnight = new Date(2026, 8, 22, 0, 0, 0).getTime()
  assert.equal(util.hhmm(midnight), '00:00')
})

// ── isIpv4 ──
// 原 store.js 与 hosts.js 各一份，合并后统一取带 String() 归一的那版：非字符串输入
// （数字形式 IP、数字段）也应按其字符串形态判定，而不是因类型隐式转换放过。
test('isIpv4 接受合法点分四段，拒绝越界 / 段数不对 / 带前缀零之外的脏值', () => {
  assert.equal(util.isIpv4('127.0.0.1'), true)
  assert.equal(util.isIpv4('0.0.0.0'), true)
  assert.equal(util.isIpv4('255.255.255.255'), true)
  assert.equal(util.isIpv4('256.0.0.1'), false)     // 段越界
  assert.equal(util.isIpv4('1.2.3'), false)         // 段数不足
  assert.equal(util.isIpv4('1.2.3.4.5'), false)     // 段数过多
  assert.equal(util.isIpv4('a.b.c.d'), false)
  assert.equal(util.isIpv4(''), false)
  assert.equal(util.isIpv4(null), false)
  assert.equal(util.isIpv4(undefined), false)
})

test('isIpv4 对数字型输入按字符串形态判定（String() 归一的用意）', () => {
  // 数字 1 的字符串形态是 '1'，不是合法四段 → false（旧 store 版不包 String 也得到 false，
  // 但旧版传给 exec 的是数字，靠隐式转换；此处显式归一后行为一致且更明确）
  assert.equal(util.isIpv4(1), false)
  assert.equal(util.isIpv4(' 127.0.0.1 '), false) // 不做 trim，带空白即非法
})

// ── readBodyWithProgress ──
// 用假响应对象覆盖两条分支：有 body.getReader 的流式路径、无 body 的退回路径。
test('readBodyWithProgress 流式读取并按 content-length 报进度，最终拼回完整 Buffer', async () => {
  const chunks = [Buffer.from('hello '), Buffer.from('world')]
  let i = 0
  const fakeRes = {
    headers: { get: (k) => (k === 'content-length' ? '11' : null) },
    body: {
      getReader: () => ({
        read: async () => (i < chunks.length ? { done: false, value: chunks[i++] } : { done: true }),
      }),
    },
  }
  const seen = []
  const buf = await util.readBodyWithProgress(fakeRes, (received, total) => seen.push([received, total]))
  assert.equal(buf.toString('utf8'), 'hello world')
  assert.deepEqual(seen, [[6, 11], [11, 11]]) // 两块各报一次，total 恒为 11
})

test('readBodyWithProgress 无 body 流时退回一次性读取，total 缺失记 0', async () => {
  const fakeRes = {
    headers: { get: () => null },
    // 注意：不能返回 Buffer.from('abc').buffer —— Buffer 走共享池，底层 ArrayBuffer 的 byteLength 恒为 65536
    arrayBuffer: async () => Uint8Array.from([97, 98, 99]).buffer,
  }
  const seen = []
  const buf = await util.readBodyWithProgress(fakeRes, (received, total) => seen.push([received, total]))
  assert.equal(buf.length, 3)
  assert.deepEqual(seen, [[3, 0]]) // chunked 响应拿不到 length → total 0
})

// ── mapLimit ──
// 多模型余额刷新的并发取数靠它：结果必须按**原顺序**回填（合并阶段按下标对回模型），
// 并发度必须受控（打满会撞供应商限流）。
const tick = () => new Promise((r) => setTimeout(r, 0))

test('mapLimit 保持结果顺序，并发峰值不超过上限', async () => {
  const items = [1, 2, 3, 4, 5, 6, 7]
  let active = 0
  let peak = 0
  const out = await util.mapLimit(items, 3, async (n) => {
    active++
    peak = Math.max(peak, active)
    await tick()
    active--
    return n * 2
  })
  assert.deepEqual(out, [2, 4, 6, 8, 10, 12, 14])
  assert.equal(peak, 3) // 7 条任务、限 3：三条 worker 都会先各取一条
})

test('mapLimit 空数组直接返回空数组；limit 非法或大于条数时全部跑完', async () => {
  assert.deepEqual(await util.mapLimit([], 3, async () => 1), [])
  const two = await util.mapLimit(['a', 'b'], 99, async (x) => x + '!')
  assert.deepEqual(two, ['a!', 'b!'])
  // limit 传 0 / NaN / 负数都按 1 处理（至少跑一条，不会静默丢任务）
  assert.deepEqual(await util.mapLimit(['x', 'y'], 0, async (x) => x), ['x', 'y'])
})

test('mapLimit 单条任务抛错时整体拒绝（调用方需自行兜住每条）', async () => {
  await assert.rejects(
    util.mapLimit([1, 2], 2, async (n) => { if (n === 2) throw new Error('boom') }),
    /boom/,
  )
})

// ── serialQueue ──
test('serialQueue 同一时刻只跑一批，排队期间的提交合并成一轮补跑', async () => {
  const runs = []
  const gates = []
  const q = util.serialQueue(
    async (t) => { runs.push(t.slice()); await new Promise((r) => gates.push(r)) },
    (a, b) => { for (const x of b) if (a.indexOf(x) < 0) a.push(x) },
  )
  const p1 = q(['a'])
  await tick()
  assert.deepEqual(runs, [['a']]) // 第一轮已在跑
  const p2 = q(['b'])
  const p3 = q(['c'])
  assert.equal(runs.length, 1) // 第一批没结束，不会并行开第二批
  gates[0]()
  await p1
  await tick()
  assert.deepEqual(runs, [['a'], ['b', 'c']]) // 两次排队合并成一轮，且去重
  gates[1]()
  await Promise.all([p2, p3])
  assert.equal(runs.length, 2)
})

test('serialQueue 的 merge 可升级排队任务（force 只升不降），且提交方等到自己那轮跑完才 resolve', async () => {
  const runs = []
  const gates = []
  const q = util.serialQueue(
    async (t) => { runs.push(Object.assign({}, t)); await new Promise((r) => gates.push(r)) },
    (a, b) => { a.force = a.force || b.force },
  )
  const p1 = q({ force: false })
  await tick()
  const p2 = q({ force: false })
  const p3 = q({ force: true })
  let p2Done = false
  p2.then(() => { p2Done = true })
  gates[0]()
  await p1
  await tick()
  assert.equal(runs.length, 2)
  assert.deepEqual(runs[1], { force: true }) // 合并后 force 升级，不会漏掉用户点的那次强制刷新
  assert.equal(p2Done, false) // 补跑没结束前不能提前 settle，否则调用方会推旧值
  gates[1]()
  await Promise.all([p2, p3])
  assert.equal(p2Done, true)
})

test('serialQueue 首轮失败不阻塞后续任务', async () => {
  let n = 0
  const q = util.serialQueue(async () => { n++; if (n === 1) throw new Error('boom') }, () => {})
  await assert.rejects(q('first'), /boom/)
  await q('second')
  assert.equal(n, 2)
})

// ── decodeOutput / incompleteUtf8Tail ──
// 背景：旧实现「见到一个 U+FFFD 就把整段当 GBK」，窗口从汉字中间开始时会把**整段**中文
// 一起毁掉（实测 '中文测试ABC' 从第 4 字节切断 → '涓'）。这两条钉住修复后的口径。
test('decodeOutput：正常 UTF-8 原样返回，字符串 / 空值不抛', () => {
  assert.equal(util.decodeOutput(Buffer.from('中文测试ABC', 'utf8')), '中文测试ABC')
  assert.equal(util.decodeOutput('已经是字符串'), '已经是字符串')
  assert.equal(util.decodeOutput(null), '')
  assert.equal(util.decodeOutput(undefined), '')
  // 非 Buffer 的脏值走 String() 兜底，不抛
  assert.equal(util.decodeOutput(123), '123')
})

test('decodeOutput：窗口从汉字中间开始时，丢掉开头续字节后按 UTF-8 解（不是 GBK）', () => {
  const full = Buffer.from('中文测试ABC', 'utf8')
  // '中' 占 3 字节，从第 2 字节切：开头是 1 个续字节
  const cut = full.subarray(2, full.length)
  assert.equal(util.decodeOutput(cut), '文测试ABC')
  // 开头是 2 个续字节（切在 3 字节字符的最后 1 个字节之前）
  assert.equal(util.decodeOutput(full.subarray(1, full.length)), '文测试ABC')
})

test('decodeOutput：真正的 GBK 文本仍回退 GBK（不能把 Windows 自带命令弄坏）', () => {
  // '中文' 的 GBK 字节；按 UTF-8 解会失败，必须走回退
  assert.equal(util.decodeOutput(Buffer.from([0xd6, 0xd0, 0xce, 0xc4])), '中文')
})

test('decodeOutput：文本里本来就有 U+FFFD（有效 UTF-8）时原样保留，不被当成 GBK', () => {
  const text = '替换符\uFFFD结束'
  assert.equal(util.decodeOutput(Buffer.from(text, 'utf8')), text)
})

test('incompleteUtf8Tail：识别末尾被切断的 1–3 个字节，完整字符返回 0', () => {
  const full = Buffer.from('中文测试ABC', 'utf8')
  assert.equal(util.incompleteUtf8Tail(Buffer.from('ABC', 'utf8')), 0)
  assert.equal(util.incompleteUtf8Tail(Buffer.from('中', 'utf8')), 0) // 完整的 3 字节
  assert.equal(util.incompleteUtf8Tail(Buffer.from('中', 'utf8').subarray(0, 1)), 1)
  assert.equal(util.incompleteUtf8Tail(Buffer.from('中', 'utf8').subarray(0, 2)), 2)
  // 4 字节 emoji 只到了 2 个字节 → 2
  assert.equal(util.incompleteUtf8Tail(Buffer.from('😀', 'utf8').subarray(0, 2)), 2)
  assert.equal(util.incompleteUtf8Tail(Buffer.alloc(0)), 0)
  assert.equal(util.incompleteUtf8Tail(null), 0)
  // 配合使用：先切掉不完整尾部再解，得到完整字符（readLogChunk 的用法）
  const cut = full.subarray(0, 4) // 中 + 文的第 1 字节
  const tail = util.incompleteUtf8Tail(cut)
  assert.equal(tail, 1)
  assert.equal(util.decodeOutput(cut.subarray(0, cut.length - tail)), '中')
})

// ── abortSignalWithTimeout：单源超时 + 外部取消合并 ──
// 下载链路用它把「这个源等太久就放弃」与「用户点了取消立刻停」合成一个 signal。
// 两个中止源都要真的能触发，cleanup 之后不能再被它们影响（否则已结束的下载还会被误 abort）。

test('abortSignalWithTimeout：超时到点 abort', async () => {
  const { signal, cleanup } = util.abortSignalWithTimeout(10, null)
  assert.equal(signal.aborted, false)
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(signal.aborted, true)
  cleanup()
})

test('abortSignalWithTimeout：外部 signal abort 时跟着 abort', () => {
  const ext = new AbortController()
  const { signal, cleanup } = util.abortSignalWithTimeout(1000, ext.signal)
  assert.equal(signal.aborted, false)
  ext.abort()
  assert.equal(signal.aborted, true)
  cleanup()
})

test('abortSignalWithTimeout：外部已 abort 时立即 abort', () => {
  const ext = new AbortController()
  ext.abort()
  const { signal, cleanup } = util.abortSignalWithTimeout(1000, ext.signal)
  assert.equal(signal.aborted, true)
  cleanup()
})

test('abortSignalWithTimeout：cleanup 后不再受外部取消影响', () => {
  const ext = new AbortController()
  const { signal, cleanup } = util.abortSignalWithTimeout(1000, ext.signal)
  cleanup()
  ext.abort()
  assert.equal(signal.aborted, false)
})

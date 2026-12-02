/*
 * log.js 的回归测试（node --test，零依赖）。
 *
 * 这里测的是本轮新增的两条「日志自我管理」能力，都是纯逻辑、不依赖 Electron 窗口：
 *   1. 体积超限后的**轮转**（改成 .1 再重建主文件，而不是截断只留末尾）
 *   2. 同一键的**重复抑制**（窗口内只写首条，窗口过后补一行重复计数）
 *
 * ⚠️ 为什么必须用 loadLog() 反复重建模块，而不是顶部 require 一次：
 *    log.js 在模块加载时读一次落盘开关（debugLogOn）并把 bytesWritten / suppressed
 *    存成模块级状态，data-dir 也会缓存首次算出的目录。要测「换一个空临时目录」
 *    「让计数从 0 开始」「切换开关后再看」，只能清掉 require.cache 重新加载。
 *
 * ⚠️ 只用临时目录，绝不碰真实插件数据目录：loadLog(dir) 把 utools.getPath 指到本次
 *    mkdtemp 出来的目录（日志落在其 logs/ 子目录下）。
 *
 * v1.19.0 起（uTools 审核 1.18.0 建议整改）本文件还钉两件事：
 *   3. 日志**不再落 %TEMP%**，而是插件数据目录下的 logs/whale-debug.log
 *   4. 正式安装版**默认不落盘**，开关是配置项 debugLogOn；开发版恒开
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'

// 本文件要按用例清 require.cache 重载 log.js（见 loadLog），故保留自己的 require：
// helpers/lib.mjs 不做热重载，且 log.js 的轮转 / 折叠状态是模块级变量，必须重新求值
const require = createRequire(import.meta.url)
const LOG_PATH = require.resolve('../public/preload/lib/log.js')

// ── utools 桩 ──
// v1.19.0 起日志落在「插件本地数据目录/logs/」（data-dir → utools.getPath('userData')），
// 不再用 %TEMP%；落盘开关读 dbStorage 的 whale:config.debugLogOn（isDev() 为真时恒开）。
// 所以桩要三样：getPath（目录）、dbStorage（开关）、isDev（开发态恒开）。
let tmpDir = ''
const db = new Map()
let devMode = true
globalThis.utools = {
  isDev: () => devMode,
  getPath: () => tmpDir,
  dbStorage: {
    getItem: (k) => (db.has(k) ? db.get(k) : null),
    setItem: (k, v) => { db.set(k, v) },
    removeItem: (k) => { db.delete(k) },
  },
}

let dirs = []
// 造一个干净的临时目录当「%TEMP%」，返回它的路径
function mkTmp() {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-log-'))
  // 日志子目录预先建好：部分用例要在「加载模块之前」往日志里写脏数据/大文件，
  // 而真正建目录发生在 log.js 首次写盘时（模块加载期的清理已经读文件了）
  fs.mkdirSync(path.join(tmpDir, 'logs'), { recursive: true })
  dirs.push(tmpDir)
  return tmpDir
}
function cleanup() {
  for (const d of dirs) { try { fs.rmSync(d, { recursive: true, force: true }) } catch (_) {} }
  dirs = []
}
// 清缓存后重新加载 log.js：让 LOG_FILE / bytesWritten / suppressed 全部回到初始态
function loadLog(dir) {
  tmpDir = dir
  // data-dir 也会缓存首次算出的目录，必须跟 log 一起重载，否则用例之间会串目录
  for (const k of Object.keys(require.cache)) {
    if (/public[\\/]preload[\\/]lib[\\/](log|data-dir)\.js$/.test(k)) delete require.cache[k]
  }
  return require(LOG_PATH)
}
// 日志实际落在 <数据目录>/logs/whale-debug.log
function logPath(dir) { return path.join(dir, 'logs', 'whale-debug.log') }
function readLog(dir) { try { return fs.readFileSync(logPath(dir), 'utf8') } catch (_) { return '' } }

test.after(() => cleanup())

// ── 1. 基础：写日志落到临时目录、格式带时间戳与级别 ──
test('log / logErr 把行写入 temp 下的 whale-debug.log', () => {
  const dir = mkTmp()
  const { log, logErr } = loadLog(dir)
  log('hello', 42)
  logErr('boom', { code: 'E1' })
  const txt = readLog(dir)
  assert.match(txt, /\[LOG\] hello 42/)
  assert.match(txt, /\[ERR\] boom/)
  // stringify 对非字符串走 JSON.stringify，对象要被序列化进去
  assert.match(txt, /"code":"E1"/)
  // 每条独立成行
  assert.equal(txt.trimEnd().split('\n').length, 2)
})

// ── 2. stringify 对 Error 取 stack、对循环引用兜底 ──
test('stringify 对 Error 展开 stack，循环引用不抛', () => {
  const dir = mkTmp()
  const { logErr } = loadLog(dir)
  logErr(new Error('inner-fail'))
  const circular = {}
  circular.self = circular
  logErr('bad', circular) // JSON.stringify 会抛 → 必须回落到 String()
  const txt = readLog(dir)
  assert.match(txt, /inner-fail/)
  assert.match(txt, /\[object Object\]/)
})

// ── 3. 重复抑制：同键在窗口内只落首条 ──
test('同一键在抑制窗口内只写首条，控制台不受影响', () => {
  const dir = mkTmp()
  const { logErr } = loadLog(dir)
  // 连续 30 次同一错误：行数必须是 1（其余被折叠）
  for (let i = 0; i < 30; i++) logErr('[whale][ipc] 推送失败')
  const txt = readLog(dir)
  const hits = txt.split('\n').filter((l) => l.includes('推送失败'))
  assert.equal(hits.length, 1, '窗口内同键应只落一行，实际 ' + hits.length)
})

// ── 4. 抑制键的归一化：数字 / 时间戳不同也算同一键 ──
test('消息里的数字与时间戳被归一化，不同耗秒数仍是同一键', () => {
  const dir = mkTmp()
  const { logErr } = loadLog(dir)
  // 模拟「同一处失败但耗时不同」：若不归一化，30 条会被当成 30 个不同键，抑制失效
  for (let i = 0; i < 30; i++) logErr('[whale][net] 请求超时 duration_ms=' + i)
  const txt = readLog(dir)
  const hits = txt.split('\n').filter((l) => l.includes('请求超时'))
  assert.equal(hits.length, 1, '归一化后应折叠成 1 行，实际 ' + hits.length)
})

// ── 5. level 参与键：同消息既 LOG 又 ERR 不得互相折叠 ──
test('键含 level：同一条消息的 LOG 与 ERR 不折叠', () => {
  const dir = mkTmp()
  const { log, logErr } = loadLog(dir)
  log('same message')
  logErr('same message')
  const txt = readLog(dir)
  assert.match(txt, /\[LOG\] same message/)
  assert.match(txt, /\[ERR\] same message/)
})

// ── 6. 轮转：主文件超限后改名成 .1，主文件只留轮转头 ──
// 触发条件：写在超限文件之后（append 使 bytesWritten 超 MAX_BYTES），
// 故 .1 里是「旧内容 + 触发那一行」—— 断言只钉「旧内容整份还在」，不钉精确字节数
test('体积超限时轮转成 .1，主文件重建为轮转头', () => {
  const dir = mkTmp()
  const p = logPath(dir)
  const OLD = 'x'.repeat(1024 * 1024 + 10)
  fs.writeFileSync(p, OLD)
  const { log } = loadLog(dir)
  log('trigger-rotate')
  // 主文件被重建：只剩轮转头（不应再有那一大堆 x）
  const main = readLog(dir)
  assert.ok(main.includes('已轮转'), '主文件首行应是轮转头')
  assert.ok(!main.includes('xxxx'), '主文件不应残留旧内容')
  // 历史落在 .1 里，旧内容整份保留（这是轮转相对截断的核心价值）
  const prev = fs.readFileSync(p + '.1', 'utf8')
  assert.ok(prev.startsWith(OLD), '.1 应完整保留旧内容')
})

// ── 7. 轮转可重复：第二次轮转覆盖旧的 .1（Windows 下 rename 到已存在目标会失败）──
test('连续两次轮转不报错，.1 被新历史覆盖', () => {
  const dir = mkTmp()
  const p = logPath(dir)
  // 第一次：造大文件后触发
  fs.writeFileSync(p, 'A'.repeat(1024 * 1024 + 10))
  let mod = loadLog(dir)
  mod.log('first')
  assert.ok(fs.readFileSync(p + '.1', 'utf8').startsWith('A'))
  // 第二次：重新加载模块让 bytesWritten 从磁盘实际值重算（否则计数已被第一次轮转重置，
  // 再写一行不会超限、根本不触发轮转），再造大文件触发，.1 应被第二次的历史覆盖
  fs.writeFileSync(p, 'B'.repeat(1024 * 1024 + 10))
  mod = loadLog(dir)
  mod.log('second')
  const prev = fs.readFileSync(p + '.1', 'utf8')
  assert.ok(prev.startsWith('B'), '.1 应被新历史覆盖，实际开头：' + prev.slice(0, 8))
  assert.ok(!prev.startsWith('A'))
})

// ── 8. 未超限不轮转：不该出现 .1 ──
test('未超限时不做轮转，不产生 .1 文件', () => {
  const dir = mkTmp()
  const { log } = loadLog(dir)
  for (let i = 0; i < 50; i++) log('line ' + i)
  assert.equal(fs.existsSync(logPath(dir) + '.1'), false)
})

// ── 9. 启动清理：陈旧日志（mtime 超 KEEP_DAYS）被清空 ──
test('模块加载时清空超过 7 天的陈旧日志', () => {
  const dir = mkTmp()
  const p = logPath(dir)
  fs.writeFileSync(p, 'old stuff\n')
  // 把 mtime 推到 8 天前
  const old = new Date(Date.now() - 8 * 24 * 3600 * 1000)
  fs.utimesSync(p, old, old)
  loadLog(dir)
  assert.equal(readLog(dir), '', '陈旧日志应被清空')
})

// ── 10. 启动清理的反向：未过期不清 ──
test('模块加载时不清空未过期的日志', () => {
  const dir = mkTmp()
  const p = logPath(dir)
  fs.writeFileSync(p, 'recent stuff\n')
  loadLog(dir)
  assert.match(readLog(dir), /recent stuff/)
})

// ── 11. sanitize：敏感凭据落盘前被掩码 ──
//
// ⚠️ 为什么单独的 sanitize 用例必须挑**几种不同形态**而不是只测一个 sk-：
//    掩码规则是逐条正则，任何一条写错（漏了长度下限 / 分隔符集合不全 / 大小写没覆盖）
//    都只在对应形态上暴露。日志是用户会主动贴给我们取证的东西，漏一个 token 就是真泄露。
test('sanitize：sk- / gh_ / npm_ / Bearer / 键值对五类凭据都被掩码', () => {
  const { sanitize } = loadLog(mkTmp())
  assert.equal(sanitize('key=sk-abcdefghijklmn'), 'key=sk-***')
  assert.equal(sanitize('ghp_0123456789abcdefghij'), 'gh*_***')
  // ⚠️ 结果是 `token ***` 而不是 `token npm_***`：键值对规则比 `npm_` 规则更宽，先把整段值吃掉了。
  //    掩码以**更宽的规则**为准——能到达终点的前提下，掩码覆盖得越多越安全（log.js 的 write() 里
  //    注释也记了同一结论）。这里断言最终形态，别改回 `npm_***`。
  assert.equal(sanitize('token npm_0123456789abcdefghij'), 'token ***')
  // 同理：键值对规则把 `Bearer` 当成值的第一段也掩掉了 —— 连着 `Bearer` 一起变 `*** ***`。
  //    纯 `Bearer xxx` 的形态由下面独立一条覆盖，用来单独验证 Bearer 规则本身生效。
  assert.equal(sanitize('Authorization: Bearer eyJhbGciOiJIUzI1NiJ9'), 'Authorization: *** ***')
  assert.equal(sanitize('Bearer eyJhbGciOiJIUzI1NiJ9'), 'Bearer ***')
  // 键值对形态（含不同分隔符与大小写）
  assert.equal(sanitize('apikey: secretvalue123'), 'apikey: ***')
  assert.equal(sanitize('PASSWORD="hunter2"'), 'PASSWORD="***')
  assert.equal(sanitize('token=abcdef'), 'token=***')
})

test('sanitize：长度不够的短串不误伤（宁可漏杀不可错杀）', () => {
  const { sanitize } = loadLog(mkTmp())
  // `sk-` 后不足 8 位：是普通词或版本号，不该被吃掉
  assert.equal(sanitize('sk-short'), 'sk-short')
  // `npm_` 后不足 16 位同理
  assert.equal(sanitize('npm_abc'), 'npm_abc')
})

// ⚠️ 为什么这组用例存在（2026-11-29 审计补漏）：
//    上一组覆盖的是 sk- / gh_ / npm_ / Bearer / 通用键值对五类。审计时用覆盖脚本逐形态
//    试了 18 种输入，发现 SMTP 授权码键（mailPass）、通用 secret / authCode 键、以及
//    dsh 认证 Cookie（dsh-auth-<nonce>=v1.<p>.<s>）全都不在掩码白名单里，能原样落盘。
//    日志是用户会主动贴出来取证的东西（log.js 头注释），这几类一旦随错误消息进日志就是
//    真泄露 —— SMTP 授权码等同密码、dsh-auth cookie 是会话凭据。
//    掩码规则走的是与上面完全一致的「固定键名 + 分隔符」白名单思路：
//      · mailPass / authCode / secret 并入键值对规则；
//      · dsh-auth-* 单独成行，因为它的值形态是 `v1.<payload>.<sig>`，不是 `key=value`，
//        键值对规则匹配不到；锚点取 cookie 名 + `=v1.` 前缀（见 log.js 注释），
//        不靠 nonce 长度 —— nonce 长短不一，靠长度必漏短的。
test('sanitize：mailPass / authCode / secret 键值对（2026-11-29 审计补漏）', () => {
  const { sanitize } = loadLog(mkTmp())
  assert.equal(sanitize('mailPass=myAuthCode123'), 'mailPass=***')
  assert.equal(sanitize('authCode=1234567890abcdef'), 'authCode=***')
  assert.equal(sanitize('secret=abcdef1234567890'), 'secret=***')
  // 无值 / 空串不该被掩成 ***（固定键名 + 值才算数）
  assert.equal(sanitize('mailPass='), 'mailPass=')
  assert.equal(sanitize('authCode='), 'authCode=')
  // 非凭据的 mailHost / 前缀类似的正常词不应误伤
  assert.equal(sanitize('mailHost=smtp.example.com'), 'mailHost=smtp.example.com')
})

test('sanitize：dsh 认证 Cookie `dsh-auth-*=v1.*` 被整段掩码（2026-11-29 审计补漏）', () => {
  const { sanitize } = loadLog(mkTmp())
  // 短 / 长 nonce 都能掩（锚点是 =v1. 前缀，不靠 nonce 长度）
  assert.equal(sanitize('dsh-auth-9f8e7d6c=v1.eyJhIjoxfQ.sig'), 'dsh-auth-***')
  assert.equal(sanitize('dsh-auth-abcdef123456=v1.eyJhbGciOiJIUzI1NiJ9.sig'), 'dsh-auth-***')
  // 出现在 Set-Cookie / Cookie 头里（前后有 ; 或冒号）同样命中
  assert.equal(sanitize('Set-Cookie: dsh-auth-abc=v1.x.y; HttpOnly'), 'Set-Cookie: dsh-auth-***; HttpOnly')
  assert.equal(sanitize('Cookie: dsh-auth-xf3=v1.abc.def; other=1'), 'Cookie: dsh-auth-***; other=1')
  // 不是 dsh cookie 的普通 cookie 头不被这条规则吃掉（值不是 v1. 开头）
  assert.equal(sanitize('Set-Cookie: session=abc123; Path=/'), 'Set-Cookie: session=abc123; Path=/')
})

// ── 12. sanitize：控制字符剔除（防日志注入）──
//
// ⚠️ 一条消息里夹 `\n` 会把单条日志伪造成多行 —— 读日志时无法分辨哪行是插件真写的。
//    这是「日志注入」：一个能控制输入的人（如插件名带换行）就能往日志里塞假行。
//    控制字符必须**在写入前**被替换成空格，且不影响正常的多字节字符。
test('sanitize：换行 / 回车 / 制表等控制字符被替换成空格（防伪造成多行）', () => {
  const { sanitize } = loadLog(mkTmp())
  assert.equal(sanitize('a\nb'), 'a b')
  assert.equal(sanitize('a\r\nb'), 'a  b')
  assert.equal(sanitize('a\tb'), 'a b')
  // 0x7f（DEL）同样在剔除范围
  assert.equal(sanitize('a\u007fb'), 'a b')
  // 中文字符是多字节，码点远大于 0x1f，必须原样保留（别把「剔除控制字符」写成了「只留 ASCII」）
  assert.equal(sanitize('中文消息'), '中文消息')
})

test('sanitize：正常文本与非字符串输入原样返回', () => {
  const { sanitize } = loadLog(mkTmp())
  assert.equal(sanitize('普通日志 without secrets'), '普通日志 without secrets')
  // 空串与 null / undefined 直接返回，不该变成 'null' / 'undefined' 字符串
  assert.equal(sanitize(''), '')
  assert.equal(sanitize(null), null)
  assert.equal(sanitize(undefined), undefined)
})

// ── 13. sanitize 与落盘链路的串接：写进去的就已经是脱敏后的 ──
//
// ⚠️ 单测 sanitize 通过 ≠ 落盘就脱敏了 —— 顺序若被改回「先落盘后 sanitize」，
//    单测全绿但日志里照样是明文。这里从**磁盘文件**回读，钉死端到端效果。
test('端到端：log() 落盘的凭据已被掩码，磁盘上看不到明文', () => {
  const dir = mkTmp()
  const { log } = loadLog(dir)
  // 注意这条命中的是**键值对规则**（token=… 会把整段值吃掉，包括 sk- 前缀）——
  // 多条规则都可能命中，掩码结果以更宽的那条为准，这里只钉「明文没了」这个结果
  log('调用失败，token=sk-abcdefghijklmn 请检查')
  const txt = readLog(dir)
  assert.match(txt, /token=\*\*\*/)
  assert.doesNotMatch(txt, /sk-abcdefghijklmn/, '磁盘上不能留明文 token')
  // 单独出现（非键值对形态）时也要被 sk- 规则吃掉，不能只靠键值对兜底
  log('裸 token 形式 sk-abcdefghijklmn 出现')
  assert.doesNotMatch(readLog(dir), /sk-abcdefghijklmn/, '裸形态的 sk- 也必须被掩码')
})

// ── 14. 时间戳钟面：本地时间 + 显式偏移 ──
//
// ⚠️ 为什么这条值得钉住：原先直接写 `new Date().toISOString()`，落的是 **UTC 钟面**。
//    用户对着自己的挂钟读日志会差一个时区（东八区凌晨 02:16 的操作记成「前一天 18:16」），
//    取证时就会把「刚刚发生的」当成「昨晚发生的」，甚至误判某条路径压根没跑过。
//    改成 ISO 8601 的「本地钟面 + 偏移」：既能直接对挂钟，也仍能精确还原瞬间。
test('stamp：本地钟面 + 显式偏移，且能还原成同一瞬间', () => {
  const { stamp } = loadLog(mkTmp())
  const ms = Date.UTC(2026, 9, 30, 18, 16, 21, 123)
  const s = stamp(ms)
  assert.match(s, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}[+-]\d{2}:\d{2}$/)
  assert.equal(Date.parse(s), ms, '钟面 + 偏移必须能算回原瞬间')
  // 钟面的小时必须是本机的，不是 UTC 的（UTC 时区下偏移正好是 +00:00，用例照样成立）
  assert.equal(Number(s.slice(11, 13)), new Date(ms).getHours())
})

test('端到端：落盘行的时间戳不再只用 UTC 钟面', () => {
  const dir = mkTmp()
  const { log } = loadLog(dir)
  log('钟面检查')
  const m = readLog(dir).match(/^\[([^\]]+)\]/)
  assert.ok(m, '首行应以 [时间戳] 开头')
  assert.doesNotMatch(m[1], /Z$/, '纯 UTC 钟面不许再回到落盘格式里')
  assert.ok(Math.abs(Date.parse(m[1]) - Date.now()) < 5000, '时间戳对应的瞬间就是刚才')
})

// ── 15. 落盘位置与开关（v1.19.0 审核建议整改）──
// 正式安装版默认不落盘；日志落在插件数据目录的 logs/ 而不是 %TEMP%
test('正式版默认不落盘：没开 debugLogOn 时一行都不写', () => {
  devMode = false
  db.clear()
  try {
    const dir = mkTmp()
    const { log, logErr, shouldPersist } = loadLog(dir)
    assert.equal(shouldPersist(), false, '正式版且未开启时不许落盘')
    log('不该出现')
    logErr('也不该出现')
    assert.equal(readLog(dir), '', '关闭状态下日志文件应保持为空/不存在')
  } finally {
    devMode = true
  }
})

test('正式版打开 debugLogOn 后立即落盘（不必重启插件）', () => {
  devMode = false
  try {
    const dir = mkTmp()
    db.set('whale:config', { debugLogOn: true })
    const { log } = loadLog(dir)
    log('打开开关后的第一行')
    assert.match(readLog(dir), /打开开关后的第一行/)
  } finally {
    devMode = true
    db.clear()
  }
})

test('setPersist 立即切换开关：开→写、关→不写', () => {
  devMode = false
  try {
    const dir = mkTmp()
    db.clear()
    const mod = loadLog(dir)
    mod.setPersist(true)
    mod.log('first-on')
    assert.match(readLog(dir), /first-on/)
    mod.setPersist(false)
    mod.log('after-off')
    assert.doesNotMatch(readLog(dir), /after-off/, '关掉后不该再写')
  } finally {
    devMode = true
    db.clear()
  }
})

test('logPath 指向插件数据目录下的 logs/，不再是 %TEMP%', () => {
  const dir = mkTmp()
  const { logPath: p } = loadLog(dir)
  assert.equal(path.dirname(p()), path.join(dir, 'logs'))
  assert.equal(path.basename(p()), 'whale-debug.log')
})

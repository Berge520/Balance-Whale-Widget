/*
 * dsh 崩溃自动重启的判定（node --test）
 *
 * 为什么单测这一条：shouldAutoRestart 决定「进程异常退出后要不要自动拉起」。判据错一条，
 * 要么用户点了「结束」dsh 又自己起来（关不掉），要么真崩溃了却不重启（保护失效）。
 * 判定是纯函数，直接喂 state 快照 + 退出信息即可，不依赖真实子进程 / 定时器 / UAC。
 *
 * 这里只钉「判定」；退避调度与计数累加在 dsh.js 的 exit 路径里，靠 shouldAutoRestart
 * 的入参契约（autoRestart / stopping / quitting / busy / restartWatching / crashRetries）
 * 间接保证 —— 每个仲裁点都在下面有对应用例。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadLib, utoolsTempStub } from './helpers/lib.mjs'

// 日志隔离：log.js 在模块加载时取 getPath('temp')，用独占临时目录，别写进用户真实 %TEMP%
const { stub, cleanup } = utoolsTempStub()
globalThis.utools = stub
test.after(() => cleanup())

const { shouldAutoRestart, createCrashGuard, __crashConfig } = loadLib('dsh-crash')

// 造一个守卫：假 state + 记录 start 调用 + 极短退避（1ms），不动真实定时器时长
function makeGuard(over = {}) {
  const state = { child: null, stopping: false, busy: '', error: '', startedAt: Date.now(), ...over }
  const started = []
  const logs = []
  const g = createCrashGuard({
    getState: () => state,
    start: (o) => started.push(o),
    pushLog: (s) => logs.push(s),
    logErr: () => {},
    isRestarting: () => false,
  }, [1, 1, 1])
  return { g, state, started, logs }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// 基准 state：开关开、空闲、无退出意图、未达上限。各用例只覆盖要测的那一位。
const BASE = {
  autoRestart: true,
  stopping: false,
  quitting: false,
  busy: '',
  restartWatching: false,
  crashRetries: 0,
  startedAt: 1000,
  now: 1000,
}
const CRASH = { code: 1, logTail: 'some error' }
const yes = (s, e) => shouldAutoRestart({ ...BASE, ...s }, { ...CRASH, ...e }).restart
const why = (s, e) => shouldAutoRestart({ ...BASE, ...s }, { ...CRASH, ...e }).why

test('参数表：最多 3 次、退避 1/2/4s、稳定运行 60s 后清零', () => {
  const c = __crashConfig()
  assert.equal(c.max, 3)
  assert.deepEqual(c.backoff, [1000, 2000, 4000])
  assert.equal(c.resetMs, 60000)
})

test('开关关闭 → 永不重启', () => {
  assert.equal(yes({ autoRestart: false }), false)
  assert.equal(why({ autoRestart: false }), '开关关闭')
})

test('用户主动结束（stopping）→ 不重启（否则关不掉）', () => {
  assert.equal(yes({ stopping: true }), false)
  assert.equal(why({ stopping: true }), '用户主动结束')
})

test('插件退出流程（quitting）→ 不重启', () => {
  assert.equal(yes({ quitting: true }), false)
  assert.equal(why({ quitting: true }), '插件退出流程')
})

test('正在更新（busy）→ 不重启', () => {
  assert.equal(yes({ busy: 'update' }), false)
  assert.equal(why({ busy: 'update' }), '正在更新')
})

test('重启/更新等待中（restartWatching）→ 不重启（避免重复补启）', () => {
  assert.equal(yes({ restartWatching: true }), false)
  assert.equal(why({ restartWatching: true }), '重启/更新等待中')
})

test('正常退出 code=0 / 无 code → 不重启', () => {
  assert.equal(yes({}, { code: 0 }), false)
  assert.equal(why({}, { code: 0 }), '正常退出')
  assert.equal(yes({}, { code: null }), false)
})

test('异常退出 code≠0 → 重启', () => {
  assert.equal(yes({}), true)
  assert.equal(why({}), '异常退出')
  assert.equal(yes({}, { code: 'SIGTERM' }), true)
})

test('端口占用等配置错误 → 不重启（重启无效，已有报错）', () => {
  assert.equal(yes({}, { logTail: 'Error: listen EADDRINUSE 127.0.0.1:3080' }), false)
  assert.equal(why({}, { logTail: 'address already in use' }), '端口占用（配置错误，重启无效）')
  assert.equal(yes({}, { logTail: '端口 3080 已被占用' }), false)
})

test('连续崩溃达上限（3 次）→ 不再重启', () => {
  assert.equal(yes({ crashRetries: 0 }), true)
  assert.equal(yes({ crashRetries: 1 }), true)
  assert.equal(yes({ crashRetries: 2 }), true)
  assert.equal(yes({ crashRetries: 3 }), false)
  assert.equal(why({ crashRetries: 3 }), '已达重试上限')
})

test('stable-run 逻辑：判据本身不依赖 now/startedAt，窗口清零由 exit 路径负责', () => {
  // shouldAutoRestart 只读 crashRetries；「跑够 60s 后清零计数」发生在调用它之前。
  // 这里钉住：清零后（crashRetries=0）即使 now 很大也能重启，且不受 startedAt 影响。
  assert.equal(yes({ crashRetries: 0, startedAt: 0, now: 999999999 }), true)
})

test('多判据叠加：任意一条否决优先于「异常退出」', () => {
  // 用户结束 + 异常码：不重启（结束意图最高优先）
  assert.equal(yes({ stopping: true }, { code: 1 }), false)
  // 已到上限 + 端口占用：不重启
  assert.equal(yes({ crashRetries: 3 }, { code: 1 }), false)
})

// ── guard（createCrashGuard）：计数 / 退避调度 / 仲裁在真实流程里生效 ──

test('guard：开关默认关，异常退出不重启', async () => {
  const { g, started } = makeGuard()
  const v = g.onExit({ code: 1, logTail: 'boom', wasStopping: false, ranMs: 0 })
  assert.equal(v.restart, false)
  await wait(5)
  assert.equal(started.length, 0)
})

test('guard：开开关后异常退出 → 退避后调 start({fromCrash:true})', async () => {
  const { g, started } = makeGuard()
  g.configure(true)
  const v = g.onExit({ code: 1, logTail: 'boom', wasStopping: false, ranMs: 0 })
  assert.equal(v.restart, true)
  await wait(10)
  assert.deepEqual(started, [{ fromCrash: true }], '退避到点后应以 fromCrash 启动（保留计数）')
})

test('guard：连续 3 次重启，第 4 次停止并写 error', () => {
  const { g, state } = makeGuard()
  g.configure(true)
  assert.equal(g.onExit({ code: 1, logTail: 'e', wasStopping: false }).restart, true) // 1
  g.onStart(true) // 模拟崩溃重启落地（不清计数）
  assert.equal(g.onExit({ code: 1, logTail: 'e', wasStopping: false }).restart, true) // 2
  g.onStart(true)
  assert.equal(g.onExit({ code: 1, logTail: 'e', wasStopping: false }).restart, true) // 3
  g.onStart(true)
  const v4 = g.onExit({ code: 1, logTail: 'e', wasStopping: false }) // 4 → 停
  assert.equal(v4.restart, false)
  assert.equal(v4.why, '已达重试上限')
  assert.match(state.error, /连续崩溃 3 次/)
})

test('guard：手动 start 清零计数，重新获得 3 次机会', () => {
  const { g } = makeGuard()
  g.configure(true)
  g.onExit({ code: 1, logTail: 'e', wasStopping: false }) // 计数 1
  g.onStart(false) // 手动启动 → 清零
  const v = g.onExit({ code: 1, logTail: 'e', wasStopping: false })
  assert.equal(v.restart, true, '清零后应还能重启')
})

test('guard：稳定运行超窗口后崩溃 → 计数清零', () => {
  const { g } = makeGuard()
  g.configure(true)
  // 先用掉 3 次额度
  for (let i = 0; i < 3; i++) { g.onExit({ code: 1, logTail: 'e', wasStopping: false }); g.onStart(true) }
  assert.equal(g.onExit({ code: 1, logTail: 'e', wasStopping: false }).restart, false, '已满')
  // 跑够 60s 后：onExit 内部先清零再判 → 又能重启
  const v = g.onExit({ code: 1, logTail: 'e', wasStopping: false, ranMs: 61000 })
  assert.equal(v.restart, true)
})

test('guard：用户结束的退出（wasStopping）不重启', async () => {
  const { g, started } = makeGuard()
  g.configure(true)
  const v = g.onExit({ code: 1, logTail: 'e', wasStopping: true })
  assert.equal(v.restart, false)
  assert.equal(v.why, '用户主动结束')
  await wait(5)
  assert.equal(started.length, 0)
})

test('guard：onQuit 后再崩溃不重启；cancel 取消在飞的调度', async () => {
  const { g, started } = makeGuard()
  g.configure(true)
  g.onExit({ code: 1, logTail: 'e', wasStopping: false }) // 排了一次
  g.cancel() // 用户结束取消
  await wait(10)
  assert.equal(started.length, 0, 'cancel 后不应启动')
  g.onQuit() // 插件退出
  const v = g.onExit({ code: 1, logTail: 'e', wasStopping: false })
  assert.equal(v.restart, false)
  assert.equal(v.why, '插件退出流程')
})

test('guard：关开关会取消在飞的调度并清零计数', async () => {
  const { g, started } = makeGuard()
  g.configure(true)
  g.onExit({ code: 1, logTail: 'e', wasStopping: false }) // 排了一次
  g.configure(false)
  await wait(10)
  assert.equal(started.length, 0, '关开关后不应启动')
})

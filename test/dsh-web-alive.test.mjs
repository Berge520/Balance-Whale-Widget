/*
 * dsh-web.js 的 alive()：端口探活（node --test）
 *
 * 为什么单测这一条：它是「dsh 一直显示启动中」修复里新增的第三条就绪证据 ——
 * 只有它真正能分辨「服务已 listen」与「端口还没起来」，写坏了不会报错，
 * 只会让界面重新回到永远「启动中…」。所以三种结局都要钉：
 * 有服务应答 → true；端口没人听 → false；服务卡住不回 → 超时 false（不能 hang）。
 *
 * 用真实的本地 http server，不打桩：探活本身就是「真的连一下」，mock 掉就失去意义。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import os from 'node:os'
import fs from 'node:fs'
import path from 'node:path'
import { loadLib } from './helpers/lib.mjs'

// ── 日志目录隔离（2026-11-29）：log.js 模块加载时取 getPath('temp') 当落盘位，
//    旧写法写进用户真实 %TEMP%\whale-debug.log。每文件独占 mkdtemp 目录并清理。──
const LOG_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'whale-log-webalive-'))
test.after(() => { try { fs.rmSync(LOG_DIR, { recursive: true, force: true }) } catch (_) {} })

// ── utools 桩：只为了让 log.js 能定位日志目录（dsh-web 顶层 require 它）──
globalThis.utools = {
  getPath: () => LOG_DIR,
  dbStorage: { getItem: () => null, setItem: () => {}, removeItem: () => {} },
}

const dshWeb = loadLib('dsh-web')
const { alive, looksLikeDshWeb, probeDshWeb } = dshWeb

// 起一个只回 401 的最小服务：401 是 dsh 未带 token 时的真实响应，也证明「任意状态码都算活」
function listen(handler) {
  return new Promise((resolve) => {
    const srv = http.createServer(handler)
    srv.listen(0, '127.0.0.1', () => resolve({ srv, port: srv.address().port }))
  })
}

test('服务能应答（401）→ 视为已就绪', async () => {
  const { srv, port } = await listen((req, res) => { res.statusCode = 401; res.end('unauthorized') })
  try {
    assert.equal(await alive('127.0.0.1', port, 800), true)
  } finally {
    srv.close()
  }
})

test('303 跳转也算活：不跟随跳转，只看「有人应答」', async () => {
  const { srv, port } = await listen((req, res) => { res.statusCode = 303; res.setHeader('Location', '/x'); res.end() })
  try {
    assert.equal(await alive('127.0.0.1', port, 800), true)
  } finally {
    srv.close()
  }
})

test('端口没人监听 → false（服务还没起来，不能误判就绪）', async () => {
  const { srv, port } = await listen(() => {})
  await new Promise((r) => srv.close(r)) // 拿到端口号后立刻关掉，制造「空端口」
  assert.equal(await alive('127.0.0.1', port, 500), false)
})

test('服务接了连接却不响应 → 超时返回 false，不能把轮询挂住', async () => {
  const { srv, port } = await listen(() => { /* 故意不回包 */ })
  try {
    const t = Date.now()
    assert.equal(await alive('127.0.0.1', port, 300), false)
    assert.ok(Date.now() - t < 3000, '超时上限必须生效')
  } finally {
    srv.close()
  }
})

// ──────────────────────────────────────────────
// 「打开 Web UI」注入的 Cookie 必须来自**页面地址**，不能来自 /connect
//   （2026-11-11 用户报 「dsh web authentication required; reopen the URL printed by dsh web.」）
// 源码判据（dsh-client-connection/lib/index.js）：
//   · authenticate() 认 v1 或 v2，但 isAuthenticated() 只判 === COOKIE_PAYLOAD_VERSION(=1)
//   · admit() 先 isAuthenticated(v1)、不过才 authenticateApi(v2)；页面 index 走 authorizeIndex()
//     → isAuthenticated(v1)，不过就 writeUnauthorized() 吐上面那句原文
//   · 两条 cookie **同名**（dsh-auth-<authority>），浏览器里只能留一条 → 注 v2 就把页面打成 401
// 这条用例用一个「只有 / 发 cookie、/connect 不发」的假 dsh 钉住取数路径：走错就是 401 那句话。
test('注入的 Cookie 取自页面地址（/?token=…），不是 /connect', async () => {
  const hit = []
  const { srv, port } = await listen((req, res) => {
    hit.push(req.url)
    if (req.url.startsWith('/?')) {
      res.statusCode = 303
      res.setHeader('Location', './')
      res.setHeader('Set-Cookie', 'dsh-auth-test=v1.eyJ2ZXJzaW9uIjoxfQ.sig; Max-Age=2592000; Path=/; HttpOnly; SameSite=Strict')
    } else {
      // /connect 之类：模拟「不发 v1 cookie」——若代码改回打 /connect，就取不到 Cookie
      res.statusCode = 302
      res.setHeader('Location', './api/remote.mux')
    }
    res.end()
  })
  try {
    const url = `http://127.0.0.1:${port}/?token=abc`
    // fetchCookies 不导出，经 openWebIn 的 Cookie 注入链间接验证：这里直接调内部路径不可行，
    // 改为断言「打的是带 token 的页面地址」这一行为契约 —— 用 ubrowser 桩抓 setCookies 的实参。
    let injected = null
    globalThis.utools.ubrowser = {
      setCookies(list) {
        injected = list
        return { goto: () => ({ run: () => Promise.resolve() }) }
      },
      goto: () => ({ run: () => Promise.resolve() }),
    }
    dshWeb.openWebIn(url, 'builtin')
    await new Promise((r) => setTimeout(r, 300)) // 取 Cookie 是异步的
    assert.deepEqual(hit, ['/?token=abc'], '只能打页面地址这一条；打 /connect 会拿到 v2 → 页面 401')
    assert.ok(injected && injected.length === 1, '应从页面响应里取到那条 v1 Cookie')
    assert.ok(injected[0].value.startsWith('v1.'))
  } finally {
    delete globalThis.utools.ubrowser
    srv.close()
  }
})

// ──────────────────────────────────────────────
// dsh 认证页指纹：认「管理员启动、命令行读不到」的外部 dsh（2026-11-30）
//   挂件识别外部 dsh 靠进程命令行，而管理员进程命令行有权限墙 → 读不到 → 漏判。
//   本机 HTTP 指纹不碰进程权限，是这条洞的兜底证据。
// ──────────────────────────────────────────────
test('looksLikeDshWeb：dsh 认证页指纹认出（中英界面）；别的页面/空 → false', () => {
  // 取自本机实测的 dsh 认证页 HTML 片段
  assert.equal(looksLikeDshWeb('Connect to this HostUse one of the methods below to sign in.<dsh-device-pairing>'), true)
  assert.equal(looksLikeDshWeb('连接到此 Host，请用以下任意方式验证登录'), true)
  assert.equal(looksLikeDshWeb('Enter a login token or link'), true)
  // 反例：别的登录页 / 普通 Web 服务 / 空
  assert.equal(looksLikeDshWeb('nginx welcome page'), false)
  assert.equal(looksLikeDshWeb('{"error":"not found"}'), false)
  assert.equal(looksLikeDshWeb(''), false)
  assert.equal(looksLikeDshWeb(undefined), false)
})

test('probeDshWeb：真 dsh 认证页 → true；别的页面 / 空端口 → false', async () => {
  const { srv, port } = await listen((req, res) => {
    res.setHeader('Content-Type', 'text/html')
    res.end('<!doctype html><body>Connect to this Host <dsh-device-pairing></dsh-device-pairing></body>')
  })
  try {
    assert.equal(await probeDshWeb('127.0.0.1', port, 800), true)
  } finally {
    srv.close()
  }
  // 空端口：没人监听，不能误报
  assert.equal(await probeDshWeb('127.0.0.1', port, 300), false)
})

test('probeDshWeb：返回普通页面（非 dsh）→ false', async () => {
  const { srv, port } = await listen((req, res) => {
    res.setHeader('Content-Type', 'text/html')
    res.end('<html><body>Welcome to nginx</body></html>')
  })
  try {
    assert.equal(await probeDshWeb('127.0.0.1', port, 800), false)
  } finally {
    srv.close()
  }
})

// ──────────────────────────────────────────────
// 用户关掉内置浏览器窗口后不许回退外部浏览器重复打开（2026-11-30）
//   链尾 evaluate(patchPage) 要等 10s 回读连接状态，用户常在这段时间看完就关窗 →
//   链的 evaluate 因「窗口已关闭」reject。窗口能被关说明它成功开过，不是加载失败。
// ──────────────────────────────────────────────
function stubUbrowserRun(rejectErr) {
  const chain = {
    cookies() { return chain },
    evaluate() { return chain },
    run() { return Promise.reject(rejectErr) },
  }
  globalThis.utools.getIdleUBrowsers = () => []
  globalThis.utools.ubrowser = {
    goto() { return chain },
    release() { return false }, // 用户直接点关窗不触发 release
  }
}

test('内置浏览器链 reject「窗口已关闭」→ 判成功，不回退外部浏览器', async () => {
  let externalOpened = 0
  globalThis.utools.shellOpenExternal = () => { externalOpened++; return true }
  stubUbrowserRun(new Error('ubrowser 窗口已关闭'))
  try {
    const result = await new Promise((resolve) => {
      dshWeb.openWebIn('http://127.0.0.1:1/', 'builtin', resolve)
    })
    assert.equal(result.ok, true, '关窗应算打开成功')
    assert.equal(result.mode, 'builtin', '回执仍应是内置浏览器')
    assert.equal(externalOpened, 0, '绝不能回退外部浏览器重复打开')
  } finally {
    delete globalThis.utools.ubrowser
    delete globalThis.utools.getIdleUBrowsers
    delete globalThis.utools.shellOpenExternal
  }
})

test('内置浏览器链 reject 真加载错误 → 仍回退外部浏览器', async () => {
  let externalOpened = 0
  globalThis.utools.shellOpenExternal = () => { externalOpened++; return true }
  stubUbrowserRun(new Error('导航失败：ERR_CONNECTION_REFUSED'))
  try {
    const result = await new Promise((resolve) => {
      dshWeb.openWebIn('http://127.0.0.1:1/', 'builtin', resolve)
    })
    assert.equal(externalOpened, 1, '真正的加载失败必须回退外部浏览器')
    assert.equal(result.mode, 'external')
  } finally {
    delete globalThis.utools.ubrowser
    delete globalThis.utools.getIdleUBrowsers
    delete globalThis.utools.shellOpenExternal
  }
})

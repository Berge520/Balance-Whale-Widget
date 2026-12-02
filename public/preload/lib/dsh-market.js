/*
 * dsh 插件市场的**目录获取与数据处理**（CommonJS）。
 *
 * 职责边界（与 dsh-patch.js 同一条边界）：
 *   · 本模块只做「把远端目录变成一份干净的插件清单」与「按条件筛出来」—— **纯计算**，
 *     不写任何文件、不建快照、不跑 npm。安装/卸载的落笔由调用方（settings.js）编排。
 *   · 因此本模块可以被单测直接覆盖：normCatalog / filterPlugins / installedMap 都是纯函数，
 *     抓取那条链路用一个可注入的 fetch 就能测。
 *
 * ── 目录数据的真实形态（2026-09-23 实测 https://awesome-dsh-plugin.com/plugins.json）──
 *   { name, url, source, updated, count,
 *     categories: { usage: { en: 'Usage & Billing', zh: '用量与计费' }, ... },   // 24 类
 *     plugins: [{
 *       name, owner, url, page, category,
 *       description: { en, zh },        // 双语；某一侧可能缺
 *       npm,                            // ⚠️ 可以为 null —— 这种插件只能 github: 装
 *       version, stars, downloads, install,
 *       added, screenshots?             // screenshots 只有少数条目有
 *     }] }
 *
 * ⚠️ npm 为 null 是本模块最需要如实处理的字段：实测 4183 条里有 2033 条（48.6%）为 null。
 *    这些条目**不是装不了**，而是 install spec 换了形态 —— 见下面的 spec 解析。
 *
 * ── install 字段才是权威的安装命令（2026-09-23 实测）──
 *   4183 条**全部**带 `install`，格式统一为 `dsh plugin --profile web add <spec>`。
 *   剥掉前缀后的 spec 有三种，且与 npm 字段一一对应、无冲突（实测 0 例外）：
 *     · bare name（2150 条）      → npm 有值，常规 `npm install <name>`
 *     · `github:owner/repo`（1832）→ npm 为 null
 *     · `"https://…/x.tgz"`（201） → npm 为 null，**带引号**（原始命令里引号是 shell 层的，
 *                                    解析时必须剥掉，否则会把引号当 spec 的一部分）
 *   所以自己按 npm 字段拼 spec 不如**直接用目录给的 install**：那是目录作者写的原话。
 *
 * ⚠️ 但 github / tarball 来源多一个坎（本机实测）：这类插件靠 `prepare` 脚本在安装时构建，
 *    而 **pnpm 默认拦截构建脚本**，会失败并要求把 key 写进 profile 的
 *    `pnpm-workspace.yaml` → `allowBuilds`。那个 key 的**真实形态**（本机实跑 `dsh plugin
 *    --profile web add github:omdsh-dev/DSH-better-sidebar` 抄下来的报错原文，不是猜的）：
 *      · 缩进两格的裸 yaml 行，**没有**反引号 / 引号包裹；
 *      · 形如 `dsh-better-sidebar@git+https://github.com/omdsh-dev/DSH-better-sidebar.git#<commit>: true`。
 *    ⚠️ 不是 `@https://codeload.github.com/…/tar.gz/<hash>` 那种形态 —— 那是 `pnpm-workspace.yaml`
 *    里**别的历史 key**，别照它去改 settings.js 的 `parseAllowBuilds`（那条注释就是防这次回退）。
 *    —— **带 commit hash，安装前拿不到**。所以「需要构建」的条目注定要先失败一次，
 *    这不是我们的 bug 而是 pnpm 的安全机制，界面必须如实区分「能直接装」与「要先允许构建」。
 *
 * ── 为什么要有条件请求（etag / last-modified）──
 * 目录 4183 条、原始 JSON 上兆，而它**每天才刷新一次**。不带校验器的轮询等于每天
 * 重复下载一兆无用数据。抄 dsh-market 的做法：先 if-none-match，退化到 if-modified-since，
 * 304 直接复用内存体。校验器按**来源**分别存（sourceKey），多源回退时不会互相污染 ——
 * 否则「官方源的 etag」会被拿去问镜像源，必然 200 全量重下。
 *
 * ── 零依赖约束 ──
 * 项目单测不装包，所以这里只有 Node 内置模块。npm 镜像那条链路要解 tarball：
 * 用 **zlib 解 gzip**（内置）+ 手写 tar 头解析（tar 格式固定 512 字节块，只需要找
 * package/plugins.json 这一个成员，不需要通用解包器）。
 */
const zlib = require('zlib')
const { log, logErr } = require('./log')
const { errMsg } = require('./util')

// 官方目录（与 dsh-market 同源）
const OFFICIAL_URL = 'https://awesome-dsh-plugin.com/plugins.json'
// npm 包 dsh-plugin-catalog 里装着同一份 plugins.json，各 registry 都有
const MIRROR_PKG = 'dsh-plugin-catalog'
// ── 可选镜像源（2026-09-23 实测，均为同一份 2026.923.4200）──
//   镜像链路比官方源快两个数量级：官方源 4.37MB 直连要 52–99s（还常连不上），
//   镜像 tarball 只有 1.09MB 且 0.16–0.37s 就下完。默认用**延迟最低的那个**。
const MIRROR_REGISTRIES = [
  { id: 'npmmirror', url: 'https://registry.npmmirror.com', label: 'npmmirror（阿里，国内最快）' },
  { id: 'tencent', url: 'https://mirrors.cloud.tencent.com/npm', label: '腾讯云' },
  { id: 'npmjs', url: 'https://registry.npmjs.org', label: 'npm 官方 registry（海外）' },
]
// 默认镜像 = 实测延迟最低（474ms）的那个；找不到就退回数组首项，避免改常量时漏改默认值
const MIRROR_REGISTRY = MIRROR_REGISTRIES[0].url
// 抓取超时。官方源单次实测要 52–99s，竞速时**不能**让慢源把整次加载拖住 ——
// 竞速下这个值只用于「兜底取消」，最慢源等满就放弃（快源早返回了）。
// ⚠️ 镜像源的 tarball **不吃**这个总时限（见 BODY_TOTAL_CEILING_MS）：国内镜像抖动到几十 KB/s 时，
//    15s 一刀切会把仍在传字节的下载杀掉（上游 b766e2a 实测）。
const FETCH_TIMEOUT_MS = 15000
// 镜像 tarball 的「停滞看门狗」：只有**多久没有新字节**才判死，慢但一直走就允许；头部仍用 15s。
const BODY_STALL_TIMEOUT_MS = 15000
// 整体上限：看门狗只看「暂停」，一个每 15s 吐一个字节的镜像能永远拖住读取，故留兜底。
const BODY_TOTAL_CEILING_MS = 10 * 60 * 1000
// tarball 体积上限。整包先缓冲再解析，异常镜像以线速灌垃圾时不能让它把进程撑死（实测包 1–4MB）。
const MAX_TAR_BYTES = 256 * 1024 * 1024
// 内存缓存 TTL：目录每天才刷新一次，60s 足够挡住「反复点刷新」
const CACHE_TTL_MS = 60 * 1000
// 目录体积上限：防止被异常响应（或被劫持的镜像）撑爆内存。实测最大约 4.4MB，给 16MB 余量
const MAX_BYTES = 16 * 1024 * 1024
// ── 内存状态（重载插件即丢；持久化的那份由 settings.js 落 dbStorage）──
let mem = { at: 0, key: '', data: null, validators: {} }

// ── 纯函数全部在 dsh-market-pure.js（零依赖叶子，可无桩单测）──
// 这里 re-export 一次：原有调用方（settings / 单测）不必改 require 路径，行为完全一致
const {
  parseInstallSpec, specKindOf, specNeedsBuild,
  normPlugin, normCatalog, matchKeyword, filterPlugins,
  installedMap, matchInstalled, matchDepByNpm, matchInstalledBySpec, realizedVersionBySpec,
  parseVer, cmpVer, rangeAllows, lowerBoundOf, updateState,
  isUpdatablePlugin, bundleBaseName, SORTS_DESC,
} = require('./dsh-market-pure')
// 注入日志钩子：纯函数模块自己不 require log（保持零依赖），坏条目留痕由这里接上
require('./dsh-market-pure').setLog(logErr)

// 源码页链接（sourceWeb）的推导要过 market-link 的链接白名单，那是有依赖的模块；
// 纯函数模块必须零依赖，所以反向注入：下面这行把推导函数交给 normPlugin，
// 它只在**读取 sourceWeb 时**调用（getter），不参与归一化的其余字段。
require('./dsh-market-pure').setSourceWeb(require('./market-link').sourceWebUrl)

// 用户/页面自填的来源 URL 也必须过同一条白名单：只放行 http(s) 绝对 URL。
// 为什么放在这里：buildSources 是所有抓取来源的唯一收敛点，一处校验即可覆盖
// marketCatalog / marketPing / 更新检查的 customUrl 与 registry，杜绝「请求任意 URL」
// 与 file: / javascript: 这类危险协议（uTools 审核 2.2）。
const safeWebUrl = require('./market-link').safeWebUrl

// ── 抓取 ──

// 读响应体，带体积上限。超限直接抛 —— 被劫持/异常的响应不该进内存。
async function readBody(res) {
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length > MAX_BYTES) throw new Error('目录超过体积上限（' + buf.length + ' 字节）')
  return buf
}

// 读 tarball 体：按「有没有新字节」而不是「总共给了多久」判死。
//
// ⚠️ 为什么不能用 AbortSignal.timeout 一刀切：目录包 1–3MB，15s 内拉完需要几十到上百 KB/s；
//    国内镜像抖动到 17–40 KB/s 时链路明明还在传字节，却被总时限杀掉，于是目录退到官方源
//    （默认关）→ 屏幕空白或干等一分钟（上游 b766e2a 的真实事故）。
//    这里只对「连续 BODY_STALL_TIMEOUT_MS 没有新数据」判死，另加整体上限兜底。
// ⚠️ 单测替身只提供 arrayBuffer（没有流式 body）时退回整块读，仍保留体积上限。
function readBodyStall(res, what, opts) {
  const name = String(what || '目录包')
  const o = opts && typeof opts === 'object' ? opts : {}
  // 单测要能用毫秒级时限跑完整流程，故三个阈值都可注入；生产路径不传，用上面的常量
  const stallMs = Number.isFinite(o.stallMs) ? o.stallMs : BODY_STALL_TIMEOUT_MS
  const totalMs = Number.isFinite(o.totalMs) ? o.totalMs : BODY_TOTAL_CEILING_MS
  const maxBytes = Number.isFinite(o.maxBytes) ? o.maxBytes : MAX_TAR_BYTES
  if (!res || !res.body || typeof res.body.getReader !== 'function') {
    return Promise.resolve(res.arrayBuffer()).then((raw) => {
      const buf = Buffer.from(raw)
      if (buf.length > maxBytes) throw new Error(name + ' 超过体积上限（' + buf.length + ' 字节）')
      return buf
    })
  }
  const reader = res.body.getReader()
  return new Promise((resolve, reject) => {
    const chunks = []
    let received = 0
    let settled = false
    let stallTimer = null
    const finish = (err, buf) => {
      if (settled) return
      settled = true
      if (stallTimer) clearTimeout(stallTimer)
      clearTimeout(ceiling)
      try { reader.cancel().catch(() => {}) } catch (e) {}
      if (err) reject(err)
      else resolve(buf)
    }
    const ceiling = setTimeout(() => {
      finish(new Error(name + ' 整体下载超过 ' + Math.round(totalMs / 60000)
        + ' 分钟（已收到 ' + received + ' 字节）'))
    }, totalMs)
    const armStall = () => {
      if (stallTimer) clearTimeout(stallTimer)
      stallTimer = setTimeout(() => {
        finish(new Error(name + ' 连续 ' + Math.round(stallMs / 1000)
          + ' 秒没有收到新数据（已收到 ' + received + ' 字节）'))
      }, stallMs)
    }
    const step = () => {
      reader.read().then((r) => {
        if (settled) return
        if (r.done) { finish(null, Buffer.concat(chunks, received)); return }
        const v = r.value
        if (!v) { step(); return }
        chunks.push(Buffer.from(v))
        received += v.byteLength === undefined ? v.length : v.byteLength
        if (received > maxBytes) {
          finish(new Error(name + ' 超过体积上限（' + maxBytes + ' 字节）'))
          return
        }
        armStall()
        step()
      }, (err) => {
        // ⚠️ AbortError 原样透传：DOMException 不是 Error 的子类，包成 new Error 会丢掉
        //    name，loadCatalog 就认不出「别人先赢了」，把输家记成失败（error 文案里全是噪声）
        if (err && err.name === 'AbortError') finish(err)
        else finish(err instanceof Error ? err : new Error(String(err)))
      })
    }
    armStall()
    step()
  })
}

// 等「响应头」到达：头部是一次性到达的，固定预算合适；到了就清掉定时器，
// 把体交给 readBodyStall 的停滞看门狗（不能继续用同一个 timeout signal，否则体会被一起掐断）。
// raceSignal 是竞速控制器：别的来源胜出时要能把这条也 abort 掉（清理输家），
// 但它**不参与** 15s 全局计时 —— 镜像源由本函数自己的头部 / 停滞 / 整体三道时限兜住。
function fetchHeaders(url, fetchImpl, raceSignal) {
  const ctrl = new AbortController()
  const onRaceAbort = () => ctrl.abort()
  if (raceSignal) raceSignal.addEventListener('abort', onRaceAbort, { once: true })
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS)
  return fetchImpl(url, { signal: ctrl.signal }).then((res) => {
    clearTimeout(timer)
    return {
      res: res,
      done: () => {
        clearTimeout(timer)
        if (raceSignal) raceSignal.removeEventListener('abort', onRaceAbort)
      },
    }
  }, (err) => {
    clearTimeout(timer)
    if (raceSignal) raceSignal.removeEventListener('abort', onRaceAbort)
    throw err
  })
}

// gzip 魔数（1f 8b）。用来区分「镜像真的坏了」与「宿主 undici 污染了全局 fetch」——
// 见 loadFromMirror 里的守卫注释。
function isGzip(buf) {
  return buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b
}

// 带校验器的一次 GET。返回 { notModified: true } 或 { body, etag, lastModified }
//
// 校验器二者只发一个：同时发 etag 与 last-modified 时，某些代理会挑它不喜欢的那条，
// 反而更容易判错 —— dsh-market 的取舍同此。
async function condGet(url, headers, validator, fetchImpl, signal) {
  const h = Object.assign({}, headers)
  if (validator && validator.etag) h['if-none-match'] = validator.etag
  else if (validator && validator.lastModified) h['if-modified-since'] = validator.lastModified
  const res = await fetchImpl(url, { headers: h, signal: signal || AbortSignal.timeout(FETCH_TIMEOUT_MS) })
  if (res.status === 304) return { notModified: true }
  if (!res.ok) throw new Error('HTTP ' + res.status + ' ' + (res.statusText || ''))
  const buf = await readBody(res)
  return {
    body: buf.toString('utf8'),
    etag: String(res.headers.get('etag') || ''),
    lastModified: String(res.headers.get('last-modified') || ''),
  }
}

// 从 tar.gz 里解出 package/plugins.json（npm 镜像包链路）。
//
// 只支持这一种成员：tar 头固定 512 字节，路径在前 100 字节，size 在 124 起的 12 字节（八进制）。
// 遇到 GNU 长名（typeflag 'L'）时多读一块 —— npm publish 出来的包名不会那么长，
// 但真遇上也不能把后续块全错位。
const TAR_BLOCK = 512
function untarOne(buf, wanted) {
  let off = 0
  while (off + TAR_BLOCK <= buf.length) {
    const name = buf.toString('utf8', off, off + 100).replace(/\0.*$/, '').trim()
    // 全零块 = 归档结束
    if (!name) return null
    const sizeStr = buf.toString('utf8', off + 124, off + 136).replace(/\0.*$/, '').trim()
    const size = parseInt(sizeStr, 8) || 0
    const type = buf.toString('utf8', off + 156, off + 157)
    let dataStart = off + TAR_BLOCK
    // 'L' = GNU long name：下一块是真实路径，再下一块才是数据
    if (type === 'L') {
      const n = parseInt(buf.toString('utf8', dataStart + 124, dataStart + 136).replace(/\0.*$/, '').trim(), 8) || 0
      const real = buf.toString('utf8', dataStart + TAR_BLOCK, dataStart + TAR_BLOCK + n).replace(/\0.*$/, '').trim()
      const realSize = parseInt(buf.toString('utf8', dataStart + 124, dataStart + 136).replace(/\0.*$/, '').trim(), 8) || 0
      const start = dataStart + TAR_BLOCK * (1 + Math.ceil(realSize / TAR_BLOCK))
      const end = start + realSize
      if (real === wanted) return buf.toString('utf8', start, end)
      off = start + Math.ceil(realSize / TAR_BLOCK) * TAR_BLOCK
      continue
    }
    const end = dataStart + size
    if (name === wanted) return buf.toString('utf8', dataStart, end)
    off = dataStart + Math.ceil(size / TAR_BLOCK) * TAR_BLOCK
  }
  return null
}

// npm 镜像链路：registry 元数据 → tarball → 解出 plugins.json
async function loadFromMirror(registry, fetchImpl, signal) {
  const reg = String(registry || MIRROR_REGISTRY).replace(/\/+$/, '')
  const metaUrl = reg + '/' + MIRROR_PKG + '/latest'
  // ⚠️ 镜像源已从全局 15s 竞速计时里豁免（见 loadCatalog），所以每个请求都要自带时限：
  //    头部 15s（fetchHeaders），体走停滞看门狗（readBodyStall）。这样慢但一直在传的
  //    tarball 不会被杀掉，而真正卡死的连接仍会在 15s 内出局。
  const meta = await fetchHeaders(metaUrl, fetchImpl, signal)
  try {
    if (!meta.res.ok) throw new Error('镜像元数据 HTTP ' + meta.res.status)
    const body = JSON.parse(await meta.res.text())
    const tarball = body && body.dist && body.dist.tarball
    if (!tarball) throw new Error('镜像元数据里没有 dist.tarball')
    // ⚠️ tarball 的 URL 由 registry 元数据给出，可能指向它自己的 CDN。
    // 只允许 http(s) —— 不接受元数据把我们带去任意第三方主机
    const tb = String(tarball)
    if (!/^https?:\/\//i.test(tb)) throw new Error('镜像 tarball 地址不合法')
    const tar = await fetchHeaders(tb, fetchImpl, signal)
    try {
      if (!tar.res.ok) throw new Error('镜像 tarball HTTP ' + tar.res.status)
      const gz = await readBodyStall(tar.res, '镜像 tarball')
      // ⚠️ 宿主 undici 污染守卫（上游 dsh-market #742，2026-09 修）：宿主进程若已加载 undici 8
      //    （`web_fetch` 这类工具会触发），Node 22 的**全局 fetch** 会把 gzip 体的 content-encoding
      //    丢掉、且不再自动解压 —— 于是这里拿到的仍是 gzip 原始字节，gunzipSync 直接抛
      //    「incorrect header check」。现象与「镜像坏了」一模一样，光看报错分不出是谁的锅。
      //    只在这一步判定并标注，不改链路：Node 24 + 无 undici 8 的环境实测正常（见下）。
      //    真踩上时的解法是绕开全局 fetch 自带解压（与上游同路），改起来动静大，故只留痕。
      if (!isGzip(gz)) {
        const hint = '响应体不是 gzip（前两字节 0x' + gz.slice(0, 2).toString('hex') + '）'
          + '，疑似宿主 undici 污染全局 fetch（Node ' + process.version + '，上游 #742）'
        logErr('[whale][dsh-market] 镜像 tarball 解压前置校验失败', hint)
        throw new Error('镜像 tarball ' + hint)
      }
      const unpacked = zlib.gunzipSync(gz)
      const text = untarOne(unpacked, 'package/plugins.json')
      if (!text) throw new Error('镜像 tarball 里没有 plugins.json')
      return text
    } finally {
      tar.done()
    }
  } finally {
    meta.done()
  }
}

// 按用户配置列出**要参与竞速的来源集合**。
//
// 与旧实现的根本差别：旧的是「按优先级串行试」——必须等最慢的前一个失败才轮到下一个，
// 而官方源实测要 52–99s（还常连不上），于是每次首屏都要干等一分钟。
// 现在改为**并发竞速**：所有来源同时发请求，谁先拿到合格的目录就用谁，其余立即 abort。
//
// 来源构成（都可配）：
//   · custom   —— 用户显式指定的 URL（通常是自己搭的镜像），恒参与
//   · official —— 官方源，慢且不稳，默认**关闭**（老用户配置里没有这个键 → 视为关）
//   · mirror   —— 用户选的那个 registry（走 npm 包 dsh-plugin-catalog 的 tarball 链路）
//
// `key` 用于给每个来源**分别**存校验器与算缓存键 —— 多源不互相污染。
function buildSources(opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  const out = []
  // customUrl / registry 来自页面或用户配置：先过 http(s) 白名单，非法值直接丢弃
  // （非法 custom 源 = 不参与竞速；非法 registry = 回落内置默认），不能让任意 URL 进 fetch
  const custom = safeWebUrl(o.customUrl)
  if (custom) out.push({ kind: 'custom', url: custom, key: 'url:' + custom })
  const registry = safeWebUrl(o.registry) || MIRROR_REGISTRY
  if (o.mirror !== false) out.push({ kind: 'mirror', url: registry, key: 'npm:' + registry + '/' + MIRROR_PKG })
  if (o.official === true) out.push({ kind: 'official', url: OFFICIAL_URL, key: 'url:' + OFFICIAL_URL })
  return out
}

// 竞速取一个来源的目录文本（不解析，解析在调用方统一做）。
// 每个来源各自套 AbortController：竞速胜出后要把其余来源立刻掐掉，别让它们白占带宽。
async function fetchSource(src, fetchImpl, validators, signal) {
  if (src.kind === 'mirror') {
    const text = await loadFromMirror(src.url, fetchImpl, signal)
    return { text: text }
  }
  const r = await condGet(src.url, { accept: 'application/json' }, validators[src.key], fetchImpl, signal)
  if (r.notModified) return { notModified: true }
  // 校验器只在这个来源真的返回了新体时更新 —— 304 时 r.etag 是空的，覆盖会把有效校验器抹掉
  if (r.etag || r.lastModified) validators[src.key] = { etag: r.etag, lastModified: r.lastModified }
  return { text: r.body }
}

// 抓目录。opts = { force?, customUrl?, mirror?, registry?, official?, fetchImpl? }
// 返回 { ok, plugins, categories, updated, count, from, cached, tookMs, error? }
//
// 竞速语义（这是本函数的核心，改之前先读懂）：
//   · 所有来源同时发请求，**第一个拿到合格目录的胜出**，其余立刻 abort；
//   · 单个来源失败（网络错 / 校验失败 / 内容不合格）只是它自己出局，不影响其他源；
//   · 全部出局才返回 ok:false，并把「每条链路为什么失败」拼进 error；
//   · 胜出的源会记下 `from` 与耗时 `tookMs`，界面据此显示「这一屏是谁给的、花了多久」。
async function loadCatalog(opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  const fetchImpl = typeof o.fetchImpl === 'function' ? o.fetchImpl : fetch
  const force = o.force === true
  const sources = buildSources(o)
  const cacheKey = sources.map((s) => s.key).join('|')

  // 内存缓存：只有「同一组来源」才算命中，用户改了来源配置就该重新抓
  if (!force && mem.data && mem.key === cacheKey && Date.now() - mem.at < CACHE_TTL_MS) {
    return Object.assign({}, mem.data, { cached: true })
  }
  if (!sources.length) {
    return { ok: false, plugins: [], categories: {}, error: '没有可用的目录来源（官方源与镜像源都被关掉了）' }
  }

  const startedAt = Date.now()
  const failures = []
  // 每个来源一个 controller，胜出后统一 abort 剩下的
  const ctrls = sources.map(() => new AbortController())
  // 兜底：URL 类来源（custom / official）不许超过 FETCH_TIMEOUT_MS（快源早就返回了，慢源等满即弃）。
  // ⚠️ mirror **不在此列**：tarball 可能仍在下字节，由 loadFromMirror 自带的停滞看门狗收尾
  //    （头部 15s / 停滞 15s / 整体 10min / 256MB）。否则慢镜像会被 15s 一刀切掉，
  //    而链路其实还在传（上游 b766e2a 的真实事故）。
  const timer = setTimeout(() => {
    sources.forEach((s, i) => {
      if (s.kind === 'mirror') return
      try { ctrls[i].abort() } catch (e) {}
    })
  }, FETCH_TIMEOUT_MS)

  let settled = false
  const payload = await new Promise((resolve) => {
    let pending = sources.length
    const done = (val) => {
      if (settled) return
      if (val) { settled = true; resolve(val) } else { pending--; if (pending === 0) { settled = true; resolve(null) } }
    }
    sources.forEach((src, i) => {
      fetchSource(src, fetchImpl, mem.validators, ctrls[i].signal)
        .then((r) => {
          // 304：内容没变，直接把上次的解析结果原样复用（并刷新时间戳）
          if (r.notModified && mem.data) {
            mem.at = Date.now()
            log('[whale][dsh-market] 目录未变化（304），复用缓存', src.kind)
            done(Object.assign({}, mem.data, { cached: true, from: src.kind, tookMs: Date.now() - startedAt, registry: src.kind === 'mirror' ? src.url : '' }))
            return
          }
          if (r.notModified) { done(null); return } // 有 304 却没有可复用的体：这个源出局
          const parsed = normCatalog(JSON.parse(r.text))
          if (!parsed.ok) throw new Error(parsed.error)
          // registry 一并回传：界面要显示「这一屏是哪个镜像给的」，硬编 label 会撒谎
          done(Object.assign(parsed, { from: src.kind, cached: false, tookMs: Date.now() - startedAt, registry: src.kind === 'mirror' ? src.url : '' }))
        })
        .catch((err) => {
          // abort 是「别人先赢了」的正常结果，不是失败，不进 failures（否则 error 里全是噪声）
          if (err && err.name === 'AbortError') { done(null); return }
          const why = errMsg(err)
          failures.push(src.kind + '（' + why + '）')
          logErr('[whale][dsh-market] 来源不可用', src.kind + ': ' + why)
          done(null)
        })
    })
  })

  clearTimeout(timer)
  // 胜出后掐掉还在跑的（含 304 复用这条路径）—— 失败隔离由 done() 保证，这里只省带宽
  for (const c of ctrls) { try { c.abort() } catch (_) { /* 已结束的 controller abort 无害 */ } }

  if (payload) {
    mem = { at: Date.now(), key: cacheKey, data: payload, validators: mem.validators }
    log('[whale][dsh-market] 目录已加载', { from: payload.from, count: payload.count, tookMs: payload.tookMs })
    return payload
  }

  return {
    ok: false,
    plugins: [],
    categories: {},
    error: '所有目录来源都取不到：' + (failures.length ? failures.join('；') : '全部超时'),
    failures: failures,
  }
}

// ── 回源 registry 查「官方最新版」──
//
// ⚠️ 为什么需要它：目录（`dsh-plugin-catalog` / 官方 plugins.json）是**每日快照**，而插件
//    发版随时在发生。实测 2026-09-25：目录停在 `2026.924.4355`（9/24 11:39），而 dshmarket
//    已发到 1.65.1 —— 目录里那条还写着 1.61.0。用户于是看到「已是最新」，实际落后 4 个版本。
//    目录里那份 version 只是**快照值**，不能当成「当前最新」。
//
// ⚠️ 所以这一档**必须出站**，且**只在用户明确点击时**才发请求（见界面每行的「查官方最新版」
//    按钮）—— 它不进 dshMarketCatalog / dshMarketCheckUpdates 那条「默认零网络请求」的链路，
//    否则「刷新目录」会连带打上百个 registry 请求。
//
// ⚠️ 只查**裸 npm 包名**：github / tarball 来源在 npm 上没有 manifest，查了必然 404
//    （与 dsh-host-compat 同一口径）。scoped 包的 `/` 要编码成 `%2F`，否则换 registry 会 404。
const LATEST_TIMEOUT_MS = 8000
// registry 的 latest 比目录变得快（发版即可见），但也没必要每次点击都重发 —— 5 分钟足够
const LATEST_TTL_MS = 5 * 60 * 1000
// 失败冷却：拉不到时别让用户反复点反复等满超时
const LATEST_FAIL_COOLDOWN_MS = 60 * 1000
const LATEST_CONCURRENCY = 8

// pkgName → { at, version }（version 为 '' 表示拉到了但元数据里没 version，属异常但按有效结论存）
const latestCache = new Map()
// pkgName → 下次可重试的时刻
const latestFailures = new Map()

function latestCacheGet(name, now) {
  const hit = latestCache.get(name)
  if (!hit) return undefined
  if (now - hit.at > LATEST_TTL_MS) { latestCache.delete(name); return undefined }
  return hit.version
}

// 拉一个包的 registry latest 版本。成功返回 { version }，失败返回 { error }。
// 与 dsh-host-compat.fetchFacts 同套路（超时 + 失败冷却 + 缓存）。
async function fetchRegistryLatest(name, opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  const now = Date.now()
  const cached = latestCacheGet(name, now)
  if (cached !== undefined) return { version: cached, cached: true }
  const retryAt = latestFailures.get(name)
  if (retryAt && now < retryAt) return { error: '刚拉取失败，稍后再试' }
  // registry 可从设置页传入；非法值不进 fetch，回落内置镜像（与 buildSources 同口径）
  const registry = (safeWebUrl(o.registry) || MIRROR_REGISTRY).replace(/\/+$/, '')
  const fetchImpl = typeof o.fetchImpl === 'function' ? o.fetchImpl : fetch
  const url = registry + '/' + name.replace(/\//g, '%2F') + '/latest'
  try {
    const res = await fetchImpl(url, { signal: AbortSignal.timeout(LATEST_TIMEOUT_MS) })
    if (!res.ok) throw new Error('HTTP ' + res.status)
    const meta = await res.json()
    const version = String((meta && meta.version) || '').trim()
    latestFailures.delete(name)
    // ⚠️ 拉到了就落缓存（即便 version 为空）—— 否则元数据异常的包每次点击都要重拉一遍
    latestCache.set(name, { at: Date.now(), version: version })
    return { version: version }
  } catch (err) {
    const why = errMsg(err)
    logErr('[whale][dsh-market] 查 registry latest 失败', name + ': ' + why)
    latestFailures.set(name, Date.now() + LATEST_FAIL_COOLDOWN_MS)
    return { error: why }
  }
}

// 批量查 registry latest：收 `{ pkg, key }` 数组，返回 { 键 → { version, error, cached } }。
//
// `key` 是调用方给的关联键（界面上用目录条目的 spec），因为一个包名可能对应多条目录条目，
// 用 pkg 当返回键会让它们互相覆盖。
//
// ⚠️ 与 dshHostCompat.lookup 一样做**有界并发**：列表一页 80 条，逐条 await 会把延迟叠成 80 倍。
async function registryLatest(items, opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  const list = Array.isArray(items) ? items : []
  // 同一个包名只查一次（多条目录条目可能指向同一个包），结果按各自 key 铺开
  const byPkg = new Map()
  for (const it of list) {
    const item = it && typeof it === 'object' ? it : {}
    const pkg = String(item.pkg == null ? '' : item.pkg).trim()
    const key = String(item.key == null ? '' : item.key).trim()
    if (!pkg || !key) continue
    if (!byPkg.has(pkg)) byPkg.set(pkg, [])
    byPkg.get(pkg).push(key)
  }
  const out = Object.create(null)
  if (!byPkg.size) return { ok: true, results: out }
  const pkgs = [...byPkg.keys()]
  const concurrency = Number.isFinite(o.concurrency) && o.concurrency > 0 ? Math.floor(o.concurrency) : LATEST_CONCURRENCY
  let idx = 0
  const worker = async () => {
    while (idx < pkgs.length) {
      const pkg = pkgs[idx++]
      const r = await fetchRegistryLatest(pkg, o)
      for (const key of byPkg.get(pkg)) {
        out[key] = {
          pkg: pkg,
          version: r.version || '',
          error: r.error || '',
          cached: !!r.cached,
        }
      }
    }
  }
  const workers = []
  for (let i = 0; i < Math.min(concurrency, pkgs.length); i++) workers.push(worker())
  await Promise.all(workers)
  return { ok: true, results: out }
}

// 清掉内存缓存（设置页改 URL 后调用，让下一次抓取真的重来）
function clearCache() {
  mem = { at: 0, key: '', data: null, validators: {} }
  latestCache.clear()
  latestFailures.clear()
}

// 拿上一次成功抓到的目录（给「离线兜底」用：settings.js 会把它落 dbStorage）
function peekCache() {
  return mem.data
}

module.exports = {
  OFFICIAL_URL,
  MIRROR_PKG,
  MIRROR_REGISTRY,
  MIRROR_REGISTRIES,
  CACHE_TTL_MS,
  FETCH_TIMEOUT_MS,
  SORTS_DESC,
  parseInstallSpec,
  specKindOf,
  specNeedsBuild,
  normPlugin,
  normCatalog,
  filterPlugins,
  matchKeyword,
  installedMap,
  matchInstalled,
  // 按包名在**原始依赖表**里找版本（形状与 matchInstalledBySpec 一致）——检查更新 / 更新用它
  matchDepByNpm,
  matchInstalledBySpec,
  // 实装版本查表（比 spec 找版本，给「检查更新」用）
  realizedVersionBySpec,
  parseVer,
  cmpVer,
  rangeAllows,
  lowerBoundOf,
  updateState,
  // 「这个依赖是不是能走更新通道的插件」（对齐上游 #793）。纯函数，IO 全在调用方
  isUpdatablePlugin,
  bundleBaseName,
  buildSources,
  loadCatalog,
  // 回源 registry 查官方最新版（目录是每日快照，比它新；只在用户点击时调）
  registryLatest,
  clearCache,
  peekCache,
  _untarOne: untarOne,
  // 停滞看门狗只给单测用（生产路径只经 loadFromMirror 调用），故加下划线前缀
  _readBodyStall: readBodyStall,
}

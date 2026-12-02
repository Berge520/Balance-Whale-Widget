/*
 * settings 域模块：dsh 插件市场的「只读」三件套 —— 目录拉取、镜像测速、已装状态。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改。
 *
 * 五个导出：readMarketCache / writeMarketCache / clearMarketCache（目录离线兜底缓存，
 * 第三项供装配层「按项清除本地数据」直接调用）+ marketCatalog / marketPing / marketStatus
 * （装配层 dshMarketCatalog / dshMarketPing / dshMarketStatus 三键转发）。
 *
 * 依赖：`dsh-market`（纯函数叶子）/ `disk-cache` / `store` / `dsh` / `dshPatch`。
 * 其中 `dsh` 是装配层的惰性代理（300KB+ 核心，`marketStatus` 要用 profilePkgFile /
 * installedDeps），`dshPatch` 是 `settings/dsh-patch` 工厂产出的域对象（`marketStatus` 要读
 * 用户层 patch 条目），`dshMarket`（1321 行纯函数叶子）也改由装配层注入以避开设置页求值期的
 * 解析开销 —— 三者都按 §13.4 约定**由装配层当位置参数注入**，
 * 域模块内不得 `require('../dsh')`，也不直接 require 同层的工厂模块。
 *
 * ⚠️ 本域**只读**：装 / 卸 / 更新仍留在装配层，它们与快照、宿主兼容、patch 清理交织在一起。
 *    所以「清除数据」调 clearMarketCache 时装配层直接拿本模块的导出，不需要注入回来。
 */
const diskCache = require('../disk-cache')
const { readConfig } = require('../store')
const { log, logErr } = require('../log')
const { errMsg } = require('../util')
// 零依赖叶子：自填来源 URL 的 http(s) 白名单，杜绝「请求任意 URL」
const { safeWebUrl } = require('../market-link')

// 镜像测速超时：只打元数据（几百字节），8s 足够；等不到就说明该源当下不可用
const PING_TIMEOUT_MS = 8000

// 上次成功抓到的目录落本地缓存文件（不走 dbStorage，uTools 审核 1.16.0），官方站与镜像都挂时兜底
function readMarketCache() {
  const c = diskCache.readCache('dsh-market')
  return c && Array.isArray(c.plugins) && c.plugins.length ? c : null
}
function writeMarketCache(payload) {
  // 只留界面要用的字段，原始 screenshots 之类不落盘 —— 缓存文件要小而快
  diskCache.writeCache('dsh-market', {
    at: Date.now(), updated: payload.updated || '', source: payload.source || '',
    categories: payload.categories || {}, plugins: payload.plugins,
  })
}
// 清除市场目录缓存（「清除数据」用）：它是纯缓存 + 离线兜底，清了下次进市场会重新联网抓
function clearMarketCache() {
  diskCache.removeCache('dsh-market')
}

// 已装状态：把 patch 里的条目映射到目录条目的 npm 包名上（完整名优先、短名兜底）
// 注意这里用 `dsh` 惰性代理而不解构：解构会立刻 require 整个 dsh 核心
module.exports = function createMarketReadDomain({ dsh, dshMarket, dshPatch }) {
  const listDshPatchItems = (...a) => dshPatch.listDshPatchItems(...a)

  // 抓目录：成功就更新离线兜底；失败时**降级返回上次的目录**（from:'cache'）而不是 ok:false
  function marketCatalog(opts) {
    const o = opts && typeof opts === 'object' ? opts : {}
    const cfg = readConfig()
    const customUrl = String(o.url !== undefined ? o.url : cfg.dshMarketUrl || '').trim()
    const mirror = o.mirror !== undefined ? o.mirror !== false : cfg.dshMarketMirror !== false
    // 竞速参数：镜像用哪个 registry、官方源是否参赛（见 dsh-market.js 的 buildSources）
    const registry = String(o.registry !== undefined ? o.registry : cfg.dshMarketRegistry || '').trim()
    const official = o.official !== undefined ? o.official === true : cfg.dshMarketOfficial === true
    return Promise.resolve()
      .then(() => dshMarket.loadCatalog({ force: o.force === true, customUrl: customUrl, mirror: mirror, registry: registry, official: official }))
      .then((res) => {
        if (res && res.ok) {
          writeMarketCache(res)
          return res
        }
        const cached = readMarketCache()
        if (!cached) return res
        logErr('[whale][dsh-market] 目录抓取失败，改用离线副本', (res && res.error) || '')
        return {
          ok: true,
          from: 'cache',
          cached: true,
          at: cached.at,
          updated: cached.updated,
          categories: cached.categories,
          plugins: cached.plugins,
          count: cached.plugins.length,
          // 原始失败原因照样交出去：界面要显示「这是上次的目录（抓取失败：…）」
          stale: true,
          staleReason: (res && res.error) || '未知原因',
        }
      })
      .catch((err) => {
        logErr('[whale][dsh-market] 目录加载异常', (err && err.message) || '')
        return { ok: false, error: '目录加载异常：' + errMsg(err), plugins: [], categories: {} }
      })
  }

  // 给各镜像源测延迟，让界面能「自动选最快的」。
  //
  // 只打 registry 的**元数据**（几百字节），不下载 tarball —— 测速不该把 1MB 拉两遍。
  // 各源并发，互不影响；单个源失败记 ok:false 而不是把整次测速搞崩。
  // 返回 { ok, list: [{ id, url, label, ms, ok, error? }] }，list 按延迟升序（失败的排最后）。
  function marketPing(opts) {
    const o = opts && typeof opts === 'object' ? opts : {}
    const fetchImpl = typeof o.fetchImpl === 'function' ? o.fetchImpl : fetch
    const list = Array.isArray(o.registries) && o.registries.length ? o.registries : dshMarket.MIRROR_REGISTRIES
    return Promise.all(list.map((r) => {
      const t0 = Date.now()
      // registries 可由页面传入：先过 http(s) 白名单，非法 URL 记成失败项，绝不发请求
      const url = safeWebUrl(r && r.url)
      return Promise.resolve()
        .then(() => {
          if (!url) throw new Error('来源地址不合法（仅允许 http(s) 绝对地址）')
          return fetchImpl(url.replace(/\/+$/, '') + '/' + dshMarket.MIRROR_PKG + '/latest', { signal: AbortSignal.timeout(PING_TIMEOUT_MS) })
        })
        .then((res) => {
          if (!res.ok) throw new Error('HTTP ' + res.status)
          return res.json()
        })
        .then((meta) => {
          const tb = meta && meta.dist && meta.dist.tarball
          if (!tb) throw new Error('元数据里没有 dist.tarball')
          return { id: r.id, url: r.url, label: r.label, ms: Date.now() - t0, ok: true, version: String(meta.version || '') }
        })
        .catch((err) => ({
          id: r.id, url: r.url, label: r.label, ms: Date.now() - t0, ok: false,
          error: (err && err.message) || '未知错误',
        }))
    })).then((arr) => {
      const sorted = arr.slice().sort((a, b) => (a.ok === b.ok ? a.ms - b.ms : (a.ok ? -1 : 1)))
      log('[whale][dsh-market] 镜像测速完成', sorted.map((x) => x.id + (x.ok ? '=' + x.ms + 'ms' : '=fail')).join(' '))
      return { ok: true, list: sorted }
    })
  }

  return {
    readMarketCache,
    writeMarketCache,
    clearMarketCache,
    marketCatalog,
    marketPing,
    // 内置镜像源清单：界面据此渲染选项，避免前后端各写一份常量对不上（同步返回，给副本防外部改写）
    marketRegistries() {
      return dshMarket.MIRROR_REGISTRIES.slice()
    },
    // 把 opts 里的 profile 归一后再取，逐字照搬装配层原实现
    marketStatus(opts) {
      const o = opts && typeof opts === 'object' ? opts : {}
      const profile = String(o.profile || 'web')
      const patch = listDshPatchItems({ profile: profile })
      const items = patch && patch.ok ? patch.items : []
      const map = dshMarket.installedMap(dsh.installedDeps(profile), items)
      return {
        ok: true,
        profile: profile,
        file: dsh.profilePkgFile(profile),
        patchFile: patch && patch.file ? patch.file : '',
        // 键是**用户在 patch / package.json 里写的那个名字**，界面靠 matchInstalled 去对目录条目
        installed: map,
        count: Object.keys(map).length,
      }
    },
  }
}

// public/preload/lib/update-check.js
/*
 * 检查更新（CommonJS）：拉远端 package.json 比版本号。
 *
 * 为什么从 api.js 拆出：api.js 有 700 行体积上限，而「更新检查」与余额 / 用量 / 模型
 * 三条链路没有共享状态，只是恰好都发 HTTP。拆开后 api.js 只保留一行转出。
 *
 * 请求顺序 = **官方直连优先 → ghfast 代理兜底**：审核意见要求不能一上来就经第三方域名；
 * 但国内直连 raw 经常超时，所以保留代理兜底。直连用较短超时，不通时快速回退。
 * 结果缓存 12 小时，落本地磁盘（disk-cache），不进 dbStorage。
 */
const {
  UPDATE_CHECK_URLS, UPDATE_DIRECT_TIMEOUT_MS, UPDATE_FETCH_TIMEOUT_MS,
  UPDATE_TTL_MS, PLUGIN_VERSION,
} = require('./constants')
const { errMsg } = require('./util')
const diskCache = require('./disk-cache')

function parseVersion(v) {
  const m = String(v == null ? '' : v).trim().replace(/^v/i, '').match(/^(\d+)\.(\d+)\.(\d+)/)
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null
}

function isNewerVersion(latest, current) {
  const a = parseVersion(latest)
  const b = parseVersion(current)
  if (!a || !b) return false
  for (let i = 0; i < 3; i++) {
    if (a[i] !== b[i]) return a[i] > b[i]
  }
  return false
}

// 单源取一次远端 package.json（只要 version 字段）。超时由调用方按源给。
async function fetchUpdateJson(url, timeoutMs) {
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) })
  if (!res.ok) throw new Error('HTTP ' + res.status)
  return res.json()
}

let updateInFlight = null

// force=false 时命中 12 小时缓存直接返回（fresh=false）；force=true 强制联网检查
function checkUpdate(force) {
  const now = Date.now()
  if (!force) {
    const cached = diskCache.readCache('update')
    if (cached && typeof cached.at === 'number' && now - cached.at < UPDATE_TTL_MS) {
      return Promise.resolve(Object.assign({}, cached, { fresh: false }))
    }
  }
  if (updateInFlight) return updateInFlight
  updateInFlight = (async () => {
    // 候选链：官方直连优先 → ghfast 代理兜底。不能一上来就经第三方域名（审核意见），
    // 但国内直连 raw 经常超时，所以保留代理兜底；直连用较短超时，不通时快速回退。
    const attempts = []
    for (let i = 0; i < UPDATE_CHECK_URLS.length; i++) {
      const url = UPDATE_CHECK_URLS[i]
      const timeout = i === 0 ? UPDATE_DIRECT_TIMEOUT_MS : UPDATE_FETCH_TIMEOUT_MS
      try {
        const data = await fetchUpdateJson(url, timeout)
        const latest = String((data && data.version) || '').trim()
        if (!parseVersion(latest)) throw new Error('远端未提供有效版本号')
        const result = {
          ok: true, fresh: true, at: now, current: PLUGIN_VERSION, latest,
          hasUpdate: isNewerVersion(latest, PLUGIN_VERSION),
          // 实际命中的源：设置页排障时能看出是直连还是走了代理
          source: url,
        }
        diskCache.writeCache('update', result)
        return result
      } catch (err) {
        attempts.push((i === 0 ? '直连' : '代理') + '：' + errMsg(err))
      }
    }
    return { ok: false, at: now, current: PLUGIN_VERSION, error: attempts.join('；') }
  })().finally(() => { updateInFlight = null })
  return updateInFlight
}

module.exports = { checkUpdate, _parseVersion: parseVersion, _isNewerVersion: isNewerVersion }

/*
 * 余额 / 用量拉取与更新检查（CommonJS）。
 */
// 强制 IPv4 优先：部分用户的 IPv6 不通（如只配了 IPv4 DNS），
// 智谱 open.bigmodel.cn 等域名有 AAAA 记录，Node fetch 会优先走 IPv6 导致连接超时
try { require('dns').setDefaultResultOrder('ipv4first') } catch (_) {}

const {
  BALANCE_URL, USAGE_URL, BALANCE_TTL_MS, FETCH_TIMEOUT_MS, USAGE_TIMEOUT_MS,
  UPDATE_CHECK_URL, PLUGIN_VERSION, UPDATE_TTL_MS, UPDATE_FETCH_TIMEOUT_MS,
  MODEL_FETCH_TIMEOUT_MS, MODEL_TEMPLATES,
} = require('./constants')
const { errMsg } = require('./util')
const diskCache = require('./disk-cache')
const http = require('./http')
const createModelsRefresh = require('./models-refresh')
// 模型查询的纯解析 / 归一化层（字段路径、金额文案、额度窗口、状态形状）单独成文件：
// 只吃响应体与配置对象，不发请求、不写状态。
const {
  pickPath, pathNum, modelMoney, modelAuthHeaders, resolveModelUrl,
  modelBusinessError, parseModelQuota, normStateWindows, normStateCodexWindows,
} = require('./model-parse')
const {
  readSecrets, sanitizeKey, recordLedgerUsage, keyFingerprint, readConfig, setTodayUsage,
  readModelState, todayKey, alertFor, alertOneLine,
} = require('./store')
const { claimDailyNotice } = require('./notice-claim')
const { isPeakTime, nextPeakChangeAt, warnIfHolidayCalendarStale, priceFor, customPriceTable, customModelPrice } = require('./pricing')
const { notify } = require('./notify')
// codex(33KB) 只在解析「Codex 本地会话统计」时用得到（parseModelCodex，运行时）。
// 顶层 require 会把它压进启动求值阶段（本模块在启动路径上必加载），而用户很可能不开这个模型统计。
// 改成惰性取用：首次调用才 require，之后复用同一份。
let codexMod = null
function codexOf() {
  if (!codexMod) codexMod = require('./codex')
  return codexMod
}

// ──────────────────────────────────────────────
// 余额
// ──────────────────────────────────────────────
function pickBalanceInfo(infos) {
  if (!Array.isArray(infos) || infos.length === 0) return null
  const num = (x) => (x && x.total_balance !== undefined ? Number(x.total_balance) : NaN)
  return (
    infos.find((x) => x && x.currency === 'CNY' && num(x) > 0) ||
    infos.find((x) => num(x) > 0) ||
    infos.find((x) => x && x.currency === 'CNY') ||
    infos[0]
  )
}

async function fetchBalanceWith(rawKey) {
  const apiKey = sanitizeKey(rawKey)
  if (!apiKey) return { ok: false, code: 'NO_KEY', error: '未配置 DeepSeek API Key' }
  if (!/^sk-[A-Za-z0-9_-]+$/.test(apiKey)) {
    return {
      ok: false,
      code: 'BAD_KEY',
      transient: false,
      error: 'API Key 格式不正确：应以 sk- 开头且不含空格/中文（请填写 api.deepseek.com 的 API Key，不是「平台 Token」）',
    }
  }
  // 网络异常 / 5xx / 429 重试一次（4xx 不重试）；超时用 http.request 统一封装
  const r = await http.request(BALANCE_URL, { headers: { Authorization: 'Bearer ' + apiKey } }, {
    timeout: FETCH_TIMEOUT_MS, retries: 1,
  })
  if (!r.ok) {
    // 网络/超时失败：无 status（=0）或 5xx/429 用「网络」口径，4xx 走下面的状态分支
    if (r.status === 0) {
      return {
        ok: false, code: 'HTTP', transient: true,
        error: '网络请求失败（超时或无法连接 api.deepseek.com），请检查网络/代理后重试',
      }
    }
    // 非 2xx 时只有 status，没有 res —— 拿不到 body 也别抛（旧实现会在这里解体）
    const res = r.res || { json: async () => ({}), text: async () => '' }
    // 读取 DeepSeek 返回的具体错误：{"error":{"message":"...","type":"authentication_error"}}
    let serverMsg = ''
    try {
      const j = await res.json()
      serverMsg = (j && j.error && j.error.message) ? String(j.error.message) : ''
    } catch (err) {
      try { serverMsg = (await res.text()).slice(0, 160) } catch (e2) {}
    }
    if (r.status === 401) {
      return {
        ok: false, code: 'AUTH', transient: false,
        error: 'API Key 无效或已过期（401）。请确认填的是 platform.deepseek.com「API keys」里 sk- 开头的密钥，而不是「平台 Token」；若刚复制请重新完整复制后再保存。' +
               (serverMsg ? '（服务器：' + serverMsg.slice(0, 120) + '）' : ''),
      }
    }
    if (r.status < 500) {
      return {
        ok: false, code: 'HTTP', transient: false,
        error: '余额接口返回 HTTP ' + r.status + (serverMsg ? '：' + serverMsg : ''),
      }
    }
    return {
      ok: false, code: 'HTTP', transient: true,
      error: '余额接口暂时不可用（HTTP ' + r.status + (serverMsg ? '：' + serverMsg : '') + '）',
    }
  }
  const res = r.res
  let data
  try { data = await res.json() } catch (err) {
    return { ok: false, code: 'PARSE', transient: false, error: '余额接口返回不是合法 JSON' }
  }
  const info = pickBalanceInfo(data && data.balance_infos)
  if (!info || info.total_balance === undefined) {
    return { ok: false, code: 'SHAPE', transient: false, error: '余额接口返回结构异常' }
  }
  // 赠送/充值分项余额：赠送额可能整块到期被收回，记账时要与真实消费区分开
  const numOrNull = (v) => {
    const n = Number(v)
    return v !== undefined && v !== null && v !== '' && isFinite(n) ? n : null
  }
  return {
    ok: true,
    totalBalance: Number(info.total_balance),
    grantedBalance: numOrNull(info.granted_balance),
    toppedUpBalance: numOrNull(info.topped_up_balance),
    currency: String(info.currency || 'CNY'),
    updatedAt: new Date().toISOString(),
  }
}

// ──────────────────────────────────────────────
// 平台用量（token 模式）
// ──────────────────────────────────────────────
function computeTodayUsage(data, custom) {
  // data.data.biz_data.series[]: [{model, buckets:[{time, usage:{RESPONSE_TOKEN, PROMPT_CACHE_HIT_TOKEN, PROMPT_CACHE_MISS_TOKEN}}]}]
  let d = data
  if (d && d.data && d.data.biz_data && Array.isArray(d.data.biz_data.series)) d = d.data.biz_data
  else if (d && d.data && Array.isArray(d.data.series)) d = d.data
  const series = Array.isArray(d.series) ? d.series : null
  if (!series || series.length === 0) return null
  // 自定义单价的取价顺序：按模型覆盖（tokenPrice.models）→ 全局覆盖（tokenPrice.on）→ 内置价目表。
  // 只想改某几档模型的价时，只加条目、不勾全局开关，其余模型照旧用内置表
  const customPr = customPriceTable(custom)
  let cost = 0
  let tokens = 0
  let found = false
  // 按模型聚合金额（设置页「今日模型占比」用），model 缺失时归到空名一组由前端显示「未知模型」
  const byModel = new Map()
  for (const s of series) {
    if (!s || typeof s !== 'object') continue
    const pr = customModelPrice(custom, s.model) || customPr || priceFor(s.model)
    const name = s.model == null ? '' : String(s.model)
    const buckets = Array.isArray(s.buckets) ? s.buckets : []
    for (const b of buckets) {
      const u = b && b.usage
      if (!u || typeof u !== 'object') continue
      const hit = Number(u.PROMPT_CACHE_HIT_TOKEN) || 0
      const miss = Number(u.PROMPT_CACHE_MISS_TOKEN) || 0
      const out = Number(u.RESPONSE_TOKEN) || 0
      if (hit + miss + out === 0) continue
      found = true
      tokens += hit + miss + out
      const pi = isPeakTime(b.time) ? 1 : 0
      const c = (hit / 1e6) * pr.hit[pi] + (miss / 1e6) * pr.miss[pi] + (out / 1e6) * pr.out[pi]
      cost += c
      const m = byModel.get(name) || { model: name, amount: 0, tokens: 0 }
      m.amount += c
      m.tokens += hit + miss + out
      byModel.set(name, m)
    }
  }
  if (!found) return null
  const models = Array.from(byModel.values()).sort((a, b) => b.amount - a.amount)
  return { amount: cost, tokens, byModel: models }
}

async function fetchPlatformUsage(platformToken, custom) {
  const token = String(platformToken || '').replace(/^Bearer\s+/i, '')
  if (!token) return { ok: false, code: 'NO_TOKEN', transient: false, error: '未配置平台 Token' }
  const now = new Date()
  const tz = -now.getTimezoneOffset() * 60
  const start = Math.floor(new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime() / 1000)
  const end = start + 86400
  const url = USAGE_URL + '?start=' + start + '&end=' + end + '&tz=' + tz
  // 错误一律中文化、不透出英文码/原始异常（对齐 fetchBalanceWith）：调用方（getTodayModels /
  // testPlatformToken）把这些 error 直接展示给用户，'http 401' / 'fetch failed' 用户看不懂。
  // 5xx 与网络失败重试一次（与余额接口同口径）；空态仍返回硬契约 'no usage'，由调用方判为空列表。
  const r = await http.request(url, { headers: { Authorization: 'Bearer ' + token } }, {
    timeout: USAGE_TIMEOUT_MS, retries: 1,
  })
  if (!r.ok) {
    if (r.status === 0) {
      return { ok: false, code: 'NET', transient: true, error: '网络请求失败（超时或无法连接用量接口），请检查网络/代理后重试' }
    }
    const res = r.res || { json: async () => ({}), text: async () => '' }
    // 读取平台返回的具体错误：{"error":{"message":"..."}}
    let serverMsg = ''
    try {
      const j = await res.json()
      serverMsg = (j && j.error && j.error.message) ? String(j.error.message) : ''
    } catch (err) {
      try { serverMsg = (await res.text()).slice(0, 160) } catch (e2) {}
    }
    if (r.status === 401) {
      return {
        ok: false, code: 'AUTH', transient: false,
        error: '平台 Token 无效或已过期（401）。请确认填的是 platform.deepseek.com「API keys」里 sk- 开头的密钥；若刚复制请重新完整复制后再保存。' +
               (serverMsg ? '（服务器：' + serverMsg.slice(0, 120) + '）' : ''),
      }
    }
    if (r.status < 500) {
      return {
        ok: false, code: 'HTTP', transient: false,
        error: '用量接口返回 HTTP ' + r.status + (serverMsg ? '：' + serverMsg : ''),
      }
    }
    return {
      ok: false, code: 'HTTP', transient: true,
      error: '用量接口暂时不可用（HTTP ' + r.status + (serverMsg ? '：' + serverMsg : '') + '），请稍后重试',
    }
  }
  const res = r.res
  let data
  try { data = await res.json() } catch (err) {
    return { ok: false, code: 'PARSE', transient: false, error: '用量接口返回不是合法 JSON' }
  }
  const u = computeTodayUsage(data, custom)
  if (u && isFinite(u.amount)) {
    return { ok: true, amount: u.amount, tokens: u.tokens, byModel: u.byModel }
  }
  // 空态：接口连通、当天没消耗。这个字面量是硬契约，调用方（getTodayModels / testPlatformToken）按它判空
  return { error: 'no usage' }
}

// ──────────────────────────────────────────────
// 多厂商模型：余额 / 额度查询
// ──────────────────────────────────────────────
async function fetchModelJson(url, model, key) {
  // 网络异常 / 5xx / 429 重试一次（401/403 与其它 4xx 不重试，重试也是白重试）
  const r = await http.request(url, { headers: modelAuthHeaders(model, key) }, {
    timeout: MODEL_FETCH_TIMEOUT_MS, retries: 1,
  })
  if (!r.ok) {
    if (r.status === 0) return { ok: false, error: '网络请求失败（超时或无法连接），请检查网络/代理' }
    if (r.status === 401 || r.status === 403) {
      return { ok: false, error: 'API Key 无效或无权限（HTTP ' + r.status + '）' }
    }
    return { ok: false, error: '接口返回 HTTP ' + r.status }
  }
  try {
    const data = await r.res.json()
    // 200 不代表业务成功：先把 body 里的错误提炼出来，别让真原因埋进「路径取不到数值」
    const bizErr = modelBusinessError(data)
    if (bizErr) {
      // 模板可带 errorHint：像智谱「当前用户不存在coding plan」这类报错是套餐形态不匹配，
      // 不是用户填错，光看上游原文不知道怎么办 ⇒ 附一句定向提示
      const hint = MODEL_TEMPLATES[model.tpl] && MODEL_TEMPLATES[model.tpl].errorHint
      return { ok: false, error: bizErr + (hint ? '（' + hint + '）' : '') }
    }
    return { ok: true, data }
  } catch (err) {
    return { ok: false, error: '接口返回不是合法 JSON' }
  }
}
// 余额：优先用「余额字段」；若配了「已用字段」再相减（OpenRouter 只给总额度与已用）
async function parseModelBalance(model, data, key) {
  const raw = pathNum(data, model.path)
  if (!isFinite(raw)) {
    return { ok: false, error: model.path ? '字段路径取不到数值：' + model.path : '请填写余额字段路径' }
  }
  let amount = raw * model.scale
  if (model.usedPath) {
    let src = data
    if (model.usedUrl) {
      const u = resolveModelUrl(model.usedUrl, model.baseUrl)
      if (!/^https?:\/\//i.test(u)) return { ok: false, error: '已用额度接口地址无效' }
      const r2 = await fetchModelJson(u, model, key)
      if (!r2.ok) return r2
      src = r2.data
    }
    const used = pathNum(src, model.usedPath)
    if (isFinite(used)) amount -= used * model.usedScale
  }
  return { ok: true, balance: Math.round(amount * 10000) / 10000, currency: model.currency }
}
// Codex 本地会话统计（kind='codex'）：值来自 lib/codex.js 解析 ~/.codex 的会话日志，
// 不查接口也不要密钥。复用「余额」那套运行时状态，只是把金额换成 token 数。
//
// 扫描是异步的（逐文件让出事件循环 + 单轮预算），而 refreshModels 会把结果写进模型状态，
// 写进去的必须是真数字 —— 所以这里走 codexSummaryEnsured 有界等待（≤2.5s），
// 不能用「返回快照、过期也照写」的 codexSummaryCached：那会把上一轮的旧 token 当成新结果落库。
// 等不到（首次扫描特别慢）就按失败返回，下次刷新再补，绝不把 null/旧值写成新数据
async function parseModelCodex() {
  const r = await codexOf().codexSummaryEnsured(2500)
  if (!r) return { ok: false, transient: true, error: 'Codex 会话统计还在首次扫描，稍后刷新即可' }
  if (!r.ok) return { ok: false, error: r.error || 'Codex 会话统计失败' }
  // codexWindows 单独取名，不与额度型的 windows（QuotaWindow[]）混用
  return { ok: true, tokens: r.todayTokens, monthTokens: r.monthTokens, codexWindows: r.windows || null }
}
// 查询单个模型：纯查询、不写任何状态（设置页「测试」与批量刷新共用同一条路径）
async function fetchModelBalance(model, rawKey) {
  if (model.kind === 'codex') return parseModelCodex()
  const key = sanitizeKey(rawKey)
  if (!key) return { ok: false, error: '未配置 API Key' }
  const url = resolveModelUrl(model.url, model.baseUrl)
  if (/\{base\}/.test(url)) return { ok: false, error: '请先填写 Base URL' }
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: '接口地址需以 http(s):// 开头' }
  const r = await fetchModelJson(url, model, key)
  if (!r.ok) return r
  return model.kind === 'quota' ? parseModelQuota(model, r.data) : parseModelBalance(model, r.data, key)
}

// 低余额系统通知（每模型每天最多一次）。与 DeepSeek 的 maybeNotifyLow 同口径：
// 免打扰时段内不占用当天名额（不写标记），出时段后仍会补发。
function notifyModelLow(model, balance, threshold, cfg) {
  if (inQuietHours(cfg)) return false
  const text = model.name + ' 余额仅剩 ' + modelMoney(balance, model.currency) +
    '，已低于预警阈值 ' + modelMoney(threshold, model.currency)
  notify(text, cfg)
  return true
}

// 刷新一批模型的运行时状态：查询 → 余额差估算今日已用 → 低余额预警 → 落库。
// 实现搬到了 models-refresh.js（并发取数 + 排队合并，api.js 已顶到体积棘轮上限）；
// 这里只注入「查询单个模型」与「低余额预警」两个本文件内的函数，导出面保持不变
const { refreshModels } = createModelsRefresh({ fetchModelBalance, notifyModelLow })

// 组装给挂件 / 设置页的模型列表。内置 DeepSeek 那条从全局余额与全局配置取（只读），
// 其余从各自条目 + 运行时状态取 —— 差异只在这一个装配函数里。
function getModelsPayload() {
  const cfg = readConfig()
  const st = readModelState()
  const bal = getCachedBalance()
  const list = [{
    id: 'deepseek', name: 'DeepSeek', kind: 'balance', currency: (bal && bal.currency) || 'CNY',
    builtin: true,
    balance: bal && bal.ok && typeof bal.totalBalance === 'number' ? bal.totalBalance : null,
    todayUsage: bal && bal.ok && typeof bal.todayUsage === 'number' ? bal.todayUsage : null,
    usedPct: null, resetAt: 0, windows: null, at: 0,
    tokens: null, monthTokens: null, codexWindows: null,
    error: bal && !bal.ok ? String(bal.error || '') : '',
    lowAlertOn: cfg.lowAlertOn, lowAlertAmount: cfg.lowAlertAmount,
  }]
  for (const m of cfg.models) {
    const s = st[m.id] && typeof st[m.id] === 'object' ? st[m.id] : {}
    list.push({
      id: m.id, name: m.name, kind: m.kind, currency: m.currency, builtin: false,
      balance: typeof s.balance === 'number' ? s.balance : null,
      todayUsage: typeof s.todayUsage === 'number' ? s.todayUsage : null,
      usedPct: typeof s.usedPct === 'number' ? s.usedPct : null,
      resetAt: typeof s.resetAt === 'number' ? s.resetAt : 0,
      windows: normStateWindows(s.windows),
      tokens: typeof s.tokens === 'number' ? s.tokens : null,
      monthTokens: typeof s.monthTokens === 'number' ? s.monthTokens : null,
      codexWindows: normStateCodexWindows(s.codexWindows),
      at: typeof s.at === 'number' ? s.at : 0,
      error: String(s.error || ''),
      lowAlertOn: m.lowAlertOn, lowAlertAmount: m.lowAlertAmount,
    })
  }
  return { list: list, mainModelId: cfg.mainModelId }
}

// ──────────────────────────────────────────────
// 检查更新
// ──────────────────────────────────────────────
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

let updateInFlight = null
// force=false 时命中 12 小时缓存直接返回（fresh=false）；force=true 强制联网检查
//
// 缓存落本地磁盘（disk-cache），不进 dbStorage —— uTools 审核 1.16.0 点名了这里。
// 它本身只有百来字节，但「派生数据一律不进口同步库」是条该一次做干净的口径：
// 留一个例外，下次审核还得单独解释为什么它是例外。
function checkUpdate(force) {
  const now = Date.now()
  if (!force) {
    const cached = diskCache.readCache('update')
    if (cached && typeof cached.at === 'number' && now - cached.at < UPDATE_TTL_MS) {
      return Promise.resolve(Object.assign({}, cached, { fresh: false }))
    }
  }
  if (updateInFlight) return updateInFlight
  updateInFlight = fetch(UPDATE_CHECK_URL, { signal: AbortSignal.timeout(UPDATE_FETCH_TIMEOUT_MS) })
    .then((res) => {
      if (!res.ok) throw new Error('HTTP ' + res.status)
      return res.json()
    })
    .then((data) => {
      const latest = String((data && data.version) || '').trim()
      if (!parseVersion(latest)) throw new Error('远端未提供有效版本号')
      const result = {
        ok: true, fresh: true, at: now, current: PLUGIN_VERSION, latest,
        hasUpdate: isNewerVersion(latest, PLUGIN_VERSION),
      }
      diskCache.writeCache('update', result)
      return result
    })
    .catch((err) => ({
      ok: false,
      at: now,
      current: PLUGIN_VERSION,
      error: errMsg(err),
    }))
    .finally(() => { updateInFlight = null })
  return updateInFlight
}

// ──────────────────────────────────────────────
// 余额缓存 / 去重
// ──────────────────────────────────────────────
let balanceCache = null // { at, payload }
let balanceInFlight = null
let balanceFailCount = 0 // 连续失败计数（stale 回落不算失败）

// 金额文案（跟随当前币种）
function moneyText(v, payload) {
  const cur = payload && payload.currency && payload.currency !== 'CNY' ? payload.currency + ' ' : '¥'
  return cur + (Number(v) || 0).toFixed(2)
}
// 免打扰时段（本地时间，支持跨午夜如 23:00–07:00）：时段内不弹系统通知，挂件气泡照常。
// 静默三类自动通知（今日预算 / 低余额 / 余额大幅波动）；计时到点是用户主动设定的一次性提醒，不受影响。
function quietRange(cfg) {
  if (!cfg || cfg.quietOn !== true) return null
  const re = /^(\d{1,2}):(\d{2})$/
  const a = re.exec(String(cfg.quietFrom || ''))
  const b = re.exec(String(cfg.quietTo || ''))
  if (!a || !b) return null
  const from = Number(a[1]) * 60 + Number(a[2])
  const to = Number(b[1]) * 60 + Number(b[2])
  if (from === to) return null // 起止相同视为未开启
  return { from, to }
}
function minutesNow(at) {
  const d = new Date(at)
  return d.getHours() * 60 + d.getMinutes()
}
function inQuietAt(r, at) {
  const cur = minutesNow(at)
  return r.from < r.to ? (cur >= r.from && cur < r.to) : (cur >= r.from || cur < r.to)
}
function inQuietHours(cfg) {
  const r = quietRange(cfg)
  return !!r && inQuietAt(r, Date.now())
}
// 本次免打扰的结束时刻（本地毫秒时间戳；不在时段内返回 0）。
// 补发要靠它排定时器，所以不能只回答「是/否」——按钟面算到 to 那一刻，
// 比固定 24h 轮询稳（改系统时间 / 夏令时都不会漂）。
function quietEndAt(cfg, nowMs) {
  const r = quietRange(cfg)
  if (!r) return 0
  const at = isFinite(Number(nowMs)) ? Number(nowMs) : Date.now()
  if (!inQuietAt(r, at)) return 0
  const d = new Date(at)
  d.setHours(Math.floor(r.to / 60), r.to % 60, 0, 0)
  // 跨午夜的时段（23:00–07:00）且当前已过 from：结束在明天
  if (r.from > r.to && minutesNow(at) >= r.from) d.setDate(d.getDate() + 1)
  return d.getTime()
}
// 「每天一次」类提醒在免打扰内被挡下时先记一笔，出时段后补发。
// 注释早就写着「出时段后仍会补发」，但那之前没有任何重试路径 —— 目标达成只在
// 「今日轮数跨过目标线」那一刻触发，错过就永远不再说。
// 只补同一天的：跨过零点再说「今日目标已达成」指的是昨天，会让人误读，直接作废。
let dailyPending = null // Map<kind, { text, day }>
let quietFlushTimer = null
function scheduleQuietFlush(cfg) {
  const now = Date.now()
  const endAt = quietEndAt(cfg, now)
  if (!endAt) return
  if (quietFlushTimer) clearTimeout(quietFlushTimer)
  quietFlushTimer = setTimeout(function () {
    quietFlushTimer = null
    const c = readConfig()
    // 时段被改长 / 时间被改：还在免打扰里就按新时段重排，别提前吵
    if (inQuietHours(c)) { scheduleQuietFlush(c); return }
    const day = todayKey()
    const pend = dailyPending
    dailyPending = null
    if (!pend) return
    for (const [kind, item] of pend) {
      if (!item || item.day !== day) continue
      if (!claimDailyNotice(kind)) continue
      notify(item.text, c)
    }
  }, Math.max(1000, endAt - now))
}
// 自动提醒的统一出口：免打扰时段记下待补发（不占用当天名额，出时段后补），
// 否则每天最多发一次（去重标记落账本）。
function notifyDaily(text, cfg, kind) {
  if (inQuietHours(cfg)) {
    if (!dailyPending) dailyPending = new Map()
    dailyPending.set(kind, { text: String(text || ''), day: todayKey() })
    scheduleQuietFlush(cfg)
    return
  }
  if (!claimDailyNotice(kind)) return // 今天已提醒过
  notify(text, cfg)
}
// 即时通知出口：只受免打扰时段约束，不占用「每天一次」的名额。
// 用于「余额大幅波动」这类一次性事件——每次发生都值得知道，不该被当天已发过的通知挡掉。
function notifyNow(text, cfg) {
  if (inQuietHours(cfg)) return
  notify(text, cfg)
}
// 今日预算：用量超过预算额时弹一次系统通知（同一天只弹一次）。
// 挂件气泡侧另有一条「超预算」提示，两者互不依赖：气泡可能正被计时/峰谷占用。
// 文案取设置页的「提醒文案」模板（与气泡同一份），换行合并成一行。
function maybeNotifyBudget(payload, cfg) {
  const budget = Number(cfg && cfg.budgetAmount) || 0
  const used = Number(payload && payload.todayUsage)
  if (!cfg || !cfg.budgetOn || budget <= 0) return
  if (!isFinite(used) || used <= budget) return
  notifyDaily(alertOneLine(alertFor(cfg, 'budget'), {
    used: moneyText(used, payload),
    budget: moneyText(budget, payload),
    over: moneyText(used - budget, payload),
  }), cfg, 'budget')
}
// 低余额预警：余额低于阈值时弹一次系统通知（同一天只弹一次）。
// 阈值 0 视为未设置；挂件侧同一条件还会变红并弹一次提醒气泡。文案同样取设置页模板。
function maybeNotifyLow(payload, cfg) {
  const th = Number(cfg && cfg.lowAlertAmount) || 0
  const bal = Number(payload && payload.totalBalance)
  if (!cfg || !cfg.lowAlertOn || th <= 0) return
  if (!isFinite(bal) || bal >= th) return
  notifyDaily(alertOneLine(alertFor(cfg, 'low'), {
    balance: moneyText(bal, payload),
    threshold: moneyText(th, payload),
  }), cfg, 'low')
}
// 余额大幅波动：单次采样余额下降 ≥ 阈值就通知。
// 不做「每天一次」去重——每次下降只会被采样到一次（基准随即更新），不会重复刷屏。
// 计不计入今日用量都通知，但文案区分：正常消费报今日已用，被防误判拦下的说明原因。
function maybeNotifyDrop(payload, cfg, drop, adjust) {
  const th = Number(cfg && cfg.dropAlertAmount) || 0
  const d = Number(drop) || 0
  if (!cfg || cfg.dropAlertOn !== true || th <= 0) return
  if (!(d >= th)) return
  const tail = adjust && adjust.why
    ? '（' + adjust.why + '，未计入今日用量）'
    : '，今日已用 ' + moneyText(payload && payload.todayUsage, payload)
  notifyNow('余额下降 ' + moneyText(d, payload) + tail, cfg)
}
// 每次成功采样后统一判定三类自动提醒（预算、低余额、大幅波动）
function maybeNotifyAlerts(payload, cfg, drop, adjust) {
  maybeNotifyBudget(payload, cfg)
  maybeNotifyLow(payload, cfg)
  maybeNotifyDrop(payload, cfg, drop, adjust)
}

// manual=true 表示用户主动点刷新（区别于 60s 自动轮询）：只有自动刷新才把
// 本次余额降幅写进 payload.change（挂件占位符 {change} 的数据源，见下）
async function getBalancePayload(manual) {
  const secrets = readSecrets()
  const payload = await fetchBalanceWith(secrets.apiKey)
  if (!payload.ok) return payload
  // 无论哪种用量模式，都先把余额观测记入账本（含赠送额/Key 指纹的防误判）
  const rec = recordLedgerUsage(Number(payload.totalBalance), payload.currency, {
    granted: payload.grantedBalance,
    toppedUp: payload.toppedUpBalance,
    keyId: keyFingerprint(secrets.apiKey),
  })
  const led = rec.ledger
  const cfg = readConfig()
  const full = Object.assign({}, payload)
  const nowSec = Math.floor(Date.now() / 1000)
  full.isPeak = isPeakTime(nowSec)
  // 跨年兜底：节假日表是手工维护的，当年未收录时记一次日志（不改变判定，只提示该更新表了）
  warnIfHolidayCalendarStale(nowSec)
  // 下次峰谷切换的绝对时刻（挂件按它显示「距峰时/谷时」倒计时，避免页面自己再实现一套时段规则）
  full.peakNextAt = nextPeakChangeAt(nowSec)
  // 本次采样的余额下降量（{change} 用）：仅自动刷新有意义（手动刷新是强制采样，会报虚假的 0/偏差值），
  // 非消费下降（赠送额到期，rec.adjust 非空）不算；正数=余额少了（与账本 drop 同号），页面加「-」，账本没落盘时界面能提示
  full.change = !manual && !rec.adjust ? Math.max(0, Number(rec.drop) || 0) : 0
  if (!rec.ok) full.ledgerSaveFailed = true
  if (cfg.usageMode === 'token' && secrets.platformToken) {
    const u = await fetchPlatformUsage(secrets.platformToken, cfg.tokenPrice)
    if (u && u.amount !== undefined) {
      full.todayUsage = u.amount
      full.usageMode = 'token'
      // 令牌模式今日已用以平台返回为准，不弹「这笔没算用量」
      full.adjust = null
      // 同步进账本与趋势图保持一致；写失败只影响留存，不据此判整次刷新失败
      if (!setTodayUsage(u.amount).ok) full.ledgerSaveFailed = true
      maybeNotifyAlerts(full, cfg, rec.drop, null)
      return full
    }
    // 平台令牌失败：回落记账
  }
  full.todayUsage = led.todayUsage
  full.todayAdjust = led.todayAdjust || 0
  full.usageMode = 'ledger'
  // adjust 只在「本次新采样判定出非消费下降」时非空，挂件气泡解释用
  full.adjust = rec.adjust
  maybeNotifyAlerts(full, cfg, rec.drop, rec.adjust)
  return full
}

function getBalance(force) {
  const now = Date.now()
  // force=true（手动点击刷新）跳过缓存，但仍在请求进行中时复用同一个 Promise
  if (!force && balanceCache && now - balanceCache.at < BALANCE_TTL_MS) {
    return Promise.resolve(balanceCache.payload)
  }
  if (balanceInFlight) return balanceInFlight
  balanceInFlight = getBalancePayload(!!force)
    .then((payload) => {
      if (payload.ok) {
        // 恢复检测：之前连续失败过，现在终于拉到了真实新数据
        if (balanceFailCount > 0) {
          payload.recovered = true
          balanceFailCount = 0
        }
        // 「未计入用量」提示只在真实新采样那一刻下发；缓存副本剥掉，
        // 避免 TTL 内复用/挂件重建推快照时重复弹气泡。change（{change} 占位符）同理：
        // 缓存副本归零，否则同一次降幅会在 TTL 内被反复当成「本轮变化」。
        // recovered 同理：它只属于「刚恢复」那一次，留在缓存里会让 25s 内重建的挂件再弹一次「网络恢复」
        const cached = Object.assign({}, payload)
        delete cached.adjust
        delete cached.recovered
        cached.change = 0
        balanceCache = { at: now, payload: cached }
        return payload
      }
      // stale 回落不算失败：用户仍看到旧余额，只是数据不新
      if (payload.transient && balanceCache) {
        return Object.assign({}, balanceCache.payload, { stale: true, error: payload.error })
      }
      // 真实失败（非 stale）：累加连续失败计数
      balanceFailCount++
      if (balanceFailCount >= 3) {
        payload.consecutiveFailures = balanceFailCount
      }
      return payload
    })
    .catch((err) => {
      // 抛错也是真实失败：同样计数，否则「连续失败」在异常路径下永远到不了阈值
      balanceFailCount++
      const payload = {
        ok: false,
        code: 'ERROR',
        error: '余额服务异常: ' + errMsg(err).slice(0, 200),
      }
      if (balanceFailCount >= 3) payload.consecutiveFailures = balanceFailCount
      return payload
    })
    .finally(() => { balanceInFlight = null })
  return balanceInFlight
}

// 最近一次成功的余额 payload（供挂件初始化时立即渲染）
function getCachedBalance() {
  return balanceCache ? balanceCache.payload : null
}
// 密钥/用量模式变更后强制重新拉取
function resetBalanceCache() {
  balanceCache = null
  balanceInFlight = null
  balanceFailCount = 0
}

module.exports = {
  fetchBalanceWith,
  fetchPlatformUsage,
  fetchModelBalance,
  refreshModels,
  getModelsPayload,
  modelMoney,
  checkUpdate,
  getBalance,
  getCachedBalance,
  resetBalanceCache,
  // 通知：每日一次去重（用于目标达成等只需提醒一次的场景）与立即通知
  notifyDaily,
  notifyNow,
  // 免打扰结束时刻推算（纯函数，导出给单测：补发定时器全靠它算准那一刻）
  quietEndAt,
  // 宿主侧到点扫描也要按同一套免打扰口径决定弹不弹系统通知（见 services.js）
  inQuietHours,
  // 纯函数，仅导出给单测：这几处取错值不会抛错，只会把余额显示错（见 test/api.test.mjs）
  pickBalanceInfo,
  pickPath,
  pathNum,
  modelBusinessError,
}

/*
 * 多厂商模型查询的纯解析层（CommonJS）。
 *
 * 为什么单独成文件：api.js 顶到 700 行体积棘轮，而下面这些函数**只吃响应体 / 配置对象**，
 * 不发请求、不写状态、不 require 宿主能力；拆出来既让 api.js 回到可通读的量级，
 * 也让单测能直接喂样例。
 *
 * 依赖：只 require constants 的 MODEL_MONEY_PREFIX（金额前缀），无其它依赖。
 */
const { MODEL_MONEY_PREFIX } = require('./constants')

// 按 'a.b[0].c' 取 JSON 路径；数组段也可按字段挑条目：'balance_infos[currency=CNY].total_balance'。
// 任一段缺失返回 undefined（与「取到 null」区分开）
function pickPath(obj, path) {
  const p = String(path == null ? '' : path).trim()
  if (!p) return undefined
  let cur = obj
  for (const seg of p.split('.')) {
    if (!seg || cur === null || cur === undefined) return undefined
    const m = /^([^[\]]*)((?:\[[^[\]]+\])*)$/.exec(seg)
    if (!m) return undefined
    if (m[1]) {
      if (typeof cur !== 'object') return undefined
      cur = cur[m[1]]
    }
    for (const raw of m[2] ? m[2].match(/\[[^[\]]+\]/g) || [] : []) {
      if (!Array.isArray(cur)) return undefined
      const key = raw.slice(1, -1).trim()
      const eq = key.indexOf('=')
      if (eq < 0) {
        if (!/^\d+$/.test(key)) return undefined
        cur = cur[Number(key)]
        continue
      }
      // 按字段挑条目：DeepSeek 的 balance_infos 会带多条币种、顺序不固定，按下标取可能拿到
      // 另一种币种的余额 —— 金额取错不会报错，只会把钱显示错。
      // 多条件用 & 连接、值用 | 列多选一：limits[type=TOKENS_LIMIT|CREDIT_LIMIT&unit=3]
      // —— 智谱额度数组顺序不保证（pro 账号 [0] 是 TIME_LIMIT），按位置取数必然出错
      const conds = []
      for (const raw2 of key.split('&')) {
        const seg = raw2.trim()
        if (!seg) continue
        const q = seg.indexOf('=')
        if (q < 0) return undefined
        conds.push([seg.slice(0, q).trim(), seg.slice(q + 1).trim().split('|').map((s) => s.trim())])
      }
      if (!conds.length) return undefined
      cur = cur.find((it) => it && typeof it === 'object' &&
        conds.every(([field, wants]) => wants.some((w) => String(it[field]) === w)))
    }
  }
  return cur
}
// 数值化取路径：null/undefined/空串一律当「没取到」——Number('') 是 0，直接用会把空值误判成 0
function pathNum(obj, path) {
  const v = pickPath(obj, path)
  if (v === undefined || v === null || v === '') return NaN
  const n = Number(v)
  return isFinite(n) ? n : NaN
}
// 重置时刻：接口可能给秒 / 毫秒 / 微秒时间戳或 ISO 字符串，统一归一到毫秒
function normResetAt(v) {
  if (v === undefined || v === null || v === '') return 0
  const s = String(v)
  if (/^\d+$/.test(s)) {
    const n = Number(s)
    if (!isFinite(n) || n <= 0) return 0
    if (n > 1e15) return Math.round(n / 1000) // 微秒
    return n > 1e12 ? Math.round(n) : Math.round(n * 1000) // 毫秒 / 秒
  }
  const t = Date.parse(s)
  return isFinite(t) ? t : 0
}
// 金额文案：CNY → '¥ 12.34'，USD → '$12.34'，其它币种 → '12.34 XXX'
function modelMoney(v, currency) {
  const fixed = (Number(v) || 0).toFixed(2)
  const pre = MODEL_MONEY_PREFIX[currency]
  return pre ? pre + fixed : fixed + ' ' + String(currency || '')
}
function modelAuthHeaders(model, key) {
  // 智谱那类接口不带 Bearer，Authorization 里直接放密钥
  return { Authorization: model.auth === 'raw' ? key : 'Bearer ' + key }
}
function resolveModelUrl(u, base) {
  return String(u || '').replace('{base}', String(base || '').replace(/\/+$/, ''))
}
// 从 HTTP 200 的响应体里提炼「业务层错误」：有些接口 key 不对或没订阅也返回 200，
// 真正的问题在 body 的 code/msg（如智谱未订阅 Coding Plan 返回「当前用户不存在coding plan」）。
// 不提炼的话用户只会看到笼统的「字段路径取不到数值」，误以为是自己路径写错
function modelBusinessError(data) {
  if (!data || typeof data !== 'object') return ''
  if (data.success === false || data.ok === false) {
    const e = data.error
    // error 可能是字符串也可能是 {message}（OpenAI 形态），直接 String 会得到 '[object Object]'
    const msg = data.msg || data.message || (typeof e === 'string' ? e : e && e.message) || 'success=false'
    return String(msg).slice(0, 120)
  }
  const code = Number(data.code)
  if (isFinite(code) && code !== 0 && code !== 200 && data.msg) return String(data.msg).slice(0, 120)
  if (typeof data.error === 'string' && data.error) return data.error.slice(0, 120)
  if (data.error && typeof data.error === 'object' && data.error.message) return String(data.error.message).slice(0, 120)
  return ''
}

// 单个额度窗口：三种接口形态统一归一成「已用百分比 + 重置时刻」。
// spec 既可以是模型的顶层字段，也可以是 windows[] 里的一项 —— 两者字段名相同
function quotaWindow(spec, data) {
  let usedPct = NaN
  if (spec.usedPctPath) usedPct = pathNum(data, spec.usedPctPath)
  else if (spec.remainPctPath) usedPct = 100 - pathNum(data, spec.remainPctPath)
  else if (spec.remainPath && spec.totalPath) {
    const r = pathNum(data, spec.remainPath)
    const t = pathNum(data, spec.totalPath)
    if (isFinite(r) && isFinite(t) && t > 0) usedPct = 100 - (r / t) * 100
  }
  if (!isFinite(usedPct)) return null
  return {
    usedPct: Math.max(0, Math.min(100, Math.round(usedPct * 10) / 10)),
    resetAt: spec.resetPath ? normResetAt(pickPath(data, spec.resetPath)) : 0,
  }
}
// 订阅额度。多窗口接口（OpenCode Go 的 5h/周/月、MiniMax 的 5h/周）走 model.windows；
// 此时首个窗口的值同时写到顶层 usedPct/resetAt —— 挂件主显示按单窗口取值，
// 不改成「多窗口」的话这些既有链路都不用动。
function parseModelQuota(model, data) {
  const specs = Array.isArray(model.windows) && model.windows.length ? model.windows : [model]
  const windows = []
  for (const s of specs) {
    const w = quotaWindow(s, data)
    if (w) windows.push({ key: String(s.key || ''), label: String(s.label || ''), usedPct: w.usedPct, resetAt: w.resetAt })
  }
  if (!windows.length) return { ok: false, error: '额度字段取不到数值，请检查「高级」里的字段路径' }
  return {
    ok: true,
    usedPct: windows[0].usedPct,
    resetAt: windows[0].resetAt,
    windows: windows,
    currency: model.currency,
  }
}

// 状态里的 windows 来自 dbStorage，可能被旧版本或手工改坏，取用前按形状过滤一遍
function normStateWindows(v) {
  if (!Array.isArray(v)) return null
  const out = []
  for (const w of v) {
    if (!w || typeof w !== 'object') continue
    const pct = Number(w.usedPct)
    if (!isFinite(pct)) continue
    out.push({ key: String(w.key || ''), label: String(w.label || ''), usedPct: pct, resetAt: Number(w.resetAt) || 0 })
  }
  return out.length ? out : null
}
// Codex 订阅窗口：同样来自 dbStorage，取用前按形状过滤（两个窗口都空就当没有）
function normStateCodexWindows(v) {
  if (!v || typeof v !== 'object') return null
  const one = (w) => {
    if (!w || typeof w !== 'object') return null
    const pct = w.usedPct === null || w.usedPct === undefined ? null : Number(w.usedPct)
    return {
      usedPct: isFinite(pct) ? pct : null,
      resetAt: Number(w.resetAt) || null,
      windowMinutes: Number(w.windowMinutes) || null,
      label: String(w.label || ''),
    }
  }
  const primary = one(v.primary)
  const secondary = one(v.secondary)
  if (!primary && !secondary) return null
  return {
    primary, secondary,
    planType: String(v.planType || ''),
    limitName: String(v.limitName || ''),
    reached: String(v.reached || ''),
  }
}

module.exports = {
  pickPath,
  pathNum,
  normResetAt,
  modelMoney,
  modelAuthHeaders,
  resolveModelUrl,
  modelBusinessError,
  quotaWindow,
  parseModelQuota,
  normStateWindows,
  normStateCodexWindows,
}

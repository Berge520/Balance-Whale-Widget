/*
 * settings 域模块：用量账本的读取 / 导出 / 导入（P1 宿主切面第十九域），
 * 以及「今日模型占比 / 手动校准」两键（第二十五域并入）。
 *
 * 原样从 settings.js 搬出（docs/spec/13-evolution.md §13.4），方法体一字未改。
 * 依赖只向上：store（账本读写）/ log / util，域内顶层 require；
 * 第二十五域并入的两键要读凭据与平台用量，故新增三样**由装配层注入**（回调一律箭头包，求值期不取能力层）：
 *   · readSecrets / readConfig —— 取平台 Token 与单价（store 叶子，可由域内 require，
 *     但两个方法体里原先就是直取 store，注入只为把「读哪份配置」集中到装配层，行为不变）
 *   · fetchPlatformUsage —— api 能力层：域内顶层 require 会把联网栈拖进设置页首屏，照约定注入
 * 刻意不收 `clearAllData`：它清的是**全部**存储项（凭据 / 素材 / 待办……），账本只是其中一项，
 * 属装配层编排职责，不放这里。
 */
const fs = require('fs')
const { logErr } = require('../log')
const {
  clampNum, readLedger, historyKeepDays, mergeLedgerHistory,
} = require('../store')
const { writeFileAtomicSync, errMsg } = require('../util')

// 近 N 天用量（含今日，缺失日期补 0），按日期升序。
// 上限 = 配置的账本保留天数（默认 365，最低 35）：设置页要算「本月汇总」，31 号那天窗口必须能回溯到 1 号。
function usageDays(days) {
  const n = clampNum(days, 1, historyKeepDays(), 7)
  const led = readLedger()
  const out = []
  const now = new Date()
  const p2 = (x) => String(x).padStart(2, '0')
  for (let i = n - 1; i >= 0; i--) {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
    const key = dt.getFullYear() + '-' + p2(dt.getMonth() + 1) + '-' + p2(dt.getDate())
    let usage = 0
    if (key === led.date) usage = typeof led.todayUsage === 'number' ? led.todayUsage : 0
    else if (typeof led.history[key] === 'number') usage = led.history[key]
    out.push({ date: key, usage: usage })
  }
  // 今日被防误判拦下、未计入用量的余额变动（赠送额到期等），供设置页说明展示
  return {
    currency: led.lastCurrency || 'CNY',
    days: out,
    todayAdjust: typeof led.todayAdjust === 'number' ? led.todayAdjust : 0,
    lastAdjustWhy: led.lastAdjustWhy || '',
    lastAdjustAt: led.lastAdjustAt || '',
    // 额度「不重置」口径的累计已用（归档累计 + 今天）
    cumUsed: (typeof led.quotaUsed === 'number' ? led.quotaUsed : 0)
      + (typeof led.todayUsage === 'number' ? led.todayUsage : 0),
  }
}

// 账本明细：区间内每日用量 + 当天「未计入用量的余额变动」与「手动校准」记录，供设置页按日展开。
// 明细日志（adjustLog / calibrateLog）由宿主跨天保留配置的保留天数，区间外查不到。
// 检索交给设置页本地做（数据一次拿全，输入即过滤，不用每次按键都过一次 IPC）。
function usageDetail(days) {
  const n = clampNum(days, 1, historyKeepDays(), 7)
  const led = readLedger()
  const p2 = (x) => String(x).padStart(2, '0')
  // 两条日志都带 ISO 时间戳，取前 10 位即日期
  const byDate = {}
  const collect = (list, build) => {
    for (const e of Array.isArray(list) ? list : []) {
      const at = e && typeof e.at === 'string' ? e.at : ''
      if (!at) continue
      const d = at.slice(0, 10)
      if (!byDate[d]) byDate[d] = []
      byDate[d].push(build(e, at))
    }
  }
  collect(led.adjustLog, (e, at) => ({
    at: at, kind: 'adjust', amount: Number(e.amount) || 0, why: String(e.why || ''),
  }))
  collect(led.calibrateLog, (e, at) => ({
    at: at, kind: 'calibrate', from: Number(e.from) || 0, to: Number(e.to) || 0,
  }))
  const now = new Date()
  const out = []
  let total = 0
  for (let i = n - 1; i >= 0; i--) {
    const dt = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i)
    const key = dt.getFullYear() + '-' + p2(dt.getMonth() + 1) + '-' + p2(dt.getDate())
    let usage = 0
    if (key === led.date) usage = typeof led.todayUsage === 'number' ? led.todayUsage : 0
    else if (typeof led.history[key] === 'number') usage = led.history[key]
    out.push({
      date: key,
      usage: usage,
      entries: (byDate[key] || []).sort((a, b) => (a.at < b.at ? -1 : 1)),
    })
    total += usage
  }
  return {
    currency: led.lastCurrency || 'CNY',
    days: out,
    total: Math.round(total * 10000) / 10000,
  }
}

// 解析用量 CSV → { rows: [{ date, usage }], invalid }。
// 兼容导出格式「日期,用量[,币种]」：UTF-8 BOM、CRLF/LF、表头行、日期分隔符 - / . 均可。
function parseUsageCsv(text) {
  const rows = []
  let invalid = 0
  const p2 = (x) => String(x).padStart(2, '0')
  const lines = String(text == null ? '' : text).replace(/^\ufeff/, '').split(/\r?\n/)
  for (const line of lines) {
    const s = line.trim()
    if (!s) continue
    const cells = s.split(',').map((c) => c.trim().replace(/^"(.*)"$/, '$1'))
    const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(cells[0] || '')
    if (!m) {
      // 表头（日期/date 开头）或注释行不计入非法行
      if (!/^(日期|date|时间)/i.test(cells[0] || '')) invalid++
      continue
    }
    const usage = Number(cells[1])
    if (!isFinite(usage) || usage < 0) { invalid++; continue }
    rows.push({ date: m[1] + '-' + p2(m[2]) + '-' + p2(m[3]), usage: usage })
  }
  return { rows, invalid }
}

// 导出近 N 天用量为 CSV（UTF-8 BOM，Excel 可直接打开）
function exportUsageCsv(days) {
  const { currency, days: rows } = usageDays(days)
  const lines = ['日期,用量,币种']
  for (const r of rows) lines.push(r.date + ',' + Number(r.usage || 0).toFixed(4) + ',' + currency)
  const csv = '\ufeff' + lines.join('\r\n') + '\r\n'
  let filePath
  try {
    filePath = utools.showSaveDialog({
      title: '导出账本用量',
      defaultPath: 'whale-usage-' + rows[rows.length - 1].date + '.csv',
      buttonLabel: '保存',
      filters: [{ name: 'CSV 文件', extensions: ['csv'] }],
    })
  } catch (err) {
    logErr('[whale][csv] 打开保存框失败', err && err.message)
    return { ok: false, error: '无法打开保存对话框：' + errMsg(err) }
  }
  if (!filePath) return { ok: false, canceled: true }
  // 原子写：CSV 是用户拿去对账的，写一半（磁盘满 / 被占用）会留下半份文件，Excel 打开像「少了几天」
  const w = writeFileAtomicSync(filePath, csv, 'utf8')
  if (!w.ok) {
    logErr('[whale][csv] 写入失败', filePath, w.error)
    return { ok: false, error: '写入文件失败：' + w.error }
  }
  return { ok: true, path: filePath }
}

// 导入用量 CSV（与导出格式一致：日期,用量[,币种]）：弹系统打开框 → 解析 → 合并进账本历史。
// 同日以导入值覆盖；只保留最近 30 天；不影响当天实时记账基准。
function importUsageCsv() {
  let picked
  try {
    picked = utools.showOpenDialog({
      title: '导入账本用量',
      buttonLabel: '导入',
      filters: [{ name: 'CSV 文件', extensions: ['csv'] }],
      properties: ['openFile'],
    })
  } catch (err) {
    logErr('[whale][csv] 打开选择框失败', err && err.message)
    return { ok: false, error: '无法打开文件选择框：' + errMsg(err) }
  }
  const filePath = Array.isArray(picked) ? picked[0] : picked
  if (!filePath) return { ok: false, canceled: true }
  let text
  try {
    text = fs.readFileSync(filePath, 'utf8')
  } catch (err) {
    logErr('[whale][csv] 读取失败', filePath, err && err.message)
    return { ok: false, error: '读取文件失败：' + errMsg(err) }
  }
  const { rows, invalid } = parseUsageCsv(text)
  if (!rows.length) {
    return { ok: false, error: '未解析到有效数据：需要「日期,用量」两列，日期形如 2026-09-10' }
  }
  const r = mergeLedgerHistory(rows)
  return { ok: true, path: filePath, imported: r.imported, invalid: invalid, kept: r.kept, from: r.from, to: r.to }
}

// ── 「今日模型占比 / 手动校准」两键的装配（P1 切面第二十五域并入） ──
// 这四样由装配层注入，原因见文件头。`let` 而不是参数直取：方法体与搬出前逐字相同，
// 靠一次赋值把注入值绑到原来的名字上，避免「搬一次代码顺手改一遍引用」引入行为漂移。
let readConfig
let readSecrets
let calibrateTodayUsage
let fetchPlatformUsage

// 今日各模型金额占比（按金额降序），供设置页「今日模型占比」。只走令牌模式：
// 记账模式只有总额没有模型明细（余额接口不给），返回 error 由页面提示。
function todayModels() {
  const token = readSecrets().platformToken
  if (!token) return Promise.resolve({ ok: false, error: '未配置平台 Token' })
  return fetchPlatformUsage(token, readConfig().tokenPrice).then((r) => {
    // fetchPlatformUsage 的 'no usage' 不是错误，而是「接口连通、当天没消耗」的空态标记
    // （与 testPlatformToken 同口径）。若当错误透传，页面会显示「读取失败：no usage」，
    // 用户以为插件坏了 —— 所以这里必须转成 ok:true 的空列表。
    if (r && r.error === 'no usage') return { ok: true, models: [], amount: 0, tokens: 0 }
    if (r && r.error) return { ok: false, error: r.error }
    return {
      ok: true,
      models: (r && r.byModel) || [],
      amount: (r && r.amount) || 0,
      tokens: (r && r.tokens) || 0,
    }
  })
}

// 手动校准今日已用（记账模式）：只改当天累计、留校准记录，不动余额基准
function calibrate(amount) {
  return calibrateTodayUsage(amount)
}

// 工厂：装配层在求值期调用一次并传入惰性代理。
// 之所以用工厂而不是顶层 require：`fetchPlatformUsage` 会把联网栈拖进设置页首屏（与 dsh 族同理），
// 照 P1 约定「需要能力层就由装配层注入」，域模块自己不 require api
module.exports = (deps) => {
  readConfig = deps.readConfig
  readSecrets = deps.readSecrets
  calibrateTodayUsage = deps.calibrateTodayUsage
  fetchPlatformUsage = deps.fetchPlatformUsage
  return {
    usageDays,
    usageDetail,
    parseUsageCsv,
    exportUsageCsv,
    importUsageCsv,
    getUsageHistory(days) {
      return usageDays(days)
    },
    getUsageDetail(days) {
      return usageDetail(days)
    },
    getTodayModels: todayModels,
    calibrateTodayUsage: calibrate,
  }
}

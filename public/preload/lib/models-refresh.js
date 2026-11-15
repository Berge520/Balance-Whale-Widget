/*
 * 多厂商模型的批量刷新（CommonJS）。
 *
 * 为什么单独成文件：刷新链路要写清「为什么并发、为什么还要排队」；
 * api.js 已顶到体积棘轮上限（白名单只缩不涨），留在里面只能靠删注释腾位置。
 *
 * 依赖方向：只 require 更下层的 constants / log / util / store，**不 require api**（否则成环）；
 * 「查询单个模型」与「低余额预警」这两个 api 内部函数由 createModelsRefresh 注入。
 */
const { MODEL_STALE_MS, MODEL_REFRESH_CONCURRENCY } = require('./constants')
const { errMsg, mapLimit, serialQueue } = require('./util')
const {
  readSecrets, keyFingerprint, readConfig, readModelState, writeModelState, todayKey,
} = require('./store')

// 刷新一批模型的运行时状态：查询 → 余额差估算今日已用 → 低余额预警 → 落库。
// want 省略 = 全部；force=false 时距上次拉取不足 MODEL_STALE_MS 的跳过（挂件菜单打开时的懒加载）。
// 内置 DeepSeek 不在这里 —— 它走 api.js 的 getBalance 链路。
//
// 两段式：先并发取数、再按**原顺序**统一合并、只落一次盘。
// 并发砍掉「N 个往返相加」的等待；合并与写盘保持串行，语义与逐条刷新完全一致
// （不会边刷边写，也不会两批并发读改写同一份状态而丢更新）。
async function run(task, deps) {
  const cfg = readConfig()
  const list = Array.isArray(cfg.models) ? cfg.models : []
  const secrets = readSecrets()
  const st = readModelState()
  const today = todayKey()
  const jobs = []
  for (const m of list) {
    if (task.want && task.want.indexOf(m.id) < 0) continue
    const cur = st[m.id] && typeof st[m.id] === 'object' ? st[m.id] : {}
    const at = typeof cur.at === 'number' ? cur.at : 0
    if (!task.force && at && Date.now() - at < MODEL_STALE_MS) continue
    jobs.push({ m, cur })
  }
  // 单条查询本身以 { ok:false } 报错；这里再兜一层：真抛出来也只让这一条失败，不带崩整批
  const results = await mapLimit(jobs, MODEL_REFRESH_CONCURRENCY, (j) =>
    deps.fetchModelBalance(j.m, secrets.models[j.m.id]).catch((err) => ({ ok: false, error: errMsg(err) })))
  for (let i = 0; i < jobs.length; i++) {
    const m = jobs[i].m
    const cur = jobs[i].cur
    const r = results[i] || { ok: false, error: '查询失败' }
    // 瞬时失败（目前只有「Codex 首次扫描没赶上 2.5s 预算」这一条）不覆盖状态：
    // 旧 token / 窗口仍然有效，覆盖成错误会让挂件在扫描期间闪一下「统计失败」，
    // 而 at 一写又会让 force=false 的懒加载在 MODEL_STALE_MS 内跳过重试
    if (!r.ok && r.transient) continue
    const next = Object.assign({}, cur, { at: Date.now(), currency: m.currency, date: today })
    if (!r.ok) {
      next.error = r.error
      st[m.id] = next
      continue
    }
    next.error = ''
    if (r.tokens !== undefined) {
      // Codex 本地会话统计：没有金额与额度，只存 token 数（今日 / 本月）
      next.tokens = r.tokens
      next.monthTokens = r.monthTokens
      // 订阅窗口（5h / 周）：跟着本地统计一起刷新，挂件说明行与设置页模型行都要用；
      // 换成 API-key 计费后日志里不再有快照，这里要清掉旧值，否则挂件会一直显示过期的窗口
      if (r.codexWindows) next.codexWindows = r.codexWindows
      else delete next.codexWindows
      delete next.balance
      delete next.todayUsage
      delete next.prevBalance
      delete next.usedPct
      delete next.resetAt
      delete next.windows
    } else if (r.balance !== undefined) {
      // 今日已用：本插件拦不到对话，只能按余额差估算（挂件上带 ~ 标记）
      let used = cur.date === today && typeof cur.todayUsage === 'number' ? cur.todayUsage : 0
      // 换 Key 防护：模型 id 不变但密钥换了（设置页直接改密钥），两边余额不可比。
      // 若不认指纹，新 Key 余额低于旧 Key 时会凭空记出一笔巨额「今日已用」——
      // 与全局账本 keyChanged 同一根因，这条链路此前漏了。
      const keyId = keyFingerprint(secrets.models[m.id])
      const keyChanged = !!(cur.keyId && keyId && cur.keyId !== keyId)
      if (keyChanged) used = 0
      else if (cur.date === today && typeof cur.prevBalance === 'number' && cur.prevBalance > r.balance) {
        used += cur.prevBalance - r.balance
      }
      next.balance = r.balance
      next.todayUsage = Math.round(used * 10000) / 10000
      next.prevBalance = r.balance
      if (keyId) next.keyId = keyId
      delete next.usedPct
      delete next.resetAt
      delete next.windows
      const th = Number(m.lowAlertAmount) || 0
      if (m.lowAlertOn && th > 0 && r.balance < th && cur.lowNotifiedOn !== today &&
          deps.notifyModelLow(m, r.balance, th, cfg)) {
        next.lowNotifiedOn = today
      }
    } else {
      next.usedPct = r.usedPct
      next.resetAt = r.resetAt
      if (Array.isArray(r.windows)) next.windows = r.windows
      else delete next.windows
      delete next.balance
      delete next.todayUsage
      delete next.prevBalance
    }
    st[m.id] = next
  }
  writeModelState(st)
  return st
}

// 合并排队中的请求：ids 取并集（want 为 null 表示全部），force 只升不降
function mergeWant(a, b) {
  if (!b.want) a.want = null
  else if (a.want) for (const id of b.want) if (a.want.indexOf(id) < 0) a.want.push(id)
  a.force = a.force || b.force
}

module.exports = function createModelsRefresh(deps) {
  // 同一时刻只跑一批：菜单懒加载、设置页「刷新全部」、全局快捷键可能同时打进来，
  // 并发的读改写会互相覆盖状态、也会把同一批请求打两遍，合并成一轮补跑即可
  const queue = serialQueue((task) => run(task, deps), mergeWant)
  return {
    refreshModels(ids, force) {
      // want 复制一份：mergeWant 会原地往里 push，不能碰调用方的数组
      const want = Array.isArray(ids) && ids.length ? ids.slice() : null
      return queue({ want, force: !!force })
    },
  }
}

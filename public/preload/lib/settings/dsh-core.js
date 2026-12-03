/*
 * settings 域模块：dsh 核心生命周期 / 版本 / profile 写锁 / Node 目录选择（「开发者」Tab 主卡）。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改。
 *
 * 依赖照约定由装配层注入：
 *   · `dsh` —— dsh 核心的惰性代理（300KB+，装配层持有 lazyRequire，本模块不得 require dsh 族）
 *   · `dshHome` —— 取自 dsh-backup 的「.dsh 主目录」推导（dsh 核心刻意不导出 dshPrefix，
 *     经 Proxy 取到 undefined 会静默失效，见 dsh.js 导出表注释）
 *   · `ticket` / `path` / `util.homeDir` 是叶子，域内顶层 require
 *
 * 十三条 + 两个包装：
 *   · 状态与生命周期：dshStatus / dshProgress / dshStart / dshStop / dshRestart / dshUpdate
 *   · 版本与说明：dshListVersions / dshLoadNotes
 *   · 维护：dshClearLog / dshRemovePlugin / dshCleanNpxCache
 *   · profile 写锁：dshLockStale / dshLockClear
 *   · Node 目录：dshPickNodeDir（只回票号，真实路径不出宿主）
 *
 * 三条硬约定：
 *   ① `dshStatus` 会顺手探一次端口（异步），但 `dshProgress` **绝不探** —— 安装/更新期间前端
 *      1Hz 刷进度，复用 dshStatus 会每秒起一个 netstat 子进程。
 *   ② `dshLockClear` 不信任调用方传来的旧结论，由 `dsh.dshLockClear` 内部重新校验。
 *   ③ `dshPickNodeDir` 只回票号 + 目录名；用 `utools` 全局而不是解构，桩环境里与装配层同口径。
 */
const path = require('path')
const { logErr } = require('../log')
const { errMsg } = require('../util')
const ticket = require('../path-ticket')
// Node 目录票号只认用途字符串 'dsh-node'，票池是 path-ticket 模块内的单例（与签发方无关）。
// 解析侧（resolveNodeDirTicket）在 dsh-export.js，两处用的是同一个字面量，改这里必须同改那边
const NODE_DIR_KIND = 'dsh-node'

// shellOpen 的域内私有副本：装配层那个是同文件里的局部函数，既不能 require 也不能循环引回装配层。
// 逻辑照抄（空路径先拦 —— 否则会打开默认位置，看着像成功实则没定位到）。只服务 dshOpenHome
function shellOpen(p, tag) {
  if (!p) return { ok: false, path: '' }
  try { utools.shellOpenPath(p); return { ok: true, path: p } } catch (err) { logErr('[whale][shell] 打开失败', tag, err && err.message); return { ok: false, path: p } }
}

// profile 写锁默认落在哪个 profile：与 dsh-backup / dsh-isolate / dsh-patch 同一口径（默认 'web'）。
//
// ⚠️ 默认值只能收敛在**这一层**：dsh.js 的 dshLockStale 对空 / 非法 profile 一律直接拒绝
//    （绝不回落到任意路径，见 test/dsh-lock.test.mjs 的边界用例），那是有意的安全收口。
//    而界面调 services.dsh.lockStale() 时不带参数，域层若不兜底就会把 undefined 透下去 ——
//    实测（2026-12-04）：点「清理残留写锁」直接报「检测失败：profile 名不合法：undefined」，
//    功能完全不可用。兜底放这里，核心的严格判据不动。
const DEFAULT_DSH_PROFILE = 'web'
function profileOf(opts) {
  // 兼容两种形态：{ profile } 对象（对外 API 的契约）与裸字符串（内部/防御性调用）
  const raw = typeof opts === 'string' ? opts : (opts && opts.profile)
  const p = String(raw == null ? '' : raw).trim()
  return p || DEFAULT_DSH_PROFILE
}

module.exports = ({ dsh, dshHome }) => ({
  // ──────────────────────────────────────────────
  // AI coding assistant（dsh，面向开发者用户）
  // ──────────────────────────────────────────────
  // 状态快照：运行中/pid/地址/模式/Node 目录与版本/错误/日志
  // 顺手触发一次端口探测（异步），这样「打开设置页/刷新状态」就能看到外部 dsh 的真实状态
  dshStatus() {
    try { dsh.probePort(() => {}) } catch (err) {}
    return dsh.snapshot()
  },
  // 轻量进度：只回 { lastCmd, log }，**不探端口**。
  // ⚠️ 安装/更新期间前端要 1Hz 刷新进度，若复用 dshStatus() 会每秒起一个 netstat 子进程 ——
  //    几分钟下来白起几百次，与进度显示毫无关系。所以单开这条零副作用的通道。
  dshProgress() {
    return dsh.progress()
  },
  dshStart() {
    return dsh.start()
  },
  dshStop() {
    return dsh.stop()
  },
  // 重启要等旧进程退出，结果通过回调异步更新（返回当前快照）
  dshRestart() {
    const cur = dsh.snapshot()
    dsh.restart(() => {})
    return cur
  },
  dshUpdate() {
    return dsh.update()
  },
  dshOpenWeb() {
    return dsh.openWeb()
  },
  // 查询可用版本列表（结果通过状态快照的 versions 字段回传，稍后刷新状态即可看到）
  dshListVersions() {
    return dsh.listVersions()
  },
  // 取「实装版本 → 目标版本」区间的更新说明（结果经快照的 notes 字段回传）。
  // 独立成一条：版本列表可以从磁盘缓存立刻回显，说明要联网，两者不该互相等。
  dshLoadNotes(force) {
    return dsh.loadNotes(force === true)
  },
  dshClearLog() {
    return dsh.clearLog()
  },
  // 删除插件目录里的那份 dsh（有全局安装时用不到它）
  dshRemovePlugin() {
    return dsh.removePluginDsh()
  },
  // 清理 npx 缓存里含 dsh 的历史副本（旧版本留下的）
  dshCleanNpxCache() {
    return dsh.cleanNpxCaches()
  },
  // ── dsh profile 写锁：孤儿锁检测（只读）与清理（用户确认后调用）──
  // 背景：dsh 的 <profile>/package.json.lock 在进程被强杀后会永久残留（上游不做回收），
  // 之后该 profile 的装/卸/更新/market 全部死锁。检测侧只读，不清算；
  // 清理侧会**重新校验**（详见 dsh.js 的 dshLockClear），不信任这里传来的旧结论。
  dshLockStale(opts) {
    return dsh.dshLockStale(profileOf(opts))
  },
  dshLockClear(opts) {
    return dsh.dshLockClear(profileOf(opts))
  },
  // 选择 Node.js 安装目录并校验（目录里必须有 node 可执行文件）
  dshPickNodeDir() {
    let picked
    try {
      picked = utools.showOpenDialog({
        title: '选择 Node.js 安装目录',
        buttonLabel: '选择',
        properties: ['openDirectory'],
      })
    } catch (err) {
      logErr('[whale][dsh] 打开 Node 目录选择框失败', (err && err.message) || '')
      return { ok: false, error: '无法打开目录选择框：' + errMsg(err) }
    }
    const dir = Array.isArray(picked) ? picked[0] : picked
    if (!dir) return { ok: false, canceled: true }
    if (!dsh.nodeInDir(dir)) return { ok: false, error: '该目录下没有 node 可执行文件，请选择 Node.js 的安装目录（如 D:\\nodejs）' }
    // 只回票号（真实路径不出宿主）与目录名（界面提示用）
    return { ok: true, ticket: ticket.issuePersistent(NODE_DIR_KIND, dir), dirName: path.basename(dir) }
  },
  // 打开插件那份 dsh 的安装目录（= .dsh 主目录，与备份 / profile 同一套推导）
  dshOpenHome() {
    return shellOpen(dshHome(), 'dsh')
  },
})

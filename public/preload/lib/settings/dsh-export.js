/*
 * settings 域模块：dsh 全量导出（计划书 §6.2 导出域）的宿主实现。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改，
 * 只是把「装配层对象字面量里的几个方法」换成「域模块里的函数声明 + 导出」。
 * 依赖只向上（log / util / path-ticket），**不得 require settings** —— 否则成环。
 *
 * dsh 一族（dsh-export / dsh）本来在装配层是惰性代理：这里**不 require 它们**，由装配层在
 * 函数体内把 `dshExport` / `dsh` 传进来，惰性语义才保持不变（见 §13.4 第二域的约定）。
 *
 * 与 dsh-backup 域的分工：那边是**快照**（白名单 3 文件 / 为了回滚 patch），
 * 这边是**导出**（全量 / 为了打包带走）。两者并存，别互相替代。
 */
const path = require('path')
const { logErr } = require('../log')
const { errMsg } = require('../util')
const ticket = require('../path-ticket')

// 上次导出成功时登记的票号（只有 dshExportCreate 写、dshExportReveal 读并清空）。
// 放模块作用域而不是返回值里：页面根本不该拿到「能定位哪个文件」的凭据
let lastExportTicket = ''

// 导出前预检：不写盘，只回报「会备多少 / 会排除什么」，尤其要让用户先看到凭据被排除
//
// running 字段：探测 3080 上有没有 dsh，供界面提示「先退出 dsh 再导出」。
// why 要提示：会话文件（JSONL）是**追加写**的，边跑边读可能读到半条记录；且导出前后
// 文件集在变，包内容不自洽。另外 dsh 若正在写 patch，导出的配置也可能是中间态。
//
// ⚠️ 为什么不新增 IPC 通道：本项目 3080 探测已有现成的 dsh.probePort + dsh.snapshot
//     （诊断 / 状态卡都在用），这里只是把结论顺带塞进预览结果 —— 符合 D14「不重复造能力」。
// ⚠️ 为什么不自己起 netstat：probePort 内部有全局单例 + busy 排队 + 6s 超时 + 父链归属
//     判定（Windows 下 spawn 有 cmd 中间层），自己再写一份必然与状态卡口径漂移。
// ⚠️ 探测是异步的（netstat 要 100–300ms），但 previewExport 是同步的纯文件统计 ——
//     所以**先给同步结果，探测完再回填**，不让用户为一句提示多等一次。返回 Promise，
//     调用方（设置页）本来就走 await/可选链，同步返回的结构照常可用。
function dshExportPreview(dshExport, dsh, opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  let base
  try {
    base = dshExport.previewExport({ includeCred: o.includeCred === true, skipModules: o.skipModules !== false })
  } catch (err) {
    logErr('[whale][dsh-export] 预检失败', (err && err.message) || '')
    return { ok: false, error: '预检失败：' + errMsg(err) }
  }
  // 探测失败（拿不到端口信息）时不写 running 字段 —— 界面据此显示「无法确认」而不是
  // 谎报「没在跑」。宁可少一句提示，也不能让用户以为可以放心导
  return new Promise((resolve) => {
    let settled = false
    const finish = (info) => {
      if (settled) return
      settled = true
      resolve(Object.assign({}, base, { running: info }))
    }
    // 探测自身的超时兜底：probePort 是 6s，这里再兜一层防它回调不回来（诊断模块同款做法）
    const timer = setTimeout(() => finish(null), 8000)
    try {
      dsh.probePort(() => {
        clearTimeout(timer)
        try {
          const snap = dsh.snapshot()
          // 三种「在跑」都算：
          //   · snap.running   —— 本插件启的那份在跑
          //   · snap.external  —— 别的终端里跑的 dsh（externalPid 内部已做命令行判定）
          //   · snap.ready     —— 本插件这份已开始监听（running 为真时一般也成立，兜底）
          const running = !!(snap.running || snap.external || snap.ready)
          finish({
            running: running,
            // pid / 名字只在「确定有」时才给：真 dsh 的判据由 dsh.js 统一持有，
            // 这里不自己判一遍，避免两处口径漂移（诊断模块的教训）
            pid: running ? (Number(snap.portPid) || Number(snap.externalPid) || Number(snap.pid) || 0) : 0,
            name: String(snap.portName || snap.externalName || ''),
            // 端口被**非 dsh** 程序占用：也有写文件风险，但性质不同（不是 dsh 在写），
            // 所以单独给字段让界面用不同措辞，不与「dsh 在跑」混为一谈
            other: String(snap.portOther || ''),
            self: !!snap.running,
          })
        } catch (err) {
          logErr('[whale][dsh-export] 读取 dsh 运行状态失败', (err && err.message) || '')
          finish(null)
        }
      })
    } catch (err) {
      clearTimeout(timer)
      logErr('[whale][dsh-export] dsh 运行探测调用失败', (err && err.message) || '')
      finish(null)
    }
  })
}

// 导出全量包。**不接受页面传路径**（uTools 审核 1.16.0：渲染层传入的路径不得直接用于写盘）——
// 落点一律由本函数弹保存对话框自己拿；成功后登记一张票供 dshExportReveal() 无参定位
function dshExportCreate(dshExport, opts) {
  const o = opts && typeof opts === 'object' ? opts : {}
  if (!dshExport.dshHome()) return { ok: false, error: '找不到 dsh 配置目录（$DSH_HOME 与 ~/.dsh 都不存在）' }
  let outPath
  try {
    outPath = utools.showSaveDialog({
      title: '导出 dsh 全量备份',
      defaultPath: path.join(String(utools.getPath('downloads') || ''), 'dsh-backup-' + dshExport.stampOf() + '.zip'),
      filters: [{ name: 'Zip 压缩包', extensions: ['zip'] }],
    })
  } catch (err) {
    return { ok: false, error: '无法打开保存对话框：' + errMsg(err) }
  }
  if (!outPath) return { ok: false, canceled: true, error: '' }
  outPath = String(outPath)
  if (!/\.zip$/i.test(outPath)) outPath += '.zip' // 手输名字可能没后缀（filters 只过滤、不强制）
  const writeTicket = ticket.issue('dsh-export', outPath) // 下面 exportAll 只认票号；意外抛出仍要兜住（主体只包了写盘）
  let r = null
  try {
    r = dshExport.exportAll({ outPath: writeTicket, includeCred: o.includeCred === true, skipModules: o.skipModules !== false })
  } catch (err) {
    logErr('[whale][dsh-export] 导出失败', errMsg(err))
    return { ok: false, error: '导出失败：' + errMsg(err) }
  }
  if (!r || !r.ok) return r || { ok: false, error: '导出失败' }
  // 只有真成功才登记；对外用 outPath，不暴露票号语义
  lastExportTicket = ticket.issue('dsh-export', r.exportPath || outPath)
  return Object.assign({}, r, { outPath: r.exportPath })
}

// 定位导出包：只认上次成功导出登记的那张票，页面无法指定任意路径
function dshExportReveal() {
  const p = lastExportTicket ? ticket.consume('dsh-export', lastExportTicket) : ''
  lastExportTicket = ''
  if (!p) return { ok: false, error: '没有可定位的导出包，请先导出一次' }
  try {
    utools.shellShowItemInFolder(p)
    return { ok: true }
  } catch (err) {
    logErr('[whale][dsh-export] 打开所在文件夹失败', (err && err.message) || '')
    return { ok: false, error: '打开失败：' + errMsg(err) }
  }
}

module.exports = { dshExportPreview, dshExportCreate, dshExportReveal }

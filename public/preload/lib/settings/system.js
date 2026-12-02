/*
 * settings 域模块：系统交互（设置页「关于与更新」「外观·设置页视觉」与各处复制 / 日志入口）。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改。
 * 依赖只向上（api / market-link / log），域内顶层 require，无需注入。
 *
 * 七个方法：checkUpdate / openSystemAnimationSettings / openExternal / redirectToMarket /
 * copyText / getDebugLog / openLogFile。
 * 日志文件的定位沿用装配层同款「空路径先拦」包装（see shellOpenPath）。
 *
 * 两条硬约定，搬文件时别丢：
 *   ① openExternal 是**宿主打开外链的唯一出口**，白名单（marketLink.safeWebUrl）必须留在这一层；
 *   ② getDebugLog 必须处理日志轮转：主文件只剩轮转头时改读 .1，否则用户拿到一份几乎空的日志。
 */
const fs = require('fs')
const os = require('os')
const { checkUpdate } = require('../api')
const marketLink = require('../market-link')
const { logErr, logPath, shouldPersist } = require('../log')

// shellOpenPath 包装。空路径必须先拦：会打开默认位置，看着像成功实则没定位到。
// 装配层的 openDir / dshOpenHome 仍有同款包装；此处是域内私有副本，只服务 openLogFile。
function shellOpenPath(p, tag) {
  if (!p) return { ok: false, path: '' }
  try {
    utools.shellOpenPath(p)
    return { ok: true, path: p }
  } catch (err) {
    logErr('[whale][shell] 打开失败', tag, err && err.message)
    return { ok: false, path: p }
  }
}

module.exports = {
  // force=false 命中缓存；force=true 立即联网检查
  checkUpdate(force) {
    return checkUpdate(!!force)
  },
  // 打开系统「动画效果 / 减少动态效果」设置页（Windows 10/11 路径不同）
  openSystemAnimationSettings() {
    if (process.platform === 'darwin') {
      try {
        const uri = 'x-apple.systempreferences:com.apple.preference.universalaccess'
        utools.shellOpenExternal(uri)
        return { ok: true, uri: uri }
      } catch (err) {
        logErr('[whale][shell] 打开 macOS 辅助功能设置失败', err && err.message)
        return { ok: false, error: '无法打开系统设置' }
      }
    }
    if (process.platform !== 'win32') return { ok: false, error: '当前系统不支持自动跳转，请手动打开系统设置' }
    let build = 0
    try {
      const ver = String(process.getSystemVersion ? process.getSystemVersion() : os.release()).split('.')
      build = Number(ver[2] || 0)
    } catch (err) {}
    const uris = build >= 22000
      ? ['ms-settings:easeofaccess-visualeffects', 'ms-settings:easeofaccess-display']
      : ['ms-settings:easeofaccess-display', 'ms-settings:easeofaccess-visualeffects']
    for (const uri of uris) {
      try {
        utools.shellOpenExternal(uri)
        return { ok: true, uri: uri }
      } catch (err) {
        logErr('[whale][shell] 打开系统动画设置失败', uri, err && err.message)
      }
    }
    return { ok: false, error: '无法打开系统设置' }
  },
  // 系统默认浏览器打开外链（下载页跳转）。⚠️ 宿主打开外链唯一出口，白名单必须在这一层：
  // shellOpenExternal 对 `file:` 是「交给系统壳执行」而非「打不开」，而市场链接来自第三方目录。
  openExternal(url) {
    const u = marketLink.safeWebUrl(url)
    if (!u) {
      logErr('[whale][shell] 拒绝打开非 http(s) 外链', String(url).slice(0, 120))
      return false
    }
    try {
      utools.shellOpenExternal(u)
      return true
    } catch (err) {
      logErr('[whale][shell] 打开外链失败', u, err && err.message)
      return false
    }
  },
  // 让 uTools 底座跳到「插件应用市场」并搜索指定关键词（失败返回 false，由设置页兜底走浏览器）：
  // redirect(label) 传入非本插件指令的名称时，底座查不到已装插件会降级为「跳市场并搜索该名称」。
  // 不用「小鲸鱼余额挂件」：用户很可能已装本插件，会命中自身指令直接打开自己，改用不可命中指令的词
  redirectToMarket(keyword) {
    try {
      return !!utools.redirect(String(keyword || ''), '')
    } catch (err) {
      logErr('[whale][market] 跳转插件市场失败', keyword, err && err.message)
      return false
    }
  },
  // 复制文本到剪贴板（用于引导用户把指令名粘贴到 uTools「全局功能」）
  copyText(text) {
    try {
      utools.copyText(String(text || ''))
      return true
    } catch (err) {
      return false
    }
  },
  // 诊断日志（同步落盘到插件数据目录 logs/whale-debug.log，进程被 uTools 结束也不丢）。只返回末尾部分，
  // 免得整份日志撑爆剪贴板/界面。超 1MB 会轮转：主文件清空重建、真内容进 .1 —— 若只读主文件，
  // 用户拿到的是一份几乎空的日志，故主文件只剩轮转头时改读 .1
  getDebugLog() {
    const LOG_FILE = logPath()
    if (!LOG_FILE) return { path: '', text: '', on: shouldPersist() }
    let text = ''
    try {
      text = fs.readFileSync(LOG_FILE, 'utf8')
      // 轮转刚发生时主文件只有『已轮转』头一行；把上一份取回来更有诊断价值
      if (text.split('\n').length <= 2) {
        try {
          const prev = fs.readFileSync(LOG_FILE + '.1', 'utf8')
          if (prev) return { path: LOG_FILE + '.1', text: prev.slice(-20000), on: shouldPersist() }
        } catch (err) {}
      }
    } catch (err) { text = '' }
    // on = 落盘开关当前是否打开。正式版默认关，此时文件不存在是**预期**的，
    // 设置页要据此提示「诊断日志未开启，先打开再复现」而不是显示「没有日志」
    return { path: LOG_FILE, text: text.slice(-20000), on: shouldPersist() }
  },
  // 用系统默认程序打开日志文件（便于人工查看/另存）
  openLogFile() {
    const p = logPath()
    if (!p) return { ok: false, path: '' }
    return shellOpenPath(p, 'log')
  },
}

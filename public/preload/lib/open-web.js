/**
 * 通用「用 uTools 内置浏览器打开网址」（被 ipc.js 的 whale:open-builtin 引用）。
 *
 * ⚠️ 为什么用 ubrowser 而不是 createBrowserWindow（2026-11-11 实测，与 dsh-web.js 同一结论）：
 *   定制窗口（createBrowserWindow）第一参只能是插件包内 html 的相对路径，在线页面要显示
 *   得先建壳页再导航，而定制窗口实例上探不到可用的导航方法（win.webContents.loadURL 报
 *   is not a function）；uTools 官方给「用内置浏览器打开网页」的入口是 utility:
 *     utools.ubrowser.goto(url).run(窗口选项) → 可视化浏览器窗口，直接就是目标页。
 *   run() 返回后再没有后续操作时，窗口若处于隐藏状态会被 uTools 销毁，故窗口选项必须
 *   显式 show: true（默认即 true，这里写死以免将来被改默认值坑到）。
 *
 * 为什么不直接复用 dsh-web.js：它的整条链是 dsh 专用（取认证 Cookie 注入 + Chromium 108
 * polyfill + 状态回读），开普通网站用不到也犯不着 —— 这里只做「goto + run + 失败回落
 * 系统浏览器」一件事，失败判定与 dsh-web 同款（老版本 uBrowser 不返 Promise 按已发起算；
 * 用户自己先关窗不算失败，不再往系统浏览器弹一次）。
 *
 * 依赖方向：只依赖 log。不要 require 回 dsh 一族的任何模块（会成环）。
 */
const { log, logErr } = require('./log')

// uBrowser 窗口选项：对话页是桌面布局，800×600 太小
const WIN_OPTS = { show: true, title: 'DeepSeek', width: 1200, height: 800, center: true }

// 回退系统默认浏览器。返回是否成功（不抛）
function openExternal(url, reason) {
  try {
    utools.shellOpenExternal(url)
    log('[whale][open] 已用系统浏览器打开', url)
    return true
  } catch (err) {
    logErr('[whale][open] 打开失败', url, (reason ? reason + '；' : '') + (err && err.message))
    return false
  }
}

// 看到过 release() 被调用（release 只在用户关窗时才为真，且每个会话各自一份）
function userClosed() {
  const ub = utools.ubrowser
  try {
    return !!(ub && ub.release && ub.release())
  } catch (err) {
    // 预期分支：旧版 uBrowser 没有 release / 调用抛错 —— 当作「不是用户关的」（与 dsh-web 同款）
    return false
  }
}

/**
 * 用 uTools 内置浏览器打开 url，不可用 / 启动失败 / 加载失败时回落系统浏览器。
 * 返回 true 表示「已发起」（内置浏览器的最终成败异步，日志留痕），false 表示全失败。
 * @param {string} url 调用方负责校验过 http(s)
 */
function openUrlInBuiltin(url) {
  const ub = utools.ubrowser
  if (!ub || typeof ub.goto !== 'function') {
    return openExternal(url, '当前 uTools 不支持内置浏览器')
  }
  let req
  try {
    req = ub.goto(url).run(WIN_OPTS)
  } catch (err) {
    // 同步抛通常是链式 API 本身不可用，直接换系统浏览器
    logErr('[whale][open] 内置浏览器启动失败', url, err && err.message)
    return openExternal(url, err && err.message)
  }
  if (!req || typeof req.then !== 'function') {
    // 老版本 uBrowser 不返 Promise：没法确认结果，按「已发起」算，不额外回退（免得开两遍）
    log('[whale][open] 内置浏览器已发起（老版本 uBrowser 无回执）', url)
    return true
  }
  req.then(
    () => log('[whale][open] 内置浏览器已打开', url),
    (err) => {
      // 用户等不及、自己先把窗口关了也会走到这里 —— 此时不该再往系统浏览器弹一次
      if (userClosed()) return
      logErr('[whale][open] 内置浏览器加载页面失败', url, err && err.message)
      openExternal(url, '内置浏览器打开失败')
    }
  )
  return true
}

module.exports = { openUrlInBuiltin }
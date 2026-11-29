/**
 * uBrowser 窗口复用 + 连点保护（open-web.js 与 dsh-web.js 共用）。
 *
 * ⚠️ 为什么需要（真机报障两次，症状同形）：
 *   `utools.ubrowser.goto(url).run(窗口选项)` 每次都是**新建一个窗口** —— 用户连点几下就是几个
 *   一样的页面叠在一起。挂件菜单「对话页」和「dsh → 打开 Web UI」都踩过这个坑。
 *   官方给的另一条路是 `run(uBrowserWindowId)`：把操作投进**已有**窗口执行，id 从
 *   `utools.getIdleUBrowsers()` 取（只列**空闲**窗口）。
 *
 * ⚠️ 为什么还要一道连点锁：正在加载的窗口不算空闲、**不会**出现在 getIdleUBrowsers() 里。
 *   用户第一下点完、页面还在加载时再点一下，按「已开」判断不出来，就会建出第二个窗口 ——
 *   这正是「越点越多」最常见的形态。故建窗期间按站点记一笔，同站点的重复请求直接吞掉
 *   （那个窗口本来就会自己显示出来，不算「点了没反应」）。
 *
 * 只做「找 / 顶到前台 / 锁」三件事，怎么建窗、怎么回落浏览器仍归调用方。
 * 依赖方向：只依赖 log。不要 require el 的同族模块，也不要 require 回调用方（会成环）。
 */
const { log, logErr } = require('./log')

// 正在建窗的站点 origin。run() 结算（成功 / 失败）即释放。
const opening = new Set()
// 锁的保险上限：run() 的 Promise 万一既不 resolve 也不 reject（页面卡死），不能让该站点
// 永久锁成「点了没反应」—— 到点自动释放，最坏结果只是又允许开一个窗口。
const OPEN_LOCK_MS = 15000

// 取 origin；非法 URL 返回空串（空串一律不复用，宁可新建也不误认别人的窗口）
function originOf(url) {
  try {
    return new URL(url).origin
  } catch (err) {
    return ''
  }
}

// 空闲 uBrowser 窗口列表。旧版 uTools 没这个 API / 调用抛错 → 空表（等于不支持复用，走新建）
function idleWindows() {
  try {
    const list = utools.getIdleUBrowsers()
    return Array.isArray(list) ? list : []
  } catch (err) {
    return []
  }
}

/**
 * 找「已经开着的、指向同一站点的」uBrowser 窗口实例；没有则返回 null。
 *
 * 按 **origin** 比而不是整条 URL：同一站点的不同路径仍算同一个窗口，别的站点
 * （如 dsh Web UI 的 127.0.0.1:port）绝不会被误认。只列空闲窗口 —— 用户关掉后
 * 它被 uTools 销毁，自然扫不到 → 下次新建。
 * @param {string} url 目标地址
 * @returns {{id:number, url:string}|null}
 */
function findOpened(url) {
  const origin = originOf(url)
  if (!origin) return null
  const list = idleWindows()
  for (let i = 0; i < list.length; i++) {
    const win = list[i]
    if (win && win.id && originOf(win.url) === origin) return win
  }
  return null
}

/**
 * 把已开的窗口顶到前台。返回 true = 已复用（调用方不必再新建）。
 *
 * 只投一个 `show()` 操作，**不 goto**：页面现场（正在打的字、登录态、聊天记录）全留着，
 * 这正是「第二次点不该重开一个新窗口」的要害。失败一律不新建（新建就成了用户抱怨的
 * 两个窗口）：窗口本来就在，用户自己也能找到它。
 * @param {number} id uBrowser 窗口 id
 * @param {string} url 只用于日志
 */
function revealOpened(id, url) {
  const ub = utools.ubrowser
  if (!ub || typeof ub.show !== 'function') {
    // 旧版 uBrowser 没有 show()：窗口本来就开着，没有别的办法把它举起来，按「已复用」算
    log('[whale][ubwin] 复用已开窗口（当前 uTools 无 show()）', url)
    return true
  }
  try {
    const req = ub.show().run(id)
    if (req && typeof req.then === 'function') {
      req.then(
        () => log('[whale][ubwin] 已开窗口顶到前台', url),
        (err) => logErr('[whale][ubwin] 顶起已开窗口失败', url, err && err.message)
      )
    }
    return true
  } catch (err) {
    // 同步抛通常是链式 API 本身不可用；此时新建也不算多开（那窗口多半已跟着失效）
    logErr('[whale][ubwin] 复用窗口抛错，改为新建', url, err && err.message)
    return false
  }
}

// 该站点是否正在建窗（连点保护用）
function isOpening(origin) {
  return !!origin && opening.has(origin)
}

/**
 * 标记「该站点开始建窗」，返回释放函数（可重复调用）。
 * 调用方在 run() 结算、同步抛错、取 Cookie 失败转外部浏览器等所有出口都要调一次。
 * @param {string} origin
 * @returns {() => void}
 */
function beginOpen(origin) {
  if (!origin) return function () {}
  opening.add(origin)
  let released = false
  const timer = setTimeout(function () { end() }, OPEN_LOCK_MS)
  // 不要因为这道锁把 Node 进程留住（测试里也会挂住）
  if (timer && typeof timer.unref === 'function') timer.unref()
  function end() {
    if (released) return
    released = true
    clearTimeout(timer)
    opening.delete(origin)
  }
  return end
}

module.exports = { originOf, findOpened, revealOpened, isOpening, beginOpen }

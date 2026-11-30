/*
 * dsh 崩溃自动重启（叶子模块，持有自己的状态，零 require）
 *
 * 为什么独立成文件：判定 + 计数 + 退避调度是多条仲裁的组合，单测要逐条钉住；
 * 塞进 dsh.js 会撞它的行数棘轮（只缩不涨）。这里把 crashRetries / crashTimer / quitting /
 * autoRestart 四个状态也收在工厂闭包里，dsh.js 只持有一个 guard 实例、在几个关键点调一行。
 *
 * 依赖方向：零 require。start / 日志从 createCrashGuard 的参数注入，便于无桩单测。
 */

const CRASH_MAX_RETRIES = 3
const CRASH_BACKOFF_MS = [1000, 2000, 4000]
const CRASH_RESET_MS = 60 * 1000

/** 纯判定：只读入参，返回 { restart, why }。任何「有计划的退出」命中都不重启。 */
function shouldAutoRestart(s, exit) {
  const st = s && typeof s === 'object' ? s : {}
  const ex = exit && typeof exit === 'object' ? exit : {}
  if (st.autoRestart !== true) return { restart: false, why: '开关关闭' }
  if (st.stopping) return { restart: false, why: '用户主动结束' }
  if (st.quitting) return { restart: false, why: '插件退出流程' }
  if (st.busy) return { restart: false, why: '正在更新' }
  if (st.restartWatching) return { restart: false, why: '重启/更新等待中' }
  if (ex.code === 0 || ex.code == null || ex.code === '') return { restart: false, why: '正常退出' }
  if (/EADDRINUSE|address already in use|端口.*占用|占用/i.test(ex.logTail || '')) {
    return { restart: false, why: '端口占用（配置错误，重启无效）' }
  }
  if ((st.crashRetries || 0) >= CRASH_MAX_RETRIES) return { restart: false, why: '已达重试上限' }
  return { restart: true, why: '异常退出' }
}

/**
 * 建一个崩溃重启守卫。deps: { getState, start, pushLog, logErr, isRestarting }
 * getState() 返回调用方实时状态对象（读 stopping/busy/child，用于仲裁与定时器复查）。
 * 返回的方法由 dsh.js 在 configure / start / exit / stop / stopOnQuit 各调一行。
 */
function createCrashGuard(deps, backoff) {
  const delays = backoff || CRASH_BACKOFF_MS
  let autoRestart = false
  let crashRetries = 0
  let crashTimer = null
  let quitting = false

  function cancel() {
    if (crashTimer) { clearTimeout(crashTimer); crashTimer = null }
  }
  function configure(on) {
    autoRestart = on === true
    if (!autoRestart) { cancel(); crashRetries = 0 }
  }
  function onStart(fromCrash) {
    cancel()
    if (!fromCrash) crashRetries = 0 // 崩溃重启保留计数，否则 3 次上限失效
  }
  function onQuit() { quitting = true; cancel() }

  function schedule(n) {
    cancel()
    const delay = delays[Math.min(n, CRASH_MAX_RETRIES) - 1] || delays[delays.length - 1]
    deps.pushLog('dsh 异常退出，' + (delay / 1000) + 's 后自动重启（第 ' + n + '/' + CRASH_MAX_RETRIES + ' 次）')
    crashTimer = setTimeout(() => {
      crashTimer = null
      const s = deps.getState()
      if (s.child || s.stopping || quitting || !autoRestart) return
      deps.pushLog('dsh 自动重启：第 ' + n + ' 次')
      deps.start({ fromCrash: true })
    }, delay)
    if (crashTimer && typeof crashTimer.unref === 'function') crashTimer.unref()
  }

  // 退出总入口：info = { code, logTail, wasStopping, ranMs }
  function onExit(info) {
    const ex = info || {}
    const s = deps.getState()
    if ((ex.ranMs || 0) >= CRASH_RESET_MS && crashRetries > 0) {
      deps.pushLog('dsh 稳定运行超过 ' + Math.round(CRASH_RESET_MS / 60000) + ' 分钟后退出，重置崩溃计数')
      crashRetries = 0
    }
    const verdict = shouldAutoRestart({
      autoRestart, stopping: ex.wasStopping, quitting, busy: s.busy,
      restartWatching: !!(deps.isRestarting && deps.isRestarting()), crashRetries,
    }, { code: ex.code, logTail: ex.logTail })
    if (verdict.restart) {
      crashRetries += 1
      schedule(crashRetries)
    } else if (verdict.why === '已达重试上限' && autoRestart && !ex.wasStopping) {
      s.error = 'dsh 连续崩溃 ' + CRASH_MAX_RETRIES + ' 次，已停止自动重启。请检查配置或点「更新」重装'
      deps.pushLog(s.error)
      deps.logErr('[whale][dsh] 连续崩溃达上限，停止自动重启')
    } else if (autoRestart && ex.code !== 0 && ex.code != null && !ex.wasStopping) {
      deps.pushLog('dsh 异常退出未自动重启：' + verdict.why)
    }
    return verdict
  }

  return { configure, onStart, onExit, onQuit, cancel }
}

module.exports = {
  shouldAutoRestart,
  createCrashGuard,
  __crashConfig() { return { max: CRASH_MAX_RETRIES, backoff: CRASH_BACKOFF_MS.slice(), resetMs: CRASH_RESET_MS } },
}

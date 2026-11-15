/*
 * 挂件计时运行态缓存（纯内存叶，零依赖、可无桩单测）。
 *
 * 为什么要有它：挂件页的计时只在 `timerPersistOn` 开启时才落 `whale:timer`。关掉持久化后
 * 计时只活在页面内存里，宿主 `readTimer()` 恒为空，于是设置页「试播」的计时闸门形同虚设
 * —— 宿主回「已发送」，挂件页却因 `timerActive()` 静默丢弃；「已到点未处理」这一态在落库
 * 数据里更是没有对应语义（不能硬顶掉：`hideBubble()` 会 `clearTimerDone()`，丢掉到点结论
 * 与休息动作条）。所以让页面在状态变化时经 `whale:timer-state` 回推一份运行态，宿主缓存在
 * 这里，读时与落库态取并集。ipc.js 写、settings.js 读；不落盘、不引任何模块。
 */
let live = { running: false, paused: false, finished: false }
// 气泡此刻被谁占着（'' = 空闲）。计时 / 提醒 / 拖拽 / 试播都会整段顶掉或作废试播队列
// （挂件页 showRemindBubble / showTimerBubble / 拖拽分支里的 `bubblePreviewItems = null`），
// 不先挡就会「已发送」却看不到气泡。不并进三布尔：那是计时专用语义，三种运行态讲不清
let occupy = ''

// 归一化页面回推：只认 true，缺字段 / 脏值一律 false（旧页面不会污染）
function setWidgetTimerState(raw) {
  const r = raw && typeof raw === 'object' ? raw : {}
  live = { running: r.running === true, paused: r.paused === true, finished: r.finished === true }
  // 占用态单独记：三元组没变时整条推送会被去重，占用仍可能单独变化
  if (typeof r.occupy === 'string') occupy = r.occupy
}

// 页面重载 / 关闭时清空：新页面 init 后会重新回推，残留旧态会误挡试播
function resetWidgetTimerState() {
  live = { running: false, paused: false, finished: false }
  occupy = ''
}

// 与落库态（readTimer 的结果，可能为 null）取并集：任意一路说「忙」就算忙。
// finished 只信页面回推 —— 落库态里「到点」与「计时中」分不开。
function widgetTimerState(timer) {
  const t = timer && typeof timer === 'object' ? timer : {}
  const running = t.running === true || live.running
  const paused = t.paused === true || live.paused
  const finished = live.finished
  return { running, paused, finished, active: running || paused || finished, occupy }
}

module.exports = { setWidgetTimerState, resetWidgetTimerState, widgetTimerState }

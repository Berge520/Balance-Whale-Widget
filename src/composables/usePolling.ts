/*
 * 设置页的通用轮询器：start 幂等（先停再起）、stop 可重复调用、页面隐藏时跳过本轮。
 *
 * 为什么单独成文件：它被「任务栏 / 挂件显隐」与 useDsh 的 dsh 状态两处共用，
 * 原定义夹在 App.vue 中段并以参数下传给 useDsh —— 抽成独立模块后两边引同一份实现。
 * 不碰任何域状态，故无外部触点需要注入。
 */
export function usePolling(fn: () => void, ms: number, immediate = false) {
  let timer = 0
  const stop = () => { if (timer) { window.clearInterval(timer); timer = 0 } }
  const start = () => {
    stop()
    if (immediate) fn()
    timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') fn() }, ms)
  }
  return { start, stop }
}

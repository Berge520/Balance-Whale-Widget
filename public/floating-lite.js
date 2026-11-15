/*
 * 极简模式的定时器调度（IIFE，挂 window.WhaleLite）。
 *
 * 为什么单独成文件：floating-page.js 卡在 6269 行棘轮上，这段调度逻辑写进去会超限；
 * 而它本身不碰任何页面状态，只是「按当前模式建 / 拆一组 setInterval」。
 *
 * 背景：挂件页有两处常驻重定时器 —— 1s 的气泡 TTL 巡检（同时驱动下班倒计时 / 计时圈）
 * 与 2.5s 的光标探测（菜单按钮悬停自愈）。极简模式下这两件事都不需要，留着就是白耗 CPU。
 *
 * 契约：sync(lite, specs) —— lite=true 时清空全部定时器；否则按 specs（[fn, ms] 列表）重建。
 * 幂等：重复调用会先清再建，所以配置变更时可以直接再调一次（不必判断当前状态）。
 */
(function () {
  var timers = []
  function clearAll() {
    for (var i = 0; i < timers.length; i++) clearInterval(timers[i])
    timers = []
  }
  function sync(lite, specs) {
    clearAll()
    if (lite) return
    for (var i = 0; i < specs.length; i++) {
      var fn = specs[i][0]
      var ms = specs[i][1]
      if (typeof fn === 'function' && ms > 0) timers.push(setInterval(fn, ms))
    }
  }
  window.WhaleLite = { sync: sync }
})()

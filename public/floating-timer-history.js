/*
 * 菜单「最近」行（专注计时历史，IIFE，挂 window.WhaleTimerHistory）。
 *
 * 为什么单独成文件：floating-page.js 卡在 6262 行棘轮上，这段渲染 + 去重写进去超额；
 * 而它只需要四样外来物，且**全是纯数据 / 纯 DOM**，不碰页面其它状态。
 *
 * 契约：create({ host, fmtHm, max }) → { setStats, push, render }
 *   host  —— 承载这一行的容器元素（由调用方建好、插到菜单里，本模块不管布局）
 *   fmtHm —— 时间戳 → 'HH:MM'，由调用方传入（同名工具的单一来源仍在 floating-page.js）
 *   max   —— 「最近」最多留几条
 * 状态全部封闭在闭包里：focusStats（宿主推来的今日轮数快照）与 recentDone（会话列表，
 * 最新在前、本次运行内有效）。调用方不必持有，也就没法出现「页面那份和这里那份不一致」。
 */
(function () {
  function create(opts) {
    var o = opts || {}
    var host = o.host
    var fmtHm = o.fmtHm
    var max = o.max > 0 ? o.max : 3
    var stats = null
    var done = []

    // 整行不占位：两样都空时 display:none，有内容才出现
    function render() {
      host.textContent = ''
      // 今日轮数来自宿主按本地零点算好的快照（跨零点重推）
      var today = stats && stats.summary ? stats.summary.today : null
      var hasToday = !!(today && today.r > 0)
      if (!done.length && !hasToday) { host.style.display = 'none'; return }
      host.style.display = ''
      var cap = document.createElement('span')
      cap.className = 'dshwv-timer-hist-cap'
      cap.textContent = hasToday ? '今日 ' + today.r + ' 轮 · ' + today.m + ' 分' : '最近'
      cap.title = hasToday
        ? '今天完成的专注轮数与分钟（倒计时走完才算一轮，休息与中途放弃不计）'
        : '最近结束的计时（来自专注记录，最多显示 ' + max + ' 条）'
      host.appendChild(cap)
      for (var i = 0; i < done.length; i++) {
        var s = done[i]
        var mins = s.m >= 1 ? s.m : 1
        var chip = document.createElement('span')
        chip.className = 'dshwv-timer-hist-item' + (s.b ? ' dshwv-timer-hist-break' : '') + (s.a ? ' dshwv-timer-hist-a' : '')
        // 文案顺序：时长 → 结束时刻；休息轮加「休」，中途放弃加「· 弃」
        chip.textContent = (s.b ? '休 ' : '') + mins + ' 分 · ' + fmtHm(s.t) + (s.a ? ' · 弃' : '')
        var tip = []
        tip.push(s.b ? '休息' : (s.k === 'up' ? '正计时' : s.k === 'at' ? '定时刻' : '倒计时'))
        if (s.s > 0 && s.s <= s.t) tip.push(fmtHm(s.s) + '–' + fmtHm(s.t))
        tip.push(mins + ' 分钟')
        if (s.a) tip.push('中途放弃')
        if (s.todoText) tip.push('待办：' + s.todoText)
        chip.title = tip.join(' · ')
        host.appendChild(chip)
      }
    }

    // 今日轮数快照：只存不渲染之外的判断，跨零点由宿主重推
    function setStats(d) { stats = d || null; render() }

    // 重复推送同一条（id 相同）直接忽略，避免同一笔记两遍
    function push(s) {
      if (!s || !s.t) return
      var id = String(s.id || ('t' + s.t))
      for (var i = 0; i < done.length; i++) {
        if (String(done[i].id || ('t' + done[i].t)) === id) return
      }
      done.unshift(s)
      if (done.length > max) done.length = max
      render()
    }

    return { setStats: setStats, push: push, render: render }
  }
  window.WhaleTimerHistory = { create: create }
})()

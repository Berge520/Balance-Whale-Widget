/*
 * settings 域模块：专注统计的只读视图（设置页「用量与账本」卡）。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改。
 * 依赖只向上（constants / store / focus），**不得 require settings** —— 否则成环。
 * 「窗口天数」的夹取（1–366，缺省取 FOCUS_STATS_DAYS）是设置页与挂件共用的口径，
 * 只在这里写一次，避免两个入口各自归一、越拆越漂。
 */
const { FOCUS_STATS_DAYS } = require('../constants')
const { readFocus, todayKey } = require('../store')
const { summarize: summarizeFocus, listSessions } = require('../focus')

function normDays(days) {
  return Math.max(1, Math.min(366, Math.round(Number(days) || FOCUS_STATS_DAYS)))
}

module.exports = {
  // 专注统计汇总：series 只覆盖最近 days 天（默认 7），total 与图上柱对得上。
  // todayByTodo 是「今天每条待办各几轮」，待办列表按它显示今日徽标（历史 rounds 是终身累计）
  focusStats(days) {
    const n = normDays(days)
    const s = summarizeFocus(readFocus(), todayKey(), n)
    return {
      series: s.series, today: s.today, total: s.total, streak: s.streak, days: n,
      todayByTodo: s.todayByTodo || {},
    }
  },
  // 最近 days 天（默认 FOCUS_STATS_DAYS）的专注会话明细，按时间倒序；只读，不联网
  focusSessions(days) {
    const n = normDays(days)
    return listSessions(readFocus(), todayKey(), n)
  },
}

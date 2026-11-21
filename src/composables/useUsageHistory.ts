/*
 * 设置页「用量趋势」的父级账本快照与刷新入口。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 卡片本体（区间切换 / 图表 / 本月汇总 / 明细 / 额度 / 模型占比 / 校准）在 views/UsageView.vue，
 * 这里只留「父级生命周期与其它卡片也要用到的」部分：账本快照（usageHistory / usageCurrency，
 * 通知卡与清除数据后回显也要读）、金额格式化、拉取入口（窗口聚焦 / 挂载 / 恢复备份后要主动刷新）。
 *
 * 外部触点全部注入：
 *   - 保留天数走 getter：读的是父级 cfg 的实时值，不在构造期固化
 *   - 宿主能力按函数形状注入（getUsageHistory），不传整个 services
 */
import { ref } from 'vue'
import { pad2 } from '../utils/format'

export function useUsageHistory(opts: {
  getHistoryKeepDays: () => number
  getUsageHistory?: (days: number) => any
}) {
  // 模板 ref：卡片内的「今日额外变动 / 累计已用 / 明细」由父级驱动回填
  const usageViewRef = ref<{ applyHistory: (h: any) => void; refreshTodayModels: () => void } | null>(null)
  const usageHistory = ref<Array<{ date: string; usage: number }>>([])
  const usageCurrency = ref('CNY')

  function fmtMoney(v: number) {
    const num = Number(v) || 0
    return usageCurrency.value === 'CNY' ? '¥ ' + num.toFixed(2) : num.toFixed(2) + ' ' + usageCurrency.value
  }

  // 时间戳 → 'HH:mm'（与宿主 util.hhmm 同口径）。用量卡多处「条目 / 校准时间」列共用，
  // 留作单一来源按 props 下传，避免各 view 各写一份补零拼装。
  function hhmm(ts: number): string {
    const d = new Date(ts)
    return pad2(d.getHours()) + ':' + pad2(d.getMinutes())
  }

  // 用量趋势：令牌模式下挂件刷新后今日总量会写入账本，
  // 因此导入后、切用量模式、以及本窗口重新获得焦点时都要重新拉一次趋势。
  // 一次拉满保留天数（宿主上限），区间截取与图表渲染都在 UsageView 内做。
  function refreshHistory() {
    const h = opts.getUsageHistory?.(opts.getHistoryKeepDays())
    if (h && Array.isArray(h.days)) {
      usageHistory.value = h.days
      usageCurrency.value = h.currency || 'CNY'
    }
    // 卡片内的「今日额外变动 / 累计已用 / 明细」也要回填（父级是这些数据的唯一入口）
    usageViewRef.value?.applyHistory(h)
  }

  // 卡片内的模型占比拉取：父级在窗口聚焦 / 挂载后要主动触发一次
  function refreshTodayModels() {
    usageViewRef.value?.refreshTodayModels()
  }

  return { usageViewRef, usageHistory, usageCurrency, fmtMoney, hhmm, refreshHistory, refreshTodayModels }
}

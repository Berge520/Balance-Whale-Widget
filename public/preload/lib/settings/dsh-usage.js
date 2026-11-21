/*
 * dsh 本地用量统计（P1 宿主切面第十八域）：读 $DSH_HOME（默认 ~/.dsh）下 dsh-usage 的账本
 * 与会话投影缓存，按天 / 模型聚合。
 *
 * 依赖：`dsh-usage` 属 dsh 一族（按约定域内不得顶层 require），由装配层注入惰性代理。
 * 这里只做薄转发 —— 聚合与缓存（5s memo + 磁盘缓存）全在 `lib/dsh-usage.js` 里，
 * 装配层另有「按项清除本地数据」也要清这份缓存，故装配层拿注入对象直接调，
 * 本模块的 `clearDshUsageCache` 只服务门面同名方法。
 */
module.exports = function createDshUsageDomain({ dshUsage }) {
  return {
    dshUsageSummary() {
      return dshUsage.dshUsageSummary()
    },
    clearDshUsageCache() {
      return dshUsage.clearDshUsageCache()
    },
  }
}

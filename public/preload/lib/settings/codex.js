/*
 * settings 域模块：Codex 本地会话统计（设置页「Codex 会话统计」卡）。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改。
 * 依赖只向上（codex 叶子），域内顶层 require，无需注入。
 *
 * 读 ~/.codex/sessions 下的 rollout JSONL，按天 / 模型聚合。扫描已改成异步（见 lib/codex.js
 * 的「快照层」），给设置页两个入口：
 *   · codexSummary()       直接 await 一次真实扫描（「刷新」按钮要最新数字）
 *   · codexSummaryCached() 同步取快照（首帧渲染用，过期也会立刻返回，后台补）
 */
const codex = require('../codex')

module.exports = {
  async codexSummary() {
    return codex.codexSummary()
  },
  codexSummaryCached() {
    return codex.codexSummaryCached()
  },
  // 「按项清除本地数据」里「账本」一项要用它连缓存一起清，故由装配层直接调用本域方法
  clearCodexCache() {
    return codex.clearCodexCache()
  },
}

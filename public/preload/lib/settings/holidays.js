/*
 * settings 域模块：法定节假日表（内置表 ∪ 联网覆盖层）的宿主实现。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改。
 * 依赖只向上（holidays），**不得 require settings** —— 否则成环。
 * holidays 是不含网络初始化副作用的轻量叶子（内置表 + 覆盖层读写），顶层 require 安全，
 * 不需要装配层注入惰性代理。
 */
const holidays = require('../holidays')

module.exports = {
  // 节假日表状态（内置年份 / 是否已联网更新过 / 覆盖年份 / 拉取时间）
  holidayStatus() {
    return holidays.status()
  },
  // 手动联网更新节假日表（当年 + 次年）：**只在用户点击时**发起，不自动联网。
  // 失败不抛异常，返回 { ok:false, error } 由设置页展示
  holidayUpdate() {
    return holidays.update()
  },
  // 清除联网覆盖层，回到纯内置表
  holidayClear() {
    return holidays.clear()
  },
}

/*
 * settings 域模块：首次运行引导的两键（P1 宿主切面第二十四域）。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4），方法体一字未改。
 * 依赖只向上：store（配置与凭据读取 / 配置写回），域内顶层 require，无需装配层注入。
 * **不得 require settings** —— 否则成环。
 *
 * 为什么单独成域：这两键只回答「要不要弹引导」与「关掉引导」，与账本 / 模型 / 素材无关：
 *   · 判据要同时看配置与凭据（老用户升级上来 guideDone 未置位，但 API Key 早已填好，
 *     不该再被引导一次；新装用户两者都满足）
 *   · 收尾只写一个配置键
 * 搬出前它夹在凭据转发与用量转发之间，改一处要跨几十行核对。
 */
const { readConfig, patchConfig, readSecrets } = require('../store')

module.exports = {
  // 是否需要弹「首次运行引导」：配置里的 guideDone 没置位，且凭据里还没填 API Key
  needFirstRunGuide() {
    return readConfig().guideDone !== true && !readSecrets().apiKey
  },
  // 结束首次运行引导：无论用户是「保存凭据」还是「跳过」，都置位 guideDone，之后不再弹
  finishFirstRunGuide() {
    patchConfig({ guideDone: true })
    return readConfig().guideDone
  },
}

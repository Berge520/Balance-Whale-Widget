/*
 * settings 域模块：备份 / 恢复（设置页「备份与恢复」卡）。
 *
 * 从 settings.js 原样搬出（docs/spec/13-evolution.md §13.4 · P1 宿主切面），方法体一字未改。
 * 依赖只向上（backup / log / bubbles），**不得 require settings** —— 否则成环。
 *
 * 与前面几个域不同的是 `backupApply` 收尾要「让恢复立刻生效」：推气泡 / 推待办 / 推专注统计，
 * 恢复设置或窗口位置后重建挂件。这些都属装配层的闭包与能力层（widget / ipc），
 * 故照 todo 的**工厂注入**办法传入。六个回调在工厂执行时只存引用、不调用，
 * 且装配层传的是箭头函数 —— 外面包一层，免得求值期就去取能力层（破惰性纪律）。
 */
const backup = require('../backup')
const { logErr } = require('../log')

module.exports = function createBackupDomain(deps) {
  const {
    sendToWidget, getBubbleData, pushTodo, emitTodoChange, pushFocusStats, emitFocusChange,
    resetBalanceCache, winAlive, destroyWidget, ensureWidget,
  } = deps

  return {
    // 导出：设置 / 账本 / 窗口位置 / 计时；opts.secrets=true 时用 opts.password 加密后才写入凭据
    backupExport(opts) {
      return backup.exportBackup(opts)
    },
    // 选择备份文件并解析出预览（不写任何数据）
    backupPick() {
      return backup.pickBackup()
    },
    // 按勾选项恢复（同名覆盖）；设置或窗口位置被恢复后重建挂件，让它立刻生效
    backupApply(opts) {
      const r = backup.applyBackup(opts)
      const appliedList = (r && r.applied) || []
      // 气泡图配图恢复后把新的一批推给挂件，否则它仍拿着恢复前的旧图随机抽
      if (appliedList.indexOf('bubbles') >= 0) {
        try { sendToWidget('whale:bubbles', getBubbleData()) } catch (err) { logErr('[whale][settings] 恢复后推送气泡失败', err && err.message) }
      }
      // 待办恢复后推整份清单给挂件，并通知设置页重读快照；专注统计只影响设置页的图表
      if (appliedList.indexOf('todo') >= 0) {
        try { pushTodo() } catch (err) { logErr('[whale][settings] 恢复后推送待办失败', err && err.message) }
        emitTodoChange()
      }
      // 专注统计不只影响设置页图表：挂件「今日 N 轮」读的是宿主缓存，恢复后必须重推
      if (appliedList.indexOf('focus') >= 0) {
        try { pushFocusStats() } catch (err) { logErr('[whale][settings] 恢复后推送专注统计失败', err && err.message) }
        emitFocusChange()
      }
      const hit = appliedList.indexOf('config') >= 0 || appliedList.indexOf('window') >= 0
      if (hit) {
        resetBalanceCache()
        const wasVisible = winAlive()
        destroyWidget()
        if (wasVisible) ensureWidget()
        return Object.assign({}, r, { widgetRebuilt: true })
      }
      return r
    },
    // 放弃本次选择
    backupCancel() {
      return backup.clearPending()
    },
  }
}

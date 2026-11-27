/*
 * 配置读取与写入（P1 宿主切面第二十九域）。
 *
 * `saveConfig` 是设置页所有改动的落盘入口，也是宿主侧副作用最集中的一处：
 * 写盘 → 归一化 → 按差异触发窗口几何 / 置顶 / 任务栏避让 / 余额缓存 / 挂件推送 → 回推设置页。
 * 逻辑与顺序都不能动，故整段原样搬移，依赖全部按调用时取（装配层注入）。
 *
 * 注入约定：
 *   - dsh 一族不在此 require，`hideNodeDir` / `resolveNodeDirTicket` 由装配层包成箭头传入
 *   - 推送与广播（pushConfig / emitConfigChange …）同理，避免域内反向依赖装配层
 */
module.exports = function createConfigDomain(deps) {
  function getConfig() {
    return deps.hideNodeDir(deps.readConfig())
  }

  function saveConfig(patch) {
    // 设置页拖动滑块中的实时预览：只改窗口几何（rAF 合帧），不写存储、不广播
    if (patch && patch.__live) {
      deps.queueLiveScale(patch.scale)
      return deps.readConfig()
    }
    const prev = deps.readConfig()
    const cfg = deps.patchConfig(deps.resolveNodeDirTicket(patch))
    // 关掉「计时保存」或打开极简模式时顺手清掉已落库的计时状态，避免下次重建挂件又恢复
    if ((cfg.timerPersistOn === false && prev.timerPersistOn !== false) || (cfg.liteMode === true && prev.liteMode !== true)) deps.clearTimer()
    if (cfg.scale !== prev.scale) deps.applyScaleToWindow(cfg.scale, true)
    // 「自动避让任务栏」或四边间距变了：按当前锚点重摆一次，立刻能看到效果
    if (cfg.avoidTaskbar !== prev.avoidTaskbar
      || cfg.edgeTop !== prev.edgeTop || cfg.edgeRight !== prev.edgeRight
      || cfg.edgeBottom !== prev.edgeBottom || cfg.edgeLeft !== prev.edgeLeft
      || cfg.scrollGapOn !== prev.scrollGapOn || cfg.scrollGapPx !== prev.scrollGapPx) {
      deps.repositionFromAnchor()
    }
    if (cfg.avoidTaskbar !== prev.avoidTaskbar || cfg.liteMode !== prev.liteMode) deps.syncTaskbarWatch()
    if (cfg.onTop !== prev.onTop) deps.applyOnTop(cfg.onTop)
    if (cfg.usageMode !== prev.usageMode) deps.resetBalanceCache()
    deps.pushConfig()
    // 退出极简：极简启动时 init 按「视图关闭」跳过了待办 / 专注统计 / 共享角色清单，
    // 而用户配置里的 todoOn 没变（下面的差异补推不会触发），这里显式补一次，
    // 否则菜单的待办组、随机图池会一直空着，直到用户操作或重启
    if (prev.liteMode === true && cfg.liteMode !== true) {
      deps.pushTodo()
      deps.pushFocusStats()
      deps.pushSharedSkins()
      // 极简启动时 init 跳过了气泡图与音效本体，退出时补推，否则自定义素材要等重启才回来
      deps.pushBubbles()
      deps.pushSounds()
    }
    // 「专注与待办」总开关（v1.15 由 focusOn + todoOn 合并）：刚打开时挂件手里两个快照都还是空的
    // （pushInit 只在建窗时带一次），清单与统计一起补推，否则要等用户下次改清单才出内容
    if (cfg.todoOn !== prev.todoOn) {
      deps.pushTodo()
      deps.pushFocusStats()
    } else if (cfg.focusGoal !== prev.focusGoal) deps.pushFocusStats()
    // 反向回推给设置页：saveConfig 是设置页自己调的，但设置页的 cfg 不一定等于落库结果 ——
    // 宿主 patchConfig 会做归一化（补齐 / 钳范围 / 清洗），不回推的话设置页手里的还是它自己拼的
    // 那份「未归一化」的值。取消订阅后再回推会打断「配置 → 订阅 → 回推」的闭环
    deps.emitConfigChange()
    return deps.hideNodeDir(cfg)
  }

  return { getConfig, saveConfig }
}

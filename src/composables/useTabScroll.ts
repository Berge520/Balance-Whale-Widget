/*
 * 设置页「切分组记住滚动位置」的切换器。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨），
 * 这段逻辑写进去会让它涨行；而它本身不依赖组件状态，只是「存旧位置 → 切组 → 恢复新位置」。
 *
 * 记忆只放内存、不落盘：滚动位置随窗口高度、卡片折叠态变化，跨次启动恢复出来常常已经错位，
 * 不值得进配置与备份。开关本身（tabScrollKeep）仍在配置里，由「使用帮助」卡控制。
 */
export function useTabScroll(keep: () => boolean) {
  const memo: Record<string, number> = {}
  // from === to：点当前组仍回顶（顺手当「回到顶部」用），并清掉该组的记忆位置，
  // 免得下次切回来又弹回旧位置
  return function switchTo(
    from: string,
    to: string,
    setTab: (key: string) => void,
    toTop: () => void,
  ) {
    if (from === to) {
      delete memo[to]
      toTop()
      return
    }
    if (!keep()) {
      setTab(to)
      toTop()
      return
    }
    memo[from] = window.scrollY || 0
    setTab(to)
    const target = memo[to] || 0
    if (target <= 0) {
      toTop()
      return
    }
    // 等 Vue 把新组的卡片刷进 DOM 再滚（rAF 在微任务之后）：目标组比记下的位置短时，
    // 浏览器会自动夹到最底，不会停在空白处
    requestAnimationFrame(() => {
      try { window.scrollTo({ top: target, left: 0, behavior: 'auto' }) } catch (err) {}
    })
  }
}

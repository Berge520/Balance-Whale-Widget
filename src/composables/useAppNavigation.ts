/*
 * 设置页的两个「外部驱动」入口：卡片导航（挂件菜单深链 + 设置页内跨卡链接）与回窗刷新。
 *
 * 为什么单独成文件：App.vue 有行数棘轮；这两处都只做「切 Tab / 滚到卡 / 重拉快照」，
 * 订阅与事件监听由 useAppLifecycle 负责，这里只留纯动作，便于单测与复用。
 *
 * 外部触点全部注入（不反向引用 App.vue）：
 *   · onBubbleNavigate：'bubble' 切「外观」滚到按压气泡卡；'focus' / 'timer' / 'usage' / 'models'
 *     切「用量」滚到对应卡。切换 Tab 后卡片要等下一帧才进 DOM，故必须 nextTick 之后再 scrollToCard，
 *     否则 querySelector 落空。
 *   · onWindowActive：本窗口重新可见 / 聚焦时重拉账本与模型快照（挂件刷新余额后账本可能已变）；
 *     在「开发者」Tab 还要补一次 dsh deep 探测（可能在挂件菜单里启停过），并顺带同步任务栏与挂件显隐。
 */
import { nextTick } from 'vue'
import type { Ref } from 'vue'

export function useAppNavigation(deps: {
  activeTab: Ref<string>
  clearSearch: () => void
  scrollToCard: (key: string) => void
  refreshHistory: () => void
  refreshTodayModels: () => void
  reloadModels: () => void
  dshStatus: (deep?: boolean) => void
  refreshStaleDevCards: () => void
  taskbarSync: () => void
  widgetVisibleSync: () => void
}) {
  function onBubbleNavigate(target: string) {
    if (target === 'bubble') {
      deps.activeTab.value = 'look'
      deps.clearSearch()
      nextTick(() => deps.scrollToCard('bubbleCustom'))
      return
    }
    if (target === 'focus' || target === 'timer' || target === 'usage' || target === 'models') {
      deps.activeTab.value = 'usage'
      deps.clearSearch()
      nextTick(() => deps.scrollToCard(target))
    }
  }

  function onWindowActive() {
    if (document.visibilityState === 'hidden') return
    deps.refreshHistory()
    deps.refreshTodayModels() // 模型占比是联网结果，回到本页时也刷新一次
    deps.reloadModels() // 挂件会定时刷余额，回到本页时把最新快照取回来
    // 只在开发者 Tab 轮询着 dsh 状态时才需要补 deep 探测（可能在挂件菜单里启停过）
    if (deps.activeTab.value === 'dev') { deps.dshStatus(true); deps.refreshStaleDevCards() }
    deps.taskbarSync() // 顺带同步任务栏显隐状态
    deps.widgetVisibleSync() // 挂件可能在挂件菜单 / 全局快捷键里被显示或隐藏
  }

  return { onBubbleNavigate, onWindowActive }
}

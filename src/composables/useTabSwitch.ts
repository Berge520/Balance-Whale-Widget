/*
 * 设置页顶部 Tab 的整域交互：记住上次分组 / 点击与快捷键切组 / 回顶 / 聚焦搜索。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨），
 * 而本域除「当前可见分组」「清搜索」「搜索框 ref」外全是 DOM 与 localStorage，适合整段搬出。
 *
 * 外部触点全部注入：
 *   - cfg 走 getter：它在 App.vue 里声明在本域构造点之后，直接传会撞 TDZ
 *   - visibleTabs 走 getter：它读 cfg，构造期求值同样会撞 TDZ
 *   - clearSearch / searchInputEl 来自 composables/useCardSearch.ts，声明在前，直接传
 */
import { computed, nextTick, ref, watch } from 'vue'
import { TABS, type TabKey } from '../constants/display'
import { useTabScroll } from './useTabScroll'

export function useTabSwitch(opts: {
  cfg: () => any
  visibleTabs: () => Array<{ key: TabKey; label: string }>
  clearSearch: () => void
  searchInputEl: { value: HTMLInputElement | null }
}) {
  // 记住上次停留的分组：重开设置页 / 重启插件后回到原位置。
  // 只放 localStorage、不进配置与备份 —— 这是纯 UI 偏好，写坏了最多回默认组，不值得进 dbStorage。
  // 值为空 / 非法 / 存储被禁时一律回 'look'（冷启动仍从外观开始）。
  const LAST_TAB_KEY = 'whale:lastTab'
  function readLastTab(): TabKey | '' {
    try {
      const v = localStorage.getItem(LAST_TAB_KEY)
      return TABS.some((t) => t.key === v) ? (v as TabKey) : ''
    } catch (err) { return '' }
  }
  const activeTab = ref<TabKey>(readLastTab() || 'look')
  // 写入失败（存储被禁 / 隐私模式）不影响使用，静默回默认即可
  watch(activeTab, (v) => { try { localStorage.setItem(LAST_TAB_KEY, v) } catch (err) {} })
  const activeTabDesc = computed(() => TABS.find((t) => t.key === activeTab.value)?.desc || '')

  // 切 Tab 回到页面顶部：否则从长分组（用量 / 开发者）切到短分组时，页面可能停在空白处，
  // 用户以为切坏了。深链定位卡片（onBubbleNavigate / goAssetsTab）不走这里，它们自己滚到目标卡。
  function scrollPageTop() {
    try { window.scrollTo({ top: 0, left: 0, behavior: 'auto' }) } catch (err) {}
  }
  // 点击 / 快捷键的统一入口：清搜索 → 切组 → 回顶；开了「记住滚动位置」则恢复该组上次的位置
  const tabScrollSwitch = useTabScroll(() => opts.cfg().tabScrollKeep === true)
  function onTabClick(key: TabKey) {
    opts.clearSearch()
    tabScrollSwitch(activeTab.value, key, (k) => { activeTab.value = k as TabKey }, scrollPageTop)
  }
  // Alt+←/→ 切相邻分组；首尾不循环（按一下跳到另一头容易误操作）
  function switchAdjacentTab(delta: number) {
    const list = opts.visibleTabs()
    const i = list.findIndex((t) => t.key === activeTab.value)
    const j = Math.min(list.length - 1, Math.max(0, (i < 0 ? 0 : i) + delta))
    const t = list[j]
    if (t && t.key !== activeTab.value) onTabClick(t.key)
  }
  // Ctrl+1..7 直达「当前可见」的第 N 组（隐藏组自动跳过，顺序 = 用户自定义顺序）
  function switchTabByIndex(n: number) {
    const t = opts.visibleTabs()[n - 1]
    if (t) onTabClick(t.key)
  }
  // Ctrl+K：聚焦搜索并全选已有词，直接重打
  function focusSearch() {
    nextTick(() => {
      opts.searchInputEl.value?.focus()
      opts.searchInputEl.value?.select()
    })
  }
  // 弹层打开时快捷键一律让位 —— 否则会在弹窗背后悄悄切组 / 抢焦点
  function anyModalOpen() {
    return !!document.querySelector('.whale-overlay, .display-manager-overlay, .boot-intro, .media-preview-box')
  }
  // 设置页快捷键：Ctrl+1..7 切组 / Ctrl+K 搜索 / Alt+←→ 相邻切组。
  // Alt+方向键在输入框 / 下拉里是原生「按词跳转 / 换选项」，命中这些控件时一律不拦截。
  function onSettingsKeydown(e: KeyboardEvent) {
    if (e.defaultPrevented || e.isComposing || anyModalOpen()) return
    if ((e.ctrlKey || e.metaKey) && !e.altKey) {
      if (e.key === 'k' || e.key === 'K') { e.preventDefault(); focusSearch(); return }
      if (/^[1-9]$/.test(e.key)) { e.preventDefault(); switchTabByIndex(Number(e.key)) }
      return
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return
      e.preventDefault()
      switchAdjacentTab(e.key === 'ArrowRight' ? 1 : -1)
    }
  }

  return { activeTab, activeTabDesc, onTabClick, scrollPageTop, onSettingsKeydown }
}

/*
 * 设置页的「卡片定位」：按卡片 key 滚到那张卡、以及 Tab 吸顶条高度的实测回填。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这里只碰 DOM（querySelector / scrollIntoView / ResizeObserver）与 activeTab 的切换，
 * 与各卡片的数据无关，属纯交互层。
 *
 * 外部触点全部注入：域内不反向引用 App.vue。
 */
import { nextTick, onMounted, onUnmounted, ref } from 'vue'

export function useCardScroll(opts: { activeTab: { value: string } }) {
  // 点命中标签 → 滚到那张卡。卡片在搜索结果里按 SEARCH_INDEX 顺序渲染，标签与之同序，
  // 故直接按 key 找模板上的 data-search（跨 Tab 渲染出的卡都在 DOM 里，能选到）。
  // 滚动用 scrollIntoView({block:'start'}) 把卡顶到视口顶部；吸顶的 .tab-bar 会挡住卡头，
  // 故用 scroll-margin-top 预留出它的高度。高度不写死：窄窗口下 Tab 行会换行、搜索框也可有可无
  //（非搜索态没有），写死一个数就会露头或留一大截空白 ——
  // 由下面的 ResizeObserver 实测后写进 --tab-bar-h，.card 的 scroll-margin-top 读它。
  // 注意 desc 不在吸顶区内（它在 .pin-scope 里，随内容滚走），所以不该算进这个高度。
  const tabBarEl = ref<HTMLElement | null>(null)
  let tabBarRO: ResizeObserver | null = null
  onMounted(() => {
    if (typeof ResizeObserver === 'undefined' || !tabBarEl.value) return
    tabBarRO = new ResizeObserver((entries) => {
      const h = entries[0]?.contentRect.height || 0
      // +8 是吸顶条与卡顶之间留的一道缝，不然卡头会紧贴吸顶条下沿
      document.documentElement.style.setProperty('--tab-bar-h', `${Math.round(h) + 8}px`)
    })
    tabBarRO.observe(tabBarEl.value)
  })
  onUnmounted(() => {
    if (tabBarRO) { tabBarRO.disconnect(); tabBarRO = null }
  })
  function scrollToCard(key: string) {
    const el = document.querySelector(`[data-search="${key}"]`)
    if (!el) return
    el.scrollIntoView({ behavior: 'smooth', block: 'start' })
    // 定位闪烁：滚过去之后让卡亮一下，视线能立刻接住「滚到哪了」（样式在 main.css 全局段，
    // 因为 ghAccel 卡在异步组件 AccelView 里，scoped 规则够不到它）。
    // 连点同一张卡也要重闪：先摘类再强制 reflow，动画才能从头跑（同类名挂着时 animation 不会重启）
    el.classList.remove('search-flash')
    void (el as HTMLElement).offsetWidth
    el.classList.add('search-flash')
    el.addEventListener('animationend', () => el.classList.remove('search-flash'), { once: true })
  }

  // 从外观页跳到资源页的背景与片头卡
  function goAssetsTab() {
    opts.activeTab.value = 'assets'
    nextTick(() => scrollToCard('assetsMedia'))
  }

  return { tabBarEl, scrollToCard, goAssetsTab }
}

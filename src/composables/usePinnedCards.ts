// 卡片置顶 + 普通卡自定义顺序（P2 设置页去枢纽化，第十七批领域）。
// 从 App.vue 整段搬出：状态（pinnedCards / pinScopeEl）、DOM 重排本体（syncPinned）、
// 触发 watch（watchPinned）与开关动作（togglePin）语义一行未改，模板调用点也一行未改。
//
// 痛点：一张 Tab 里可能压着 6 张卡，最常用的那张往往不在最前（如「用量」组的提醒 / 模型）。
// 置顶**不改模板结构、也不搬 DOM**：只给卡根写 CSS `order`，`.pin-scope` 是 flex 列容器，
// 负 order 的卡自然排到组首。跨组卡片永远串不到一起，分组语义不变；
// 代价是没法把 A 组的卡排进 B 组 —— 那本来也不是需求。
//
// ⚠️ 为什么不能用 insertBefore 搬卡（真机事故，2026-11-02）：早先的实现把卡根搬到组首，
// dev 下看着正常，生产构建里却会「切哪一组都只看到挂件外观和设置页视觉」，回来后旧卡还在、
// 甚至重复一份。原因是 Vue 的 v-if 分支靠注释锚点定位（runtime-core 的 getNextHostNode 取
// `vnode.anchor || vnode.el` 的 nextSibling），把正在渲染的组件根节点/多根组件的片段子节点
// 搬离锚点后，卸载和重挂都会算错位置。结论：**凡是 Vue 管理的节点，只许改样式，不许换位置**。
//
// 为什么这套逻辑能独立成域：它只碰「卡根上的 order 样式」与 cfg 里的四个字段
// （pinnedCards / cardOrder / hiddenCards / hiddenTabs），不持有任何卡片的业务状态。
// 收在这里的好处是 App.vue 只剩 `usePinnedCards({...})` 一行构造，改一行播放 / 排序条件
// 不用再跨过两百行去核对「谁在写 order」。
import { computed, nextTick, ref, watch, type Ref } from 'vue'
import { SEARCH_INDEX, cardRootKey, pinnedInTab as pinnedInTabOf, type TabKey } from '../constants/display'

export function usePinnedCards(opts: {
  // cfg / saveHidden 在父级声明得比本域晚（本域构造点在 cfg 之前），直接传对象 / 裸标识符会撞 TDZ，
  // 故一律走 getter：只在 setup 之后（含 watch 回调）取值
  cfg: () => any
  saveHidden: (patch: Record<string, any>) => void
  // 这三个在父级声明得比本域早，可以直接传值；但搜索态 / 当前 Tab 是会变的状态，
  // 传 ref 才能让 computed / watch 跟上
  activeTab: Ref<TabKey>
  searchQuery: Ref<string>
  searchActive: Ref<boolean>
}) {
  const pinnedCards = computed((): string[] => opts.cfg().pinnedCards || [])
  // 置顶作用域：syncPinned 只在这里面查卡根、写 order
  const pinScopeEl = ref<HTMLElement | null>(null)
  // 按卡根判：合并卡配置里可能存的是 focus 也可能历史存成 timer（同一张卡），
  // 否则「置顶计时」不会给整卡挂上 .card-pinned
  function isPinned(key: string) {
    const root = cardRootKey(key)
    return pinnedCards.value.some((k) => cardRootKey(k) === root)
  }
  // 当前 Tab 里的置顶卡（保持用户定的顺序），供置顶区标题用；搜索态不显示标题（卡片是跨组混排的）。
  // 判定收在 display.ts，与 DisplayManager 的置顶计数共用一份 —— 否则两处「哪张算置顶」迟早说岔
  const pinnedInTab = computed(() =>
    pinnedInTabOf(pinnedCards.value, opts.activeTab.value, opts.cfg().hiddenTabs, opts.cfg().hiddenCards),
  )
  // 供模板 .card :class 用：置顶卡挂 .card-pinned（左侧竖条标记）。位置由 order 排，
  // class 只负责「长什么样」，不负责「排在哪」。
  function cardCls(key: string) {
    return { 'card-pinned': isPinned(key) }
  }
  // 已写过 order 的元素。每轮先清空：常驻组件（如「资源」组的外包容器）不会随 Tab 卸载，
  // 不清就会把上一组的负序号带到新一组去。
  const pinOrderEls = new Set<HTMLElement>()
  function clearPinOrder() {
    for (const el of pinOrderEls) el.style.removeProperty('order')
    pinOrderEls.clear()
  }
  // 置顶卡的 order 基数：取负值排到 0 的普通卡之前，又要远大于行内说明的固定负值
  // （三段先后见 App.vue 里 .pin-scope 的样式注释）。多张置顶按点击先后递增。
  const PIN_ORDER_BASE = -1000
  // 普通卡自定义顺序的起点：正值，排在 order 0 的分区标题 / 分隔线之后。
  // 步长 10 只为可读（插入时留空档），当前不依赖空档做插值
  const CARD_ORDER_BASE = 10
  const CARD_ORDER_STEP = 10
  function setPinOrder(el: HTMLElement, order: number) {
    el.style.setProperty('order', String(order))
    pinOrderEls.add(el)
  }
  // 祖先容器（如「资源」组的 .assets-scope）取子卡里最小的 order：
  // order 只在同一个 flex 容器内比较，容器本身不提前，里面的卡写再小的值也只在容器内部生效
  function bumpAncestors(root: HTMLElement, order: number, scope: HTMLElement) {
    let parent = root.parentElement
    while (parent && parent !== scope) {
      const cur = parent.style.getPropertyValue('order')
      if (!cur || Number(cur) > order) setPinOrder(parent, order)
      parent = parent.parentElement
    }
  }
  // 给当前 Tab 的卡根写 order。两级：
  //  1. 置顶卡写负 order（按 pinnedCards 先后），未置顶的卡不再被动
  //  2. 用户拖过顺序的 Tab，普通卡按 cfg.cardOrder 写正 order；没拖过的 Tab 保持 DOM（模板）顺序
  // 取消置顶 / 恢复默认时把 order 清掉，卡自然回到原位，不需要另记一份模板序。
  // 合并卡（计时 + 专注）一个卡根挂两个 data-search：按**卡根**算、把根上所有 key 都纳入判断，
  // 否则「置顶计时」会被当成没有对应卡根，或者把子块从卡里搬出去。
  function syncPinned() {
    const scope = pinScopeEl.value
    if (!scope) return
    // 搜索态卡片跨组混排，保持命中顺序，置顶 / 自定义顺序都不参与 —— 先清掉上一轮写的 order
    clearPinOrder()
    if (opts.searchActive.value) return
    // 卡根 → 它挂的全部 data-search key（Map 的插入序即 DOM 顺序，下面补尾要用）
    const keysOfRoot = new Map<HTMLElement, string[]>()
    const seenRoots = new Set<HTMLElement>()
    for (const el of Array.from(scope.querySelectorAll<HTMLElement>('[data-search]'))) {
      const key = el.dataset.search || ''
      if (SEARCH_INDEX[key]?.tab !== opts.activeTab.value) continue
      const root = (el.closest('.card') as HTMLElement) || el
      if (seenRoots.has(root)) {
        const keys = keysOfRoot.get(root)
        if (keys && !keys.includes(key)) keys.push(key)
        continue
      }
      seenRoots.add(root)
      keysOfRoot.set(root, [key])
    }
    if (!keysOfRoot.size) return
    // 1) 置顶卡
    const list = pinnedInTab.value
    const pinnedRoots = new Set<HTMLElement>()
    for (const [root, keys] of keysOfRoot) {
      // 合并卡的两个子块都算：取 list 里更靠前的那个下标，点「计时」也整卡提前
      let idx = -1
      for (const k of keys) {
        // pinnedInTab 返回的是卡根代表键，按 root 匹配才对得上（合并卡的 timer 行也走这里）
        const i = list.indexOf(cardRootKey(k))
        if (i >= 0 && (idx < 0 || i < idx)) idx = i
      }
      if (idx < 0) continue
      pinnedRoots.add(root)
      const o = PIN_ORDER_BASE + idx
      setPinOrder(root, o)
      bumpAncestors(root, o, scope)
    }
    // 2) 普通卡的自定义顺序
    const cfg = opts.cfg()
    const order = (cfg.cardOrder && cfg.cardOrder[opts.activeTab.value]) || []
    if (!order.length) return
    // 卡根代表键 → 名次（同一卡根只认第一次出现的名次）
    const rankOf = new Map<string, number>()
    order.forEach((k: string, i: number) => {
      const rk = cardRootKey(k)
      if (!rankOf.has(rk)) rankOf.set(rk, i)
    })
    // 没进 order 的卡按 DOM 原序补在最后（与 Tab 的 sortByOrder 同一套补尾规则）
    const ranked = Array.from(keysOfRoot.keys())
      .filter((root) => !pinnedRoots.has(root))
      .map((root, domIdx) => {
        let rank = Infinity
        for (const k of keysOfRoot.get(root) || []) {
          const r = rankOf.get(cardRootKey(k))
          if (r !== undefined && r < rank) rank = r
        }
        return { root, domIdx, rank }
      })
    ranked.sort((a, b) => {
      if (a.rank !== b.rank) return a.rank < b.rank ? -1 : 1
      return a.domIdx - b.domIdx
    })
    ranked.forEach((it, i) => {
      const o = CARD_ORDER_BASE + i * CARD_ORDER_STEP
      setPinOrder(it.root, o)
      bumpAncestors(it.root, o, scope)
    })
  }
  // 依赖变化后重排：等 DOM 更新完（nextTick）再写 order，否则此时拿到的还是上一轮的节点。
  // 切 Tab / 搜索 / 改显隐 / 改置顶都会触发（pinnedInTab 已把这些状态都算进去了）。
  // ⚠️ 不带 immediate：本 watch 的 getter 读 cfg，而 cfg 在父级声明得比本域晚 —— immediate 会立刻求值
  // 并在本域构造时就撞 TDZ（与 applyUtoolsDark 同一条教训）。首屏那次由父级在 cfg 声明之后调用
  // 本函数挂上，配置从宿主回填会改 cfg.pinnedCards，那一次同样走本 watch。
  function watchPinned() {
    watch(
      () => [
        opts.activeTab.value,
        opts.searchQuery.value,
        opts.cfg().pinnedCards.join(','),
        opts.cfg().hiddenCards.join(','),
        opts.cfg().hiddenTabs.join(','),
        // 卡片自定义顺序：对象引用每次 applyConfig 都会换，序列化后比较才不会白重排
        JSON.stringify(opts.cfg().cardOrder || {}),
      ],
      () => { nextTick(syncPinned) },
    )
  }
  // 置顶 / 取消置顶（由 DisplayManager 调用）。顺序即显示顺序：新的置顶卡排在已有置顶卡之后，
  // 用户连点几张时得到的是「点击顺序」，不用再自己排。
  function togglePin(key: string, pinned: boolean) {
    if (!SEARCH_INDEX[key]) return
    // 按卡根去重 / 取消：合并卡的 focus 与 timer 是同一张卡，历史配置里可能两键都在，
    // 否则点「计时」置顶会在 pinnedCards 里塞第二个键，取消时又只删掉一个
    const root = cardRootKey(key)
    const cur = opts.cfg().pinnedCards || []
    const has = cur.some((k: string) => cardRootKey(k) === root)
    if (pinned) {
      if (has) return
      opts.saveHidden({ pinnedCards: [...cur, key] })
    } else {
      if (!has) return
      opts.saveHidden({ pinnedCards: cur.filter((k: string) => cardRootKey(k) !== root) })
    }
  }

  return {
    pinnedCards, pinScopeEl, pinnedInTab, isPinned, cardCls,
    syncPinned, watchPinned, togglePin,
  }
}

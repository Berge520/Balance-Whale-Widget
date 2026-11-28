/*
 * 「管理显示内容」的显隐 / 置顶 / 计数规则：哪张卡被藏、哪些分组锁定、置顶名次与汇总数字。
 *
 * 为什么单独成文件：DisplayManager.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只读 props 里的配置与搜索索引，不改任何状态；勾选动作只负责把动作上抛给父级。
 *
 * 外部触点全部注入：域内不反向引用 DisplayManager。
 */
import { computed } from 'vue'
import {
  CORE_CARDS, CARD_DEPENDENCIES,
  cardRootKey, isCardHidden, pinnedInTab,
} from '../constants/display'

type SearchIndex = Record<string, { label: string; tab: string; keys: string }>

export function useDisplayRules(opts: {
  getCfg: () => any
  getTabs: () => readonly { key: string; label: string; desc: string; devOnly?: boolean }[]
  getSearchIndex: () => SearchIndex
  onUpdate: (action: any) => void
}) {
  function isCoreCard(key: string): boolean {
    return CORE_CARDS.includes(key)
  }

  // 卡片当前是否不可见（自身被藏 或 所属分组被藏），判定收在 display.ts
  function cardHiddenBy(key: string): boolean {
    return isCardHidden(opts.getCfg().hiddenTabs, opts.getCfg().hiddenCards, key)
  }
  // 仅「卡片自己」被藏（分组是显示的）—— 这种才需要给「撤销」按钮与警告文案
  function cardSelfHidden(key: string): boolean {
    if (isCoreCard(key)) return false
    return !!opts.getCfg().hiddenCards?.includes(key) && !tabOff(opts.getSearchIndex()[key]?.tab || '')
  }

  function tabOff(tabKey: string): boolean {
    return !!opts.getCfg().hiddenTabs?.includes(tabKey)
  }

  // Tab 里是否含有核心卡片：有则整个 Tab 不可隐藏（否则核心卡片会被连带藏掉）
  function tabHasCoreCard(tabKey: string): boolean {
    const index = opts.getSearchIndex()
    return Object.keys(index).some((k) => CORE_CARDS.includes(k) && index[k].tab === tabKey)
  }

  function tabLocked(tab: { key: string; devOnly?: boolean }): boolean {
    // 只锁「含核心卡片的 Tab」：核心卡不可隐藏（见 constants/display.ts 的 CORE_CARDS），
    // 整个 Tab 连带不可藏。devOnly（开发者）不锁——未装 dsh 时开发者 Tab 恰恰没有可用内容，
    // 用户应该能整组隐藏掉；dsh 组内八张卡没有任何一张是核心卡，卡级显隐已兜底。
    return tabHasCoreCard(tab.key)
  }

  function getCardWarning(key: string): string {
    return CARD_DEPENDENCIES[key]?.warning || ''
  }

  // 置顶次序表：按分组把「当前可见的置顶卡」排成 1..N（与 App.vue#syncPinned 共用 pinnedInTab）。
  // 卡片列表也按它把置顶卡提到组首 —— 否则徽章写「第 2 位」、卡片却排在列表中间，看着自相矛盾
  const pinRankMap = computed(() => {
    const map = new Map<string, number>()
    for (const tab of opts.getTabs()) {
      const list = pinnedInTab(opts.getCfg().pinnedCards, tab.key as any, opts.getCfg().hiddenTabs, opts.getCfg().hiddenCards)
      for (let i = 0; i < list.length; i++) map.set(list[i], i + 1)
    }
    return map
  })

  // 置顶卡按名次提前，其余保持模板顺序（稳定排序：同名次的相对顺序不变）
  function sortPinnedFirst<T extends { key: string }>(list: T[]): T[] {
    const rank = pinRankMap.value
    return list.slice().sort((a, b) => {
      // 名次表按卡根归一：合并卡的次要行（timer）也要跟主卡（focus）一起提到组首
      const ra = rank.get(cardRootKey(a.key)) || 0
      const rb = rank.get(cardRootKey(b.key)) || 0
      if (ra && rb) return ra - rb
      if (ra) return -1
      if (rb) return 1
      return 0
    })
  }

  // 置顶不限核心卡：核心卡只是「不可隐藏」，把凭据卡顶上最前反而更顺手
  function isPinnedCard(key: string): boolean {
    // 按卡根判：合并卡在配置里可能存的是 focus 也可能历史存成 timer，勾选态必须一致
    return isPinnedRoot(cardRootKey(key))
  }
  // 该卡在**本组**置顶里的次序（1 起算）：多张置顶时按点击先后排，标出来用户才知道排第几。
  // 与 App.vue#syncPinned 共用 pinnedInTab（次序表见上方 pinRankMap）：隐藏的置顶卡不参与排名
  // （否则弹窗说「第 2 位」，实际排在第一位）。返回 0 = 当前不参与排名（自己被藏 / 整组被藏）。
  function pinRank(key: string): number {
    return pinRankMap.value.get(cardRootKey(key)) || 0
  }
  // 是否置顶：按卡根判断。合并卡可能存的是 focus 也可能是 timer（老配置），两者是同一张卡
  function isPinnedRoot(root: string): boolean {
    return (opts.getCfg().pinnedCards || []).some((k: string) => cardRootKey(k) === root)
  }

  // —— 计数 ——
  const totalCards = computed(() => Object.keys(opts.getSearchIndex()).length)
  const hiddenTabCount = computed(() => (opts.getCfg().hiddenTabs || []).length)
  const hiddenCount = computed(() =>
    Object.keys(opts.getSearchIndex()).filter((k) => cardHiddenBy(k)).length,
  )
  // 置顶只统计索引里还存在的卡片（卸载掉的旧卡 id 留在配置里也不该出现在计数里）。
  // 按卡根去重：合并卡的 focus / timer 是同一张卡，历史配置里存了两个也只算一张
  const pinnedKeys = computed(() => {
    const index = opts.getSearchIndex()
    const seen = new Set<string>()
    const out: string[] = []
    for (const k of opts.getCfg().pinnedCards || []) {
      if (!index[k]) continue
      const root = cardRootKey(k)
      if (seen.has(root)) continue
      seen.add(root)
      out.push(root)
    }
    return out
  })
  const pinnedCount = computed(() => pinnedKeys.value.length)
  // 置顶但当前看不见（自己被藏 / 所在分组被藏）：要明说，否则用户会以为置顶失效了
  const pinnedHiddenCount = computed(() =>
    pinnedKeys.value.filter((root) => Object.keys(opts.getSearchIndex()).some((x) => cardRootKey(x) === root && cardHiddenBy(x))).length,
  )

  // 本组有多少张卡被**单独**藏掉（不含整组隐藏：整组隐藏已由「整组已隐藏」提示，再报数会重复）
  function hiddenInTab(tabKey: string): number {
    if (tabOff(tabKey)) return 0
    const index = opts.getSearchIndex()
    return Object.keys(index).filter(
      (k) => index[k].tab === tabKey && !isCoreCard(k) && opts.getCfg().hiddenCards?.includes(k),
    ).length
  }

  // 本组是否存在「被单独隐藏」的卡片（有才显示「全显示」按钮）
  function canShowAllInTab(tab: { key: string }): boolean {
    return hiddenInTab(tab.key) > 0
  }
  // 一次放出整组：直接算出「去掉本组后的完整隐藏清单」整份上抛（父级用 setHiddenCards 落地）。
  // 不逐张 emit —— 逐个 emit 会各写一次盘，且中间态会让界面闪一下
  function showAllInTab(tab: { key: string }) {
    const index = opts.getSearchIndex()
    const rest = (opts.getCfg().hiddenCards || []).filter((k: string) => index[k]?.tab !== tab.key)
    opts.onUpdate({ type: 'cards', list: rest })
  }

  function onTabToggle(tabKey: string, checked: boolean) {
    opts.onUpdate({ type: 'tab', key: tabKey, hidden: !checked })
  }

  function onCardToggle(cardKey: string, checked: boolean) {
    opts.onUpdate({ type: 'card', key: cardKey, hidden: !checked })
  }

  return {
    isCoreCard, cardHiddenBy, cardSelfHidden, tabOff, tabHasCoreCard, tabLocked, getCardWarning,
    pinRankMap, sortPinnedFirst, isPinnedCard, pinRank, isPinnedRoot,
    totalCards, hiddenTabCount, hiddenCount, pinnedKeys, pinnedCount, pinnedHiddenCount,
    hiddenInTab, canShowAllInTab, showAllInTab, onTabToggle, onCardToggle,
  }
}

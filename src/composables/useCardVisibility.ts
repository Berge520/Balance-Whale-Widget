/*
 * 设置页的「分组 / 卡片可见性」整域：极简白名单过滤、隐藏列表判定、显示管理勾选的写入。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨），
 * 本域除 cfg / 当前分组 / 搜索态外没有其它外部状态，适合整段搬出。
 *
 * 外部触点全部注入：
 *   - cfg 走 getter：它在 App.vue 里声明在本域构造点之后，直接传会撞 TDZ
 *   - activeTab / searchActive / searchHits 来自 useTabSwitch 与 useCardSearch，声明在前，直接传
 *   - patchCfg 与回执 showMsg 在本域构造点之后才声明，故也按「调用时才取值」的函数注入
 */
import { computed, watch } from 'vue'
import { TABS, LITE_TABS, LITE_CARDS, sortByOrder, isCardHidden as cardHiddenByCfg, type TabKey } from '../constants/display'

export function useCardVisibility(opts: {
  cfg: () => any
  activeTab: { value: TabKey }
  searchActive: { value: boolean }
  searchHits: { value: string[] }
  patchCfg: (p: Record<string, any>) => boolean
  showMsg: (msg: string, isErr?: boolean) => void
  scrollPageTop: () => void
}) {
  // 极简模式（白名单见 constants/display.ts）：过滤用户隐藏的 Tab 并按自定义顺序排列
  // （空顺序 = TABS 默认顺序），再按极简白名单收一层；`liteOn` 同时供卡片判定与模板使用
  const liteOn = computed(() => opts.cfg().liteMode === true)
  const visibleTabs = computed(() => sortByOrder(
    TABS.filter((t) => !opts.cfg().hiddenTabs.includes(t.key) && !(liteOn.value && !LITE_TABS.includes(t.key))),
    opts.cfg().tabOrder,
    (t) => t.key,
  ))

  // 某张卡是否应该在当前搜索态下渲染：搜索中 → 只有命中的卡渲染（跨 Tab）；非搜索态 → 沿用原 Tab 判定
  // 自定义显示：被用户隐藏的卡片不渲染（核心卡片 credentials/window/look 不可隐藏，见 constants/display.ts）
  function cardOn(tab: string, key: string) {
    const cfg = opts.cfg()
    // 隐藏的卡片始终不渲染（无论搜索态还是正常态）
    if (cfg.hiddenCards.includes(key)) return false
    // 极简：白名单外的卡不渲染（含搜索结果）；timer 也挡 —— 它与待办是同一张合并卡
    if (cfg.liteMode === true && (key === 'timer' || !LITE_CARDS.includes(key))) return false
    // Tab 被隐藏时，它下面的卡片一并隐藏（搜索命中仍会列出，但会标「已隐藏」并可一键取消）
    if (cfg.hiddenTabs.includes(tab)) return false
    if (opts.searchActive.value) return opts.searchHits.value.includes(key)
    return opts.activeTab.value === tab
  }

  // 判断卡片是否被隐藏（卡片自身被隐藏，或它所属的 Tab 被隐藏 —— 对用户都是「看不见」）。
  // 判定实现收在 display.ts（App.vue / DisplayManager 共用一份），这里只做参数绑定
  function isCardHidden(key: string): boolean {
    const cfg = opts.cfg()
    return cardHiddenByCfg(cfg.hiddenTabs, cfg.hiddenCards, key)
  }

  // 写隐藏列表并回执失败（返回是否落盘成功，供批量折叠这类需要立刻改界面的动作判断）
  function saveHidden(patch: Record<string, any>): boolean {
    // 异常已在 patchCfg 内统一处理（重试 + 常驻失败条 + 回滚界面），这里只补一条就地回执：
    // 用户是在「显示管理」弹层里勾选的，弹层盖住了页头那条失败条 —— 不在这里说一声，
    // 他会以为勾选成功了（界面回滚后勾选框会变回去，但容易被当成「点了没反应」）
    const ok = opts.patchCfg(patch)
    if (!ok) opts.showMsg('保存失败：这次勾选没存上，重开设置会恢复原样', true)
    return ok
  }

  // 当前 Tab 被隐藏后自动切到相邻的可见 Tab：否则 Tab 栏没有高亮、内容还停在已隐藏那组，
  // 显示管理看起来就像「勾了没反应」；配置到达（applyConfig 替换 hiddenTabs）时也会触发这里。
  // 落点取「原位置右侧最近的可见组，没有就左侧」——统一跳第一组会让用户以为页面自己乱跳。
  // **必须由父级在 cfg 声明之后调用**：watch 创建时会立刻求值 visibleTabs，提前访问 cfg 会触发 TDZ
  // （与 App.vue 里 applyUtoolsDark 同一条教训，运行时实测报过「Cannot access before initialization」）
  function watchVisibleTabs() {
    watch(visibleTabs, (list, prev) => {
      if (!list.length) return
      const cur = opts.activeTab.value
      if (list.some((t) => t.key === cur)) return
      const idx = prev ? prev.findIndex((t) => t.key === cur) : -1
      const target = list[Math.min(Math.max(idx, 0), list.length - 1)] || list[0]
      opts.activeTab.value = target.key
      opts.scrollPageTop() // 自动跳组同样回顶，别让页面停在被隐藏分组的滚动位置
      const lostLabel = prev && prev.find((t) => t.key === cur)?.label
      // 复用显示管理的回执条（Tab 下方那行说明文字位置），不另起一套 toast。措辞用「已隐藏」而不是
      // 「已隐藏了」：配置回填（备份恢复 / 手改配置）也可能触发这里，不能暗示是用户刚刚点的隐藏。
      opts.showMsg(`「${lostLabel || '当前'}」分组已隐藏，已切到「${target.label}」`)
    })
  }

  return { liteOn, visibleTabs, cardOn, isCardHidden, saveHidden, watchVisibleTabs }
}

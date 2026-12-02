// 「管理显示内容」的动作处理：Tab / 卡片显隐、顺序、置顶、折叠默认值、恢复默认。
// 逻辑从 App.vue 抽出 —— 这里全是纯配置搬运，不碰模板与素材，父级只管把 cfg 与落盘函数递进来。
// 约定：组件只 emit 动作，状态与落盘都在这里（组件不直接改 cfg，避免 props 被改写的反模式）。
import { sortByOrder } from '../constants/display'
import type { TabKey } from '../constants/display'
import { SEARCH_INDEX, TABS, CORE_CARDS, cardRootKey, allFoldDefaults } from '../constants/display'

export type DisplayAction = {
  type: 'tab' | 'card' | 'cards' | 'reset' | 'showAll' | 'tabMove' | 'pin' | 'cardOrder' | 'pinOrder' | 'foldDefault' | 'foldAll' | 'foldRemember'
  key?: string
  hidden?: boolean
  delta?: number
  pinned?: boolean
  // type='foldDefault' / 'foldAll' / 'foldRemember' 时：true = 展开 / 开启记忆
  open?: boolean
  list?: string[]
}

export function useDisplayManager(opts: {
  cfg: any
  // 落盘：由父级注入（含失败回执）
  saveHidden: (patch: Record<string, any>) => boolean
  togglePin: (key: string, pinned: boolean) => void
  // 批量设默认展开态后立刻推给已挂载的卡（配置回推只在值变化时生效，
  // 重新点一次「全部默认收起」时值没变，得靠它强制顶掉用户手动展开的当前态）
  applyFoldAll?: (defaults: Record<string, boolean>) => void
  // 单张卡设默认展开态后的同样动作（只处理这一个折叠键）。与 applyFoldAll 同因：
  // 不在这里清旧记忆缓存，手动展开过的卡会一直压住新默认值
  applyFoldDefault?: (key: string, open: boolean) => void
}) {
  const { cfg, saveHidden, togglePin, applyFoldAll, applyFoldDefault } = opts

  // 切换卡片显隐（由 DisplayManager 组件调用）
  function toggleCardVisibility(key: string, hidden: boolean) {
    const current = new Set(cfg.hiddenCards)
    if (hidden) current.add(key)
    else current.delete(key)
    saveHidden({ hiddenCards: [...current] })
  }
  // 切换 Tab 显隐（由 DisplayManager 组件调用）。隐藏当前 Tab 时由父级 watch(visibleTabs) 统一切走
  function toggleTabVisibility(tabKey: TabKey, hidden: boolean) {
    const current = new Set(cfg.hiddenTabs)
    if (hidden) current.add(tabKey)
    else current.delete(tabKey)
    saveHidden({ hiddenTabs: [...current] })
  }
  // 恢复默认：显示全放出来 + Tab / 卡片顺序复位 + 置顶清空 + 折叠默认值与记忆开关复位
  //（「恢复默认」对用户就是「回到刚装好时的样子」，只清隐藏、留着自定义顺序等于只恢复了一半；
  //  折叠默认值同属「显示内容」的自定义，留着不清同样只恢复一半）
  function resetDisplayToDefault() {
    saveHidden({
      hiddenTabs: [], hiddenCards: [], tabOrder: [], pinnedCards: [],
      cardOrder: {}, foldDefaults: {}, foldRemember: true,
    })
  }
  // Tab 上移 / 下移。基于**完整顺序**（含已隐藏的 Tab）交换 —— 隐藏某个 Tab 不该把它在顺序里的位置丢掉
  function moveTab(key: string, delta: number) {
    const order: string[] = sortByOrder(TABS, cfg.tabOrder, (t) => t.key).map((t) => t.key)
    const i = order.indexOf(key)
    const j = i + delta
    if (i < 0 || j < 0 || j >= order.length) return
    order[i] = order[j]
    order[j] = key
    saveHidden({ tabOrder: order })
  }
  // 搜索结果里点「已隐藏」的卡片 = 一键取消隐藏：卡片和它所属 Tab 一起放出来
  function unhideCard(key: string) {
    const patch: Record<string, any> = {}
    if (cfg.hiddenCards.includes(key)) patch.hiddenCards = cfg.hiddenCards.filter((k: string) => k !== key)
    const tab = SEARCH_INDEX[key]?.tab
    if (tab && cfg.hiddenTabs.includes(tab)) patch.hiddenTabs = cfg.hiddenTabs.filter((k: string) => k !== tab)
    if (Object.keys(patch).length) saveHidden(patch)
  }
  // 某个 Tab 的模板默认卡片顺序（SEARCH_INDEX 组内声明序 == 模板卡片先后，由 test/display.test.mjs 钉死）。
  // 合并卡（focus/timer）按代表键去重 —— 它们共用一个卡根，顺序表里只该出现一次
  function defaultCardOrderOf(tab: string): string[] {
    const out: string[] = []
    for (const [k, v] of Object.entries(SEARCH_INDEX)) {
      if (v.tab !== tab) continue
      const root = cardRootKey(k)
      if (!out.includes(root)) out.push(root)
    }
    return out
  }
  // 卡片顺序落配置：与模板默认顺序一致时删掉该 Tab 的键（避免存一份「等于默认」的冗余顺序）。
  // 置顶卡也要留在顺序表里：这份表记的是「用户拖出来的名次」，取消置顶时靠它回到原位置
  function applyCardOrder(tab: string, list: string[]) {
    const valid: string[] = []
    for (const k of list) {
      if (typeof k !== 'string' || SEARCH_INDEX[k]?.tab !== tab) continue
      const root = cardRootKey(k)
      if (!valid.includes(root)) valid.push(root)
    }
    const next = { ...cfg.cardOrder }
    const def = defaultCardOrderOf(tab)
    if (valid.length && (valid.length !== def.length || valid.some((k, i) => k !== def[i]))) next[tab] = valid
    else delete next[tab]
    saveHidden({ cardOrder: next })
  }
  function onDisplayManagerUpdate(act: DisplayAction) {
    if (!act) return
    if (act.type === 'reset') { resetDisplayToDefault(); return }
    // 全部显示：只清隐藏，不动自定义顺序（用户只是想把藏起来的都放出来，没说顺序也重来）
    if (act.type === 'showAll') { saveHidden({ hiddenTabs: [], hiddenCards: [] }); return }
    // 整组放出：组件已算好完整隐藏清单，这里原样落地（只做核心卡白名单过滤）
    if (act.type === 'cards') {
      saveHidden({ hiddenCards: (act.list || []).filter((k) => typeof k === 'string' && !CORE_CARDS.includes(k)) })
      return
    }
    if (act.type === 'tabMove' && act.key) { moveTab(act.key, act.delta === 1 ? 1 : -1); return }
    if (act.type === 'pin' && act.key) { togglePin(act.key, act.pinned === true); return }
    // 普通区拖拽后的整份顺序（key = TabKey）
    if (act.type === 'cardOrder' && act.key) { applyCardOrder(act.key, act.list || []); return }
    // 置顶区内部拖拽后的整份置顶顺序（组件已按当前可见性算好）
    if (act.type === 'pinOrder') {
      saveHidden({ pinnedCards: (act.list || []).filter((k) => typeof k === 'string' && !!SEARCH_INDEX[k]) })
      return
    }
    // 单张卡的默认展开态（key = 折叠键，见 CARD_FOLDS）
    // 写盘成功后必须走 applyFoldDefault（清该键记忆缓存 + 推 live）而不是只改配置：
    // 用户在显示管理里点「默认收起」是要它「以后都收起」，可这张卡若被手动展开过，
    // localStorage 里的旧记忆会压住新默认值（useFold 取值优先级是缓存 > 默认值），
    // 切走切回又是展开的。批量分支一直有这层清理，单卡漏了 —— 2026-12-01 补齐。
    if (act.type === 'foldDefault' && act.key) {
      const open = act.open === true
      if (saveHidden({ foldDefaults: { ...cfg.foldDefaults, [act.key]: open } })) {
        applyFoldDefault?.(act.key, open)
      }
      return
    }
    if (act.type === 'foldAll') {
      const defaults = allFoldDefaults(act.open === true)
      // 写盘失败时不改当前界面：存储没落，下一轮配置回推会把界面拉回真实值，
      // 这里再推一次收起只会让用户以为已经生效
      if (saveHidden({ foldDefaults: defaults })) applyFoldAll?.(defaults)
      return
    }
    if (act.type === 'foldRemember') { saveHidden({ foldRemember: act.open === true }); return }
    // 隐藏 Tab 时要兜住「核心 Tab / 核心卡」：这两个函数只放行可隐藏的
    if (act.type === 'tab' && act.key) { toggleTabVisibility(act.key as TabKey, act.hidden === true) }
    if (act.type === 'card' && act.key) toggleCardVisibility(act.key, act.hidden === true)
  }

  return { onDisplayManagerUpdate, unhideCard }
}

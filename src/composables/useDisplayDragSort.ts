/*
 * 「管理显示内容」的拖拽调序：拖起 / 落点 / 跨区拦截与写回 cardOrder / pinnedCards。
 *
 * 为什么单独成文件：DisplayManager.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只改顺序、不搬 DOM（主界面的排序同样只写 CSS order）；置顶区与普通区不互通。
 *
 * 外部触点全部注入：域内不反向引用 DisplayManager。
 */
import { ref } from 'vue'
import { MERGED_CARD_ROOT, cardRootKey } from '../constants/display'

export function useDisplayDragSort(opts: {
  getCfg: () => any
  getSearchIndex: () => Record<string, { label: string; tab: string; keys: string }>
  isSearching: () => boolean
  cardsOf: (tabKey: string) => Array<{ key: string }>
  isPinnedRoot: (root: string) => boolean
  onUpdate: (action: any) => void
}) {
  // 只改顺序、不搬 DOM（主界面的排序同样只写 CSS order）：搬 DOM 会让 v-if / 事件绑定失效
  const dragKey = ref('')
  const dragTab = ref('')
  const dragOverKey = ref('')

  // 搜索态不给拖：只显示命中项时，「插到谁前面」的结果在完整列表里并不直观
  // 合并卡的次要行（timer）也不给拖：它和主卡（focus）是同一个卡根，拖它等于拖主卡，容易误解
  function canDrag(key: string): boolean {
    return !opts.isSearching() && !MERGED_CARD_ROOT[key]
  }
  function dragTitle(key: string): string {
    if (opts.isSearching()) return '搜索状态下不能调序，清空搜索后再拖'
    if (MERGED_CARD_ROOT[key]) return '这张卡跟着它的主卡走，请拖上面那张'
    return '按住拖动，调整本组内顺序'
  }
  function onDragStart(e: DragEvent, tabKey: string, key: string) {
    if (!canDrag(key)) { e.preventDefault(); return }
    dragKey.value = key
    dragTab.value = tabKey
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move'
      // Firefox 不 setData 就不认这次拖拽
      e.dataTransfer.setData('text/plain', key)
    }
  }
  function onDragOver(e: DragEvent, tabKey: string, key: string) {
    if (!dragKey.value || dragTab.value !== tabKey) return
    // 落点按卡根算：合并卡的次要行（计时）与主卡是同一张卡，拖到它身上等于拖到主卡
    const to = cardRootKey(key)
    if (dragKey.value === to) return
    // 置顶区与普通区不互通：跨区拖既不置顶也不改顺序，干脆不给落点高亮
    if (opts.isPinnedRoot(dragKey.value) !== opts.isPinnedRoot(to)) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    dragOverKey.value = to
  }
  function onDragLeave(_e: DragEvent, key: string) {
    if (dragOverKey.value === cardRootKey(key)) dragOverKey.value = ''
  }
  function onDragEnd() {
    dragKey.value = ''
    dragTab.value = ''
    dragOverKey.value = ''
  }
  function onDrop(e: DragEvent, tabKey: string, key: string) {
    e.preventDefault()
    const from = dragKey.value
    const fromTab = dragTab.value
    onDragEnd()
    if (!from || fromTab !== tabKey) return
    const to = cardRootKey(key)
    if (from === to) return
    const fromPinned = opts.isPinnedRoot(from)
    if (fromPinned !== opts.isPinnedRoot(to)) return
    // 合并卡的两个子行只算一张卡：按卡根去重后取显示顺序，否则插到「计时」那一行
    // 会在 cardOrder 里留下 timer，主界面再按卡根归一，落点和预期错一格
    const keys: string[] = []
    for (const c of opts.cardsOf(tabKey)) {
      const root = cardRootKey(c.key)
      if (!keys.includes(root)) keys.push(root)
    }
    const i = keys.indexOf(from)
    const j = keys.indexOf(to)
    if (i < 0 || j < 0) return
    keys.splice(j, 0, keys.splice(i, 1)[0])
    if (fromPinned) {
      emitPinOrder(tabKey, keys.filter((k) => opts.isPinnedRoot(k)))
      return
    }
    opts.onUpdate({ type: 'cardOrder', key: tabKey, list: mergePinnedIntoOrder(tabKey, keys.filter((k) => !opts.isPinnedRoot(k))) })
  }
  // 拖拽只能排非置顶卡，但写回 cardOrder 时必须把置顶卡留在它**原来的格子**里：
  // 若直接剔掉，用户随后拖别的卡就把置顶卡的名次从配置里抹掉了，取消置顶只能补到组尾。
  // 做法：以旧 cardOrder 为骨架，记下每张置顶卡「前面有几张非置顶卡」，再按这个空位插回新顺序。
  // 旧顺序里没有的置顶卡不补 —— 那说明它还没进过自定义顺序，取消置顶本来就该按模板原位落回。
  function mergePinnedIntoOrder(tabKey: string, movable: string[]): string[] {
    const prev: string[] = []
    for (const k of opts.getCfg().cardOrder?.[tabKey] || []) {
      const root = cardRootKey(k)
      if (!prev.includes(root)) prev.push(root)
    }
    const slots: Array<{ root: string; before: number }> = []
    let n = 0
    for (const root of prev) {
      if (opts.isPinnedRoot(root)) slots.push({ root, before: n })
      else n++
    }
    const out: string[] = []
    let i = 0
    for (const root of movable) {
      while (slots.length && slots[0].before <= i) out.push(slots.shift()!.root)
      out.push(root)
      i++
    }
    while (slots.length) out.push(slots.shift()!.root)
    return out
  }
  // 置顶区内部调序：只重排本组置顶卡在 pinnedCards 里的相对位置，其它分组的置顶卡原位不动
  //（pinnedCards 是全分组共享的一份列表，整份重写会把别组的置顶顺序也搅乱）
  function emitPinOrder(tabKey: string, tabPinned: string[]) {
    const index = opts.getSearchIndex()
    const all = opts.getCfg().pinnedCards || []
    let i = 0
    const next = all.map((k: string) => (index[k]?.tab === tabKey ? (tabPinned[i++] ?? k) : k))
    opts.onUpdate({ type: 'pinOrder', list: next })
  }

  return { dragKey, dragTab, dragOverKey, canDrag, dragTitle, onDragStart, onDragOver, onDragLeave, onDragEnd, onDrop }
}

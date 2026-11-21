/*
 * 气泡模块面板的拖拽排序：三态拖起 + 五种落点判定 + 末尾空白区。
 *
 * 为什么单独成文件：BubbleModPanel.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只有拖拽期间的临时态与 DOM 事件；落点换算完把新行数组交给父组件统一落盘。
 *
 * 外部触点全部注入：域内不反向引用 BubbleModPanel。
 */
import { reactive, ref } from 'vue'
import { dropModule, moveModuleEnd, moveRowEnd, moveRowTo } from './useBubble'

export function useBubbleDragSort(opts: {
  getRows: () => any[][]
  push: (next: any[][]) => void
  say: (msg?: string, err?: boolean) => void
  clearMsg: () => void
}) {
  // 三态：拖模块块、拖整行手柄 ⠿、拖到列表下方空白区（末尾）。落点五态由 dragover 实时算出：
  // 模块块横向靠边（xRel < 0.2 / > 0.8）判「并入行首 / 行尾」，否则按纵向上下半判「另起一行插在前 / 后」。
  // 用 HTML5 DnD 而非自研触摸手势 —— 设置窗是桌面环境，且本项目 AssetsView 画廊已用同一套（现网可用）。
  // 拖拽只改排序，不新造数据结构：全部落到 bubble-edit.js 的纯函数，失败（超上限等）只提示不落库。
  const dragKind = ref<'' | 'mod' | 'row'>('')
  const dragFrom = reactive({ ri: -1, mi: -1 })
  const dropRi = ref(-1)
  const dropZone = ref<'' | 'pairL' | 'pairR' | 'before' | 'after'>('')
  // 拖到列表下方空白区 = 挪到末尾（此时行级高亮要清掉，改由末尾区自亮）
  const dropEnd = ref(false)

  function dragReset() {
    dragKind.value = ''
    dragFrom.ri = -1
    dragFrom.mi = -1
    dropRi.value = -1
    dropZone.value = ''
    dropEnd.value = false
  }

  function onModDragStart(ri: number, mi: number, e: DragEvent) {
    dragKind.value = 'mod'
    dragFrom.ri = ri
    dragFrom.mi = mi
    dropEnd.value = false
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('text/plain', 'mod:' + ri + ':' + mi)
    }
  }
  function onRowDragStart(ri: number, e: DragEvent) {
    dragKind.value = 'row'
    dragFrom.ri = ri
    dragFrom.mi = -1
    dropEnd.value = false
    if (e.dataTransfer) {
      e.dataTransfer.effectAllowed = 'move'
      e.dataTransfer.setData('text/plain', 'prow:' + ri)
    }
  }
  // 行落点判定：模块块横向靠边 → 并入；否则按纵向上下半 → 另起一行插在行前 / 后
  function onRowDragOver(ri: number, e: DragEvent) {
    if (!dragKind.value) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    dropEnd.value = false
    dropRi.value = ri
    if (dragKind.value === 'row') { dropZone.value = 'before'; return }
    const el = e.currentTarget as HTMLElement
    const rc = el.getBoundingClientRect()
    if (!rc.width) return
    const xRel = (e.clientX - rc.left) / rc.width
    if (xRel < 0.2) { dropZone.value = 'pairL'; return }
    if (xRel > 0.8) { dropZone.value = 'pairR'; return }
    dropZone.value = (e.clientY - rc.top) < rc.height / 2 ? 'before' : 'after'
  }
  function onRowDragLeave(ri: number, e: DragEvent) {
    // 在行内子元素之间移动也会触发 dragleave，若直接清掉高亮会闪烁；
    // 只有真正离开整行（relatedTarget 不在行内）才清
    const to = e.relatedTarget as Node | null
    if (to && (e.currentTarget as HTMLElement).contains(to)) return
    if (dropRi.value === ri) { dropRi.value = -1; dropZone.value = '' }
  }
  // 行上落子：按拖的是什么分发到对应纯函数
  function onRowDrop(ri: number, e: DragEvent) {
    e.preventDefault()
    e.stopPropagation()
    const kind = dragKind.value
    const from = dragFrom.ri
    const zone = dropZone.value
    dragReset()
    if (kind === 'row' && from >= 0 && zone) opts.push(moveRowTo(opts.getRows(), from, ri, zone))
    else if (kind === 'mod' && from >= 0 && zone) {
      const r = dropModule(opts.getRows(), from, dragFrom.mi, ri, zone)
      if (!r.ok) { opts.say(r.reason, true); return }
      opts.clearMsg()
      opts.push(r.rows)
    }
  }
  // 空白区：行级拖拽 → 挪到末尾；模块块 → 独立成末尾一行
  function onEndDragOver(e: DragEvent) {
    if (!dragKind.value) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    dropRi.value = -1
    dropZone.value = ''
    dropEnd.value = true
  }
  function onEndDrop(e: DragEvent) {
    e.preventDefault()
    const kind = dragKind.value
    const from = dragFrom.ri
    const mi = dragFrom.mi
    dragReset()
    if (kind === 'row' && from >= 0) opts.push(moveRowEnd(opts.getRows(), from))
    else if (kind === 'mod' && from >= 0) opts.push(moveModuleEnd(opts.getRows(), from, mi))
  }

  // 落点高亮：口径取自上游 bubbleDropShadow —— 并入用内阴影（左右）、另起行用外阴影（上下）
  function dropStyle(ri: number): Record<string, string> {
    if (dropRi.value !== ri || !dropZone.value) return {}
    if (dropZone.value === 'before') return { boxShadow: '0 -3px 0 var(--accent)' }
    if (dropZone.value === 'after') return { boxShadow: '0 3px 0 var(--accent)' }
    if (dropZone.value === 'pairL') return { boxShadow: 'inset 3px 0 0 var(--accent)' }
    return { boxShadow: 'inset -3px 0 0 var(--accent)' }
  }

  return {
    dragKind, dragFrom, dropRi, dropZone, dropEnd, dragReset,
    onModDragStart, onRowDragStart, onRowDragOver, onRowDragLeave, onRowDrop, onEndDragOver, onEndDrop,
    dropStyle,
  }
}

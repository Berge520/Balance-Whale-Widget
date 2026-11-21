/*
 * 「资源 → 形象」画廊的拖拽排序：三态（拖起 / 悬停目标 / 前半后半）与落点换算。
 *
 * 为什么单独成文件：AssetsView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只有拖拽期间的临时态与四个 DOM 事件处理，不改画廊数据；
 * 落点换算完把「移动哪张到第几位」交给父级统一落盘。
 *
 * 外部触点全部注入：域内不反向引用 AssetsView。
 */
import { ref } from 'vue'
import type { SkinGallery, SkinMeta } from '../types/services'

export function useSkinDragSort(opts: {
  getGallery: () => SkinGallery
  move: (ids: string[], index: number, label?: string) => void
}) {
  // 拖拽排序：三态（draggingId / dragOverId / dragOverAfter）
  const draggingId = ref('')
  const dragOverId = ref('')
  const dragOverAfter = ref(false)
  function onSkinDragStart(id: string, e: DragEvent) {
    draggingId.value = id
    if (e.dataTransfer) { e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', id) }
  }
  function onSkinDragOver(it: SkinMeta, e: DragEvent) {
    if (!draggingId.value || draggingId.value === it.id) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move'
    const el = e.currentTarget as HTMLElement
    const r = el.getBoundingClientRect()
    dragOverId.value = it.id
    dragOverAfter.value = e.clientX > r.left + r.width / 2
  }
  function onSkinDragEnd() {
    draggingId.value = ''
    dragOverId.value = ''
    dragOverAfter.value = false
  }
  function onSkinDrop(it: SkinMeta, e: DragEvent) {
    e.preventDefault()
    const from = draggingId.value
    const after = dragOverAfter.value
    draggingId.value = ''
    dragOverId.value = ''
    dragOverAfter.value = false
    if (!from || from === it.id) return
    const ids = opts.getGallery().items.map((x) => x.id).filter((id) => id !== from)
    let index = ids.indexOf(it.id)
    if (index < 0) return
    if (after) index += 1
    opts.move([from], index, '已移动 1 张')
  }

  return { draggingId, dragOverId, dragOverAfter, onSkinDragStart, onSkinDragOver, onSkinDragEnd, onSkinDrop }
}

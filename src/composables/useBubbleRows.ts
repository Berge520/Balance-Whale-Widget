/*
 * 气泡模块面板的行草稿与行操作：modules[] ↔ 二维行、落盘回抛、模块展开态、行增删移动。
 *
 * 为什么单独成文件：BubbleModPanel.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域是所有编辑动作的落盘出口（拖拽 / 字段 / 模块库都经它 push），
 * rows ↔ flat 的互转只走 bubble-edit.js 的同一对函数。
 *
 * 外部触点全部注入：域内不反向引用 BubbleModPanel。
 */
import { ref, watch } from 'vue'
import {
  addModule, addToRow, bubbleApplyRowLayout, bubbleRowsFromMods,
  moveModule, moveRow, removeModule, removeRow,
} from './useBubble'

export function useBubbleRows(opts: {
  getModules: () => any[]
  onChange: (modules: any[]) => void
  say: (msg?: string, err?: boolean) => void
  clearMsg: () => void
}) {
  // 行草稿：进入时按 modules 还原成二维行；外部模块变了（切泡 / 切侧 / 撤销）要重新同步
  const rows = ref<any[][]>(bubbleRowsFromMods(opts.getModules()))
  watch(() => opts.getModules(), (m) => { rows.value = bubbleRowsFromMods(m) })

  // 落盘：压平后回抛（bubbleApplyRowLayout 会重建 row 键，与宿主 normBubbleModules 幂等）
  function push(next: any[][]) {
    rows.value = next
    opts.onChange(bubbleApplyRowLayout(next))
  }

  // —— 展开哪个模块的详细设置（一次只开一个，避免面板过长）——
  const openKey = ref('')
  function modKey(ri: number, mi: number) { return ri + ':' + mi }
  function toggleMod(ri: number, mi: number) {
    const k = modKey(ri, mi)
    openKey.value = openKey.value === k ? '' : k
  }

  // —— 行操作 ——
  function onAddModule(type: string) {
    const r = addModule(rows.value, type)
    if (!r.ok) { opts.say(r.reason, true); return }
    opts.clearMsg()
    push(r.rows)
  }
  function onAddToRow(ri: number, type: string) {
    const r = addToRow(rows.value, ri, type)
    if (!r.ok) { opts.say(r.reason, true); return }
    opts.clearMsg()
    push(r.rows)
  }
  function onRemoveModule(ri: number, mi: number) {
    openKey.value = ''
    push(removeModule(rows.value, ri, mi))
  }
  function onMoveRow(ri: number, dir: number) {
    push(moveRow(rows.value, ri, dir))
  }
  function onRemoveRow(ri: number) {
    openKey.value = ''
    push(removeRow(rows.value, ri))
  }
  // 把某模块整行挪到目标行（下拉选择，作为拖拽的无障碍兜底，键盘也能用）
  function onMoveModuleTo(ri: number, mi: number, e: Event) {
    const target = Number((e.target as HTMLSelectElement).value)
    if (!Number.isFinite(target) || target === ri) return
    push(moveModule(rows.value, ri, mi, target))
  }

  return {
    rows, push, openKey, modKey, toggleMod,
    onAddModule, onAddToRow, onRemoveModule, onMoveRow, onRemoveRow, onMoveModuleTo,
  }
}

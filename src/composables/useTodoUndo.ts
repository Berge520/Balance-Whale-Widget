/*
 * 「待办」删除后的撤回条生命周期：8 秒倒计时、悬停暂停 / 离开续期、撤回调用。
 *
 * 为什么单独成文件：FocusView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 删除由宿主立即执行（挂件侧同步消失），宿主在内存里留最近一条快照，这里只管提示条；
 * 刻意不在前端延迟删除 —— 关掉设置页 / 插件崩溃会让「已删除」变成没删，等于拆成两套事实。
 *
 * 外部触点全部注入：域内不反向引用 FocusView。
 */
import { onUnmounted, ref } from 'vue'
import type { TodoItem, TodoMutateResult, WhaleServices } from '../types/services'

export function useTodoUndo(opts: {
  getServices: () => Partial<WhaleServices>
  show: (msg: string, err?: boolean) => void
  mutate: (r?: TodoMutateResult) => void
}) {
  const UNDO_MS = 8000
  const undo = ref<{ id: string; text: string } | null>(null)
  let undoTimer = 0
  function stopUndoTimer() {
    if (undoTimer) { window.clearTimeout(undoTimer); undoTimer = 0 }
  }
  function dismissUndo() {
    stopUndoTimer()
    undo.value = null
  }
  function showUndo(it: TodoItem) {
    stopUndoTimer()
    undo.value = { id: it.id, text: it.text }
    undoTimer = window.setTimeout(dismissUndo, UNDO_MS)
  }
  // 悬停时暂停自动消失：8 秒对「看到提示再移鼠标去点」刚好够，但别让手慢的用户点空
  function pauseUndo() { stopUndoTimer() }
  function resumeUndo() {
    if (undo.value && !undoTimer) undoTimer = window.setTimeout(dismissUndo, UNDO_MS)
  }
  function undoRemove() {
    const cur = undo.value
    if (!cur) return
    dismissUndo()
    const r = opts.getServices().todoUndoRemove?.(cur.id)
    if (!r) { opts.show('当前宿主不支持撤回', true); return }
    opts.mutate(r)
    if (r.ok) opts.show(`已撤回删除「${cur.text}」`)
  }
  onUnmounted(stopUndoTimer)

  return { undo, dismissUndo, showUndo, pauseUndo, resumeUndo, undoRemove }
}

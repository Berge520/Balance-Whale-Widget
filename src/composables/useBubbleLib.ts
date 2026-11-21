/*
 * 气泡模块面板的「模块库」：存进库、从库取用、删除库项。
 *
 * 为什么单独成文件：BubbleModPanel.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只读写父级下发的 lib 数组（经 emit 回抛），行草稿的变更仍走父级的 push。
 *
 * 外部触点全部注入：域内不反向引用 BubbleModPanel。
 */
import { ref } from 'vue'
import { addLibModule, addModule, cloneRows, libModuleById, removeLibModule } from './useBubble'

export function useBubbleLib(opts: {
  getRows: () => any[][]
  getLib: () => any[]
  push: (next: any[][]) => void
  say: (msg?: string, err?: boolean) => void
  clearMsg: () => void
  labelOf: (type: string) => string
  onLib: (lib: any[]) => void
}) {
  const libOpen = ref(false)
  function onSaveToLib(ri: number, mi: number) {
    const m = opts.getRows()[ri]?.[mi]
    if (!m) return
    const label = m.type === 'text' ? String(m.text || '').slice(0, 10) : (opts.labelOf(m.type))
    opts.onLib(addLibModule(opts.getLib(), m, label))
    opts.say('已存入模块库')
  }
  function onFromLib(id: string) {
    const m = libModuleById(opts.getLib(), id)
    if (!m) return
    const r = addModule(opts.getRows(), m.type)
    if (!r.ok) { opts.say(r.reason, true); return }
    // addModule 造的是空模块，这里换成库里的那份（落到同一行末）
    const next = cloneRows(r.rows)
    next[next.length - 1] = [m]
    opts.clearMsg()
    libOpen.value = false
    opts.push(next)
  }
  function onDelLib(id: string) {
    opts.onLib(removeLibModule(opts.getLib(), id))
  }

  return { libOpen, onSaveToLib, onFromLib, onDelLib }
}

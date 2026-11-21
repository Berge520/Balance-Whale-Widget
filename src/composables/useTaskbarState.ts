/*
 * 设置页「任务栏状态」的展示域。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 宿主实时识别任务栏（显隐 / 所在边 / 厚度），本页每 2s 同步一次，只用于「挂件窗口」卡里
 * 那句说明文案。轮询本身仍由父级的 usePolling 统一驱动（与挂件显隐同频），
 * 这里只提供「读一次」与「文案」两件事。
 *
 * 外部触点全部注入：域内不反向引用 App.vue。
 */
import { computed, reactive } from 'vue'

export function useTaskbarState(opts: { services: () => any }) {
  const taskbar = reactive({ state: '', edge: '', thickness: 0 })
  const edgeName: Record<string, string> = { left: '左侧', top: '顶部', right: '右侧', bottom: '底部' }
  function taskbarSync() {
    try {
      const s = opts.services().getTaskbarState?.()
      if (!s) return
      taskbar.state = s.state || ''
      taskbar.edge = s.edge || ''
      taskbar.thickness = s.thickness || 0
    } catch (err) {}
  }
  const taskbarText = computed(() => {
    const e = edgeName[taskbar.edge] || '任务栏所在边'
    if (taskbar.state === 'visible') return '正在显示：占' + e + ' ' + taskbar.thickness + 'px，挂件已让位'
    if (taskbar.state === 'hidden') {
      return '已自动收起（' + e + (taskbar.thickness ? '，厚 ' + taskbar.thickness + 'px' : '') + '）：挂件贴满边，弹出时自动让位'
    }
    return '未识别到任务栏，挂件按屏幕边缘贴边'
  })

  return { taskbarSync, taskbarText }
}

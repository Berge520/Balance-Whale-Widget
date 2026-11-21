/*
 * 「GitHub 加速」的操作日志：宿主内存环形缓冲的拉取、进行中轮询、实时步骤文案与清空。
 *
 * 为什么单独成文件：AccelView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只读宿主 op 日志，不发起任何加速动作；日志与 hosts 状态同一处刷新（见 refreshGhAccel）。
 *
 * 外部触点全部注入：域内不反向引用 AccelView。
 */
import { computed, onUnmounted, ref, watch } from 'vue'
import type { GhAccelOpLog, WhaleServices } from '../types/services'

export function useGhAccelOps(opts: {
  getServices: () => Partial<WhaleServices>
  // 清空日志后要同步刷新来源追踪（它是宿主现算的，不在日志里）
  refreshTrace: () => void
}) {
  const ghAccelLogFold = ref(false)
  // GitHub 加速操作日志（宿主内存态环形缓冲）。在操作开始/结束时各拉一次：
  // 开始时拿到 running 那条（能看到「正在干什么」），结束时拿到终态（结果 + 耗时）
  const ghAccelOps = ref<GhAccelOpLog[]>([])
  const ghAccelRunning = computed(() => ghAccelOps.value.find((o) => o.state === 'running') || null)
  const ghAccelOpsDone = computed(() => ghAccelOps.value.filter((o) => o.state !== 'running'))
  // 进行中操作里「最值得看的一行」：优先取正在 running 的步骤，没有就取最后一条，
  // 用它拼出主界面顶部的实时进度（用户点完开启就盯着这里，不必去展开日志）。
  // 探测那一步的 detail 会被 opProgress 反复改写为「已测 n/m 个」，正好是最想看到的数字
  const ghAccelLiveStep = computed(() => {
    const run = ghAccelRunning.value
    if (!run || !run.steps.length) return null
    for (let i = run.steps.length - 1; i >= 0; i--) if (run.steps[i].state === 'running') return run.steps[i]
    return run.steps[run.steps.length - 1]
  })
  // 顶部实时进度文案：没有进行中操作时为 null（模板据此不渲染这一块）
  const ghAccelLiveText = computed(() => {
    const run = ghAccelRunning.value
    if (!run) return null
    const s = ghAccelLiveStep.value
    if (!s) return run.title + '…'
    // 探测步骤：只露出「已测 n/m」这个核心数字，标题太长不适合放在顶部
    if (s.detail && /^已测 /.test(s.detail)) return '正在筛选可用 IP（' + s.detail.replace(/^已测\s*/, '') + '）'
    return s.text + (s.detail ? '：' + s.detail : '') + '…'
  })
  function ghOpStateText(s: string) {
    if (s === 'ok') return '成功'
    if (s === 'fail') return '失败'
    if (s === 'cancel') return '已取消'
    return '进行中'
  }
  function ghStepMark(s: string) {
    if (s === 'ok' || s === 'done') return '✓'
    if (s === 'fail') return '✕'
    if (s === 'skip') return '–'
    return '…'
  }
  // 拉取宿主操作日志。start 在操作开始时调（拿到 running 那条，日志区能实时显示「正在干什么」），
  // done 在结束时调（拿终态 + 耗时）。宿主是同步内存读取，开销可忽略
  function pullGhAccelOps() {
    try {
      if (!opts.getServices().ghAccelOpLogs) return
      // 设置页被切到后台（用户去看别的 Tab / 最小化）时没必要每 500ms 深拷贝一次日志：
      // 宿主每次都会序列化最多 50 条 × N 步骤，探测中步骤一直在长，拷贝量并不小。
      // 后台时不拉，回到前台由 visibilitychange 立刻补一次，视觉上不会缺帧
      if (document.hidden) return
      ghAccelOps.value = opts.getServices().ghAccelOpLogs!()
    } catch (err) {}
  }
  // 从后台切回来时立刻补一次，避免停在上次轮询的旧快照
  function onVisibilityChange() {
    if (!document.hidden && ghAccelRunning.value) pullGhAccelOps()
  }
  // 进行中操作的步骤要「边跑边长」。宿主是另一个进程，push 不会通知渲染进程，
  // 只能定时轮询；宿主是同步内存读取，开销可忽略。仅在确实有 running 操作时轮询，
  // 结束后自动停（无操作时零开销）—— 早期只在开始/结束各拉一次，中间步骤全是空的
  let ghAccelOpTimer: number | null = null
  function startGhAccelOpPoll() {
    if (ghAccelOpTimer !== null) return
    ghAccelOpTimer = window.setInterval(pullGhAccelOps, 500)
  }
  function stopGhAccelOpPoll() {
    if (ghAccelOpTimer === null) return
    window.clearInterval(ghAccelOpTimer)
    ghAccelOpTimer = null
  }
  watch(ghAccelRunning, (now) => {
    if (now) {
      pullGhAccelOps()
      startGhAccelOpPoll()
    } else {
      stopGhAccelOpPoll()
      pullGhAccelOps() // 收尾再拉一次，保证拿到终态（state / summary / 耗时）
    }
  })
  onUnmounted(stopGhAccelOpPoll)
  document.addEventListener('visibilitychange', onVisibilityChange)
  onUnmounted(() => document.removeEventListener('visibilitychange', onVisibilityChange))
  // 打开日志折叠区时主动拉一次：否则用户没操作过就展开会看到空列表
  function toggleGhAccelLog() {
    ghAccelLogFold.value = !ghAccelLogFold.value
    if (ghAccelLogFold.value) pullGhAccelOps()
  }
  // 单条操作的步骤默认收起，只留「状态 + 标题 + 摘要 + 耗时」一行 —— 日志一多，
  // 展开全部步骤会变成几十行流水，想看的「哪次失败了」反而被淹掉。点标题行展开细节
  const ghOpOpen = ref<Record<number, boolean>>({})
  function toggleGhOp(id: number) {
    ghOpOpen.value[id] = !ghOpOpen.value[id]
  }
  // 清日志：日志是内存态，清了不影响 hosts / IP 表 / 来源追踪，且下一次操作马上又会有新记录，
  // 误点的代价只是「重新操作一次」，不值得再加一次确认打断
  function clearGhAccelLogs() {
    if (!opts.getServices().ghAccelClearOpLogs) return
    try {
      opts.getServices().ghAccelClearOpLogs!()
    } catch (err) {}
    stopGhAccelOpPoll() // 被清掉的可能正是那条 running，轮询没意义了
    ghOpOpen.value = {}
    opts.refreshTrace()
    pullGhAccelOps()
  }

  return {
    ghAccelLogFold, ghAccelOps, ghAccelRunning, ghAccelOpsDone,
    ghAccelLiveStep, ghAccelLiveText, ghOpStateText, ghStepMark, ghOpOpen,
    toggleGhAccelLog, toggleGhOp, clearGhAccelLogs, pullGhAccelOps,
  }
}

/*
 * 「资源」页的下载进度轮询：宿主内存快照 → 进度条文案。
 *
 * 为什么单独成文件：AssetsView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只读宿主快照（downloadProgress），不碰素材状态；下载动作本身在
 * useSkinDownloads / SharedSoundsPanel 里，它们只负责在开始时调 `dlTickStart`。
 *
 * 外部触点全部注入：域内不反向引用 AssetsView。
 */
import { computed, onUnmounted, ref } from 'vue'
import type { DownloadProgress, WhaleServices } from '../types/services'
import { fmtBytes } from '../utils/format'
import { isPageVisible } from '../utils/page-visibility'

export function useDownloadProgress(opts: {
  getServices: () => Partial<WhaleServices>
}) {
  const dlProgress = ref<DownloadProgress | null>(null)
  let dlTickTimer = 0
  // 终态（done / failed）后的清场定时器。原先「留 8 秒再清」只写在 dlTick 里，
  // 而 dlTick 一进终态就自己停掉了轮询 —— 没人再调它，进度盒于是永久挂在页面上
  let dlClearTimer = 0
  const DL_TICK_MS = 250
  const DL_DONE_KEEP_MS = 8000
  const DL_CLOCK_SLACK_MS = 2000
  // 终态：完成 / 失败 / 用户取消。三者都不会再变，轮询可以停；取消按灰色呈现，不当故障
  const isTerminal = (s: DownloadProgress) => s.phase === 'done' || s.phase === 'failed' || s.phase === 'cancelled'
  function dlScheduleClear() {
    if (dlClearTimer) return
    dlClearTimer = window.setTimeout(() => {
      dlClearTimer = 0
      dlProgress.value = null
    }, DL_DONE_KEEP_MS)
  }
  function dlTick() {
    // ⚠️ 页面隐藏时跳过本轮读宿主：下载进度 250ms 一跳，比 dsh 的 1Hz 还密 4 倍，
    //    下载大素材包几分钟 = 隐藏期间几百次 IPC 全白跑（用户根本看不到进度盒）。
    //    只跳过「读宿主 + 写响应式」，**不停表**：下载完成与否要等下次真读到终态才知道，
    //    擅自停表会让进度盒永久挂在页面上（这里原本就有「谁负责停表」的历史坑，见文件头）。
    //    切回可见后下一拍立刻恢复正常读取，隐藏期间的空转只是一次立即 return。
    if (!isPageVisible()) return
    let s: DownloadProgress | null = null
    try {
      s = opts.getServices().downloadProgress?.() || null
    } catch (err) { /* 预期分支：宿主快照读不到就当作没有进度，不影响下载本身 */ }
    if (s && isTerminal(s)
      && Date.now() - Number(s.at || 0) > DL_DONE_KEEP_MS + DL_CLOCK_SLACK_MS) {
      s = null
    }
    dlProgress.value = s
    if (!s) { dlTickStop(); return }
    if (isTerminal(s)) {
      // 终态不会再变，停轮询；但结果要留一会儿让人看清，到点再清场
      dlTickStop()
      dlScheduleClear()
      return
    }
    // 进行中：撤掉上一轮残留的清场定时器（8 秒内连着下第二张时会撞上），否则它到点会把这次的进度抹掉
    if (dlClearTimer) { window.clearTimeout(dlClearTimer); dlClearTimer = 0 }
  }
  function dlTickStart() {
    dlTick()
    if (!dlTickTimer) dlTickTimer = window.setInterval(dlTick, DL_TICK_MS)
  }
  function dlTickStop() {
    if (dlTickTimer) { window.clearInterval(dlTickTimer); dlTickTimer = 0 }
  }
  const dlPercent = computed<number | null>(() => {
    const s = dlProgress.value
    if (!s || !s.totalKnown || !(s.total > 0)) return null
    return Math.max(0, Math.min(100, Math.round((Number(s.received) || 0) / s.total * 100)))
  })
  const dlAmountText = computed<string>(() => {
    const s = dlProgress.value
    if (!s) return ''
    const got = fmtBytes(Number(s.received) || Number(s.bytes) || 0)
    return s.totalKnown && s.total > 0 ? `${got} / ${fmtBytes(s.total)}` : got
  })

  onUnmounted(() => {
    dlTickStop()
    if (dlClearTimer) { window.clearTimeout(dlClearTimer); dlClearTimer = 0 }
  })

  return { dlProgress, dlPercent, dlAmountText, dlTickStart }
}

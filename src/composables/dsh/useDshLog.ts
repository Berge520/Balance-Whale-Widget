// dsh 日志面板的开合 + DOM 节点回传 + 自动滚底 —— 从 ../useDsh.ts 拆出（2026-11-20 第七批）。
//
// 为什么单独成文件：这段自成一条闭环（一个状态位 + 一个 DOM 引用 + 一个「跟着新日志滚到底」的 watch），
// 却要被三拨人写：主控动作（dshDo / dshMaintain / dshClearLock 出错时自动展开）、异步收尾（dshSettle）、
// 用户点按钮（dshLogToggle）。三处都直接写 `dshLogOpen.value = true` 的话，展开后「滚到底」这一步
// 只在 dshLogToggle 里做，另外两处就停在日志顶部 —— 而这恰恰是最需要看尾部的时候。
// 所以这里把「展开」收成唯一动作 dshLogShow()，顺手把「先展开、滚不到再补一次」做对。
//
// ⚠️ 不反向 require ../useDsh：日志节点由 DshMainCard 经 setDshLogEl 回传，快照 `dsh` 是同一个
//    可变对象（读 dsh.log 只为滚底，不写它）。
import { nextTick, ref, watch } from 'vue'

export function useDshLog(opts: {
  // 与父域共享的同一个快照对象：只读 log 判断要不要滚（不写）
  dsh: { log: string }
}) {
  const { dsh } = opts

  const dshLogOpen = ref(false)
  // 日志 <pre> 的 DOM 节点。模板在 views/DshMainCard.vue 里（还是 v-if 渲染），
  // 由组件 watch 到节点变化时经 setDshLogEl 回传，这里只管「展开时滚到底」
  const dshLogEl = ref<HTMLElement | null>(null)
  function setDshLogEl(el: HTMLElement | null) {
    dshLogEl.value = el
  }

  // 滚到底。⚠️ 必须等 nextTick：节点是 v-if 渲染的，刚展开那一刻 DOM 还不存在，
  // 直接 scrollTop 会算在旧节点（或 null）上，日志长了仍停在顶部
  function dshLogScrollToEnd() {
    nextTick(() => {
      const el = dshLogEl.value
      if (el) el.scrollTop = el.scrollHeight
    })
  }

  // 「确保日志可见」：主控动作与异步收尾用它，语义是「出事了，让用户看得见现场」，
  // 已经展开时不折叠、只补一次滚底（用户可能往下翻过，滚回去是可接受的代价 —— 日志更新了）
  function dshLogShow() {
    if (!dshLogOpen.value) dshLogOpen.value = true
    dshLogScrollToEnd()
  }

  function dshLogToggle() {
    if (!dshLogOpen.value) {
      dshLogOpen.value = true
      dshLogScrollToEnd()
    } else dshLogOpen.value = false
  }

  // 日志跟着更新滚到底部（只看得到最新几行）
  watch(() => dsh.log, () => {
    if (!dshLogOpen.value) return
    dshLogScrollToEnd()
  })

  return { dshLogOpen, dshLogEl, setDshLogEl, dshLogToggle, dshLogShow }
}

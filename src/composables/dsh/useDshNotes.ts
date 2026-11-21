// dsh 版本说明的「新鲜度判据 + 取数」—— 从 useDsh.ts 搬出（P2 第二刀第六域）。
//
// 抽出的理由：这一片是「取说明 + 判新鲜度」一条完整链路，跟版本列表本身又不相同 ——
// 版本列表（dshQueryVersions）决定「装哪一版」，说明（这里）只描述「装的那一版改了什么」。
// 搬出后 useDsh.ts 的体量才有余量容纳主控卡新收的动作函数（体积棘轮只降不升）。
//
// 约定（与其余 dsh 域一致）：依赖由调用方注入，本模块不反向引用 useDsh / App.vue；
// 返回名保持原样，useDsh.ts 的扁平返回表据此原样转出。
import { computed, onUnmounted, watch } from 'vue'

// 「这份说明算的是哪一段」——与宿主 dsh.js 的 loadNotes **逐字**对应：
// 宿主的键是 `newerByTime(target, installed) ? installed + '->' + target : target`。
// 为什么必须逐字：键一旦不一致，新鲜度就恒为 false —— 界面永远停在「正在获取说明…」，
// 再重取多少次都没用（判据问题，不是数据问题）。dshVerNewer 是宿主 newerByTime 的副本，
// 两边都得按 times 发布时间，其中一方退回 semver 就会漂。
export function useDshNotesResolved(opts: {
  dsh: { notes?: { resolvedTarget?: string } & Record<string, any>; versions?: any }
  dshTargetVersion: { value: string }
  // 实装版本（全局优先）：用 getter 传，免得在 useDsh 里踩解构时序
  dshInstalledVerOf: () => string
  dshNotesOkOf: () => boolean
  dshVerNewer: (a: string, b: string) => boolean
}) {
  const { dsh, dshTargetVersion, dshInstalledVerOf, dshNotesOkOf, dshVerNewer } = opts

  const dshNotesResolved = computed(() => {
    const target = dshTargetVersion.value
    if (!target) return ''
    const installed = dshInstalledVerOf()
    return installed && dshVerNewer(target, installed) ? installed + '->' + target : target
  })

  // 是否「这份结论属于当前这组版本」。异步回传的 notes 会在换版本后继续挂在界面上，
  // 拿旧结论冒充当前这一段，轻则张冠李戴，重则把折叠行一起藏掉（用户连点开重取的入口都没有）
  const dshNotesFresh = () => {
    const n = dsh.notes as any
    if (!n || !dshNotesOkOf()) return false
    return n.resolvedTarget === dshNotesResolved.value
  }

  return { dshNotesResolved, dshNotesFresh }
}

// 说明面板的呈现派生（三种档位）+ 取数期间 600ms 快轮询。
// 「查询可用版本」的收尾已随第十五批搬到 ./useDshVersionQuery.ts（它与本域的取数无耦合，
// 原先只是恰好在同一个函数体里）；本域只读 dsh.notes / dshFolds.notes。
export function useDshNotes(opts: {
  dsh: any
  dshInstalledVer: { value: string }
  dshTargetVersion: { value: string }
  dshNotesFresh: () => boolean
  dshFolds: { notes: boolean }
  dshLoadNotes: (force?: boolean) => void
  // 取数期间快轮询要用：立刻拉一次快照（不改 4s 主轮询）
  dshStatus: () => void
}) {
  const {
    dsh, dshInstalledVer, dshTargetVersion, dshNotesFresh, dshFolds, dshLoadNotes, dshStatus,
  } = opts

  // —— 版本说明的呈现 ——
  // 三种：
  //  · 有内容（区间聚合、或单版本自己那一版）→ 折叠行 + 展开的清单；
  //  · 已是最新（empty）→ 一行纯文案，明确告诉用户「查过了，没有新版本」；
  //  · 还没取到（notes 为 null）→ **仍给折叠行**（右侧显示「展开」），点开才去取。
  // 最后这一档是必需的：说明要联网才有，入口若也等结果才渲染就成死锁 —— 用户永远点不到。
  const dshNotes = computed<any>(() => dsh.notes)
  const dshNotesOk = computed(() => !!(dshNotes.value && dshNotes.value.ok))
  const dshNotesFilled = computed(() => !!(dshNotesOk.value && !dshNotes.value.empty && Array.isArray(dshNotes.value.sections) && dshNotes.value.sections.length))
  const dshHasNotes = computed(() => dshNotesFilled.value && dshNotesFresh())
  // 折叠行摘要：说「跨 N 个版本」还是「这一版」，取决于说明覆盖了几个版本；
  // 单版本模式只有 1 个版本，此时写「跨 1 个版本」很别扭（听着像升级跨度），改说「所选版本 x」
  const dshNotesSummary = computed(() => {
    const n = dshNotes.value
    if (!n || !dshNotesOk.value || !dshNotesFresh()) return ''
    if (n.empty) return ''
    const ver = Array.isArray(n.versions) ? n.versions.length : 0
    const head = ver > 1 ? '实装 → 最新跨 ' + ver + ' 个版本' : '所选版本 ' + ((n.versions && n.versions[0]) || '')
    return head + ' · 共 ' + (n.total || 0) + ' 条'
  })
  // 已是最新（查过、空区间、且结论属于当前这组版本）：只给一行纯文案
  const dshNotesLatest = computed(() => !!(dshNotesOk.value && dshNotes.value.empty && dshNotesFresh()))
  // 折叠行是否渲染：有区间、或已是最新、或还没取到 —— 三种都要给入口。
  // 只排除「连版本列表都没有」这一前提（版本都没查到，区间无从谈起）
  const dshNotesRow = computed(() => {
    if (dshHasNotes.value || dshNotesLatest.value) return true
    return !!(dsh.versions && dsh.versions.latest)
  })
  // 说明面板**展开期间**实装 / 目标版本一变就立刻重取 —— 用户换完下拉不必收起再展开。
  // 只在展开时生效是刻意的：不点开就不该占用一趟网络（上游固定吐 380KB 全量）。
  // 收起态下版本变了不重取：展开时 dshNotesFresh() 判否 → 落回「正在获取说明…」，
  // 用户点开那一下 dshToggleNotes 会补取（不会静默死局）。
  watch([dshInstalledVer, dshTargetVersion, () => dsh.notesBusy], () => {
    if (!dshFolds.notes || dsh.notesBusy) return
    if (!dshNotesFresh()) dshLoadNotes(true)
  })
  // 取数结果靠 dshPolling 回传，而它是 4s 一跳的粗粒度轮询；说明实测 0.3~2.9s，
  // 用 4s 去接平均要多等半格（用户观感就是「获取要好几秒」）。故取数期间额外挂 600ms 快轮询，
  // notesBusy 落回 false 就停 —— 自限时，真失败/超时也仍有 4s 那条兜底
  let dshNotesFastTimer = 0
  function dshNotesFastStop() {
    if (dshNotesFastTimer) { window.clearInterval(dshNotesFastTimer); dshNotesFastTimer = 0 }
  }
  watch(() => dsh.notesBusy, (busy: boolean) => {
    if (busy && !dshNotesFastTimer) {
      dshNotesFastTimer = window.setInterval(() => {
        dshStatus()
        if (!dsh.notesBusy) dshNotesFastStop()
      }, 600)
    } else if (!busy) {
      dshNotesFastStop()
    }
  })
  onUnmounted(dshNotesFastStop)

  return {
    dshNotes,
    dshNotesOk,
    dshNotesFilled,
    dshHasNotes,
    dshNotesSummary,
    dshNotesLatest,
    dshNotesRow,
    dshNotesFastStop,
  }
}

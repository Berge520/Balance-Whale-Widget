/*
 * 「开发者」Tab 里六张 dsh 卡的折叠态与「读过才预读 / 过期才重读」账本。
 *
 * 为什么单独成文件：App.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只关心「卡展开了吗、读过了吗、上次读是多久前」，真正的取数在 useDsh 里 ——
 * 故刷新动作按回调注入（且必须是惰性的：useDsh 在本域之后构造，直接取值会踩 TDZ）。
 *
 * 外部触点全部注入：域内不反向引用 App.vue。
 */
import { reactive } from 'vue'
import { useFold } from './useFold'

export function useDevCards(opts: {
  refresh: {
    dshUsage: () => void
    dshDump: () => void
    dshExport: () => void
    dshIsolate: () => void
    dshBackup: () => void
    dshMarketStatus: () => void
    diagnose: () => void
  }
}) {
  // 两张统计卡默认收起，首次「展开」时才读取：宿主是同步扫文件（会话日志可能几十 MB），
  // 不看不读，避免每次进开发者 Tab 都无条件付一次扫描成本；展开后即读，也不用手动再点一下。
  // 收起时摘要只在「本会话已读过」之后才显示（否则露「点击展开查看」），保证折叠 = 不预读。
  // 六张开发卡的折叠态走 useFold：保留「默认收起 + 首次展开才读」的原行为，
  // 同时让「管理显示内容」里的默认展开/收起与记忆开关能管到它们。
  // 模板与 toggleDevCard 里大量用 devFolds.xxx 读写，故用 getter/setter 转给各自的实例
  const devFoldStates = {
    dshUsage: useFold('dshUsage', false),
    diagnose: useFold('dshDiagnose', false),
    dshDump: useFold('dshDump', false),
    dshIsolate: useFold('dshIsolate', false),
    dshMarket: useFold('dshMarket', false),
    dshExport: useFold('dshExport', false),
  }
  const devFolds = reactive({
    get dshUsage() { return devFoldStates.dshUsage.open },
    set dshUsage(v: boolean) { devFoldStates.dshUsage.open = v },
    get diagnose() { return devFoldStates.diagnose.open },
    set diagnose(v: boolean) { devFoldStates.diagnose.open = v },
    get dshDump() { return devFoldStates.dshDump.open },
    set dshDump(v: boolean) { devFoldStates.dshDump.open = v },
    get dshIsolate() { return devFoldStates.dshIsolate.open },
    set dshIsolate(v: boolean) { devFoldStates.dshIsolate.open = v },
    get dshMarket() { return devFoldStates.dshMarket.open },
    set dshMarket(v: boolean) { devFoldStates.dshMarket.open = v },
    get dshExport() { return devFoldStates.dshExport.open },
    set dshExport(v: boolean) { devFoldStates.dshExport.open = v },
  })
  // 读过的卡 → 读完那一刻的时间戳（0 = 没读过）。用时间戳而非布尔（P5，2026-10-09）：
  // 布尔是「本会话读过了」的永久态，而宿主侧的 dsh 数据是**会变的** —— 用户本页收起卡、
  // 去别处 dsh 装了插件 / 换了 profile，回来时折叠标题上的摘要还是旧数字，看着像插件没刷新。
  // 记时间戳后由 onWindowActive 判是否过期，过期就重读一次。
  const devStatsLoaded = reactive<Record<string, number>>({ dshUsage: 0, diagnose: 0, dshDump: 0, dshIsolate: 0, dshMarket: 0, dshExport: 0 })
  // 回到本窗口时，已读卡超过这个时长就重读。取 5 分钟：
  // 短于它的「切个 tab 又回来」不该重扫（宿主是同步扫文件，会话日志可能几十 MB）；
  // 长于它的（挂机办公一阵再回来）本地快照大概率已经变了。
  // ⚠️ 只用于「重读本地快照」这类廉价动作 —— 勾选联网的卡（dshMarket）不参与自动重读
  const DEV_STATS_STALE_MS = 5 * 60 * 1000
  function markDevCardLoaded(key: string) { devStatsLoaded[key] = Date.now() }

  function toggleDevCard(key: 'dshUsage' | 'diagnose' | 'dshDump' | 'dshIsolate' | 'dshMarket' | 'dshExport') {
    devFolds[key] = !devFolds[key]
    if (!devFolds[key]) return
    if (devStatsLoaded[key]) { markDevCardLoaded(key); return } // 已读过且还开着：只把新鲜度续上，不重读
    markDevCardLoaded(key)
    if (key === 'dshUsage') opts.refresh.dshUsage()
    else if (key === 'dshDump') opts.refresh.dshDump()
    else if (key === 'dshExport') opts.refresh.dshExport()
    else if (key === 'dshIsolate') { opts.refresh.dshIsolate(); opts.refresh.dshBackup() }
    // ⚠️ dshMarket **不在此处联网**：本 Tab 其余卡都是「展开即读本地文件」，
    // 唯独这张卡要发 HTTP。展开就自动抓等于「用户只是翻一眼 tab 就产生一次出站请求」，
    // 与其余卡的语义不一致，且用户没法预知。这里只读本地已装状态（不联网），
    // 目录由用户在卡内显式点「加载目录」才抓。
    else if (key === 'dshMarket') opts.refresh.dshMarketStatus()
    else opts.refresh.diagnose()
  }

  // 回到本窗口时，把**已读过但已过期**的开发者卡重读一遍（P5，2026-10-09）。
  // 判据是「读过时间戳距今超过 DEV_STATS_STALE_MS」，只对**读本地快照**的卡生效。
  // ⚠️ dshMarket 刻意排除：它的「加载目录」是出站 HTTP，绝不能因为用户切回窗口就偷偷发请求 ——
  //    卡内本来就要求用户显式点按钮才抓（见 toggleDevCard 的注释），自动刷新会破坏这条约定。
  // ⚠️ 只重读**曾经读过**的卡（时间戳非 0）：没读过说明用户还没展开过，本就不该预读（折叠 = 不预读）。
  //    dshIsolate 重读时连 dshBackupRefresh 一起走，与 toggleDevCard 的配对一致（两张卡的摘要互相依赖）
  function refreshStaleDevCards() {
    const now = Date.now()
    const stale = (k: string) => devStatsLoaded[k] > 0 && now - devStatsLoaded[k] > DEV_STATS_STALE_MS
    if (stale('dshUsage')) { markDevCardLoaded('dshUsage'); opts.refresh.dshUsage() }
    if (stale('dshDump')) { markDevCardLoaded('dshDump'); opts.refresh.dshDump() }
    if (stale('dshExport')) { markDevCardLoaded('dshExport'); opts.refresh.dshExport() }
    if (stale('dshIsolate')) { markDevCardLoaded('dshIsolate'); opts.refresh.dshIsolate(); opts.refresh.dshBackup() }
    // diagnoseRefresh 会顺带做一次宿主 deep 探测，开销比其余卡大（有 ping/端口探测），
    // 所以只在 dsh 状态轮询已经在跑（开发者 Tab）时才补 —— 这也正是本函数只在该分支被调的原因
    if (stale('diagnose')) { markDevCardLoaded('diagnose'); opts.refresh.diagnose() }
  }

  return { devFolds, devStatsLoaded, toggleDevCard, refreshStaleDevCards }
}

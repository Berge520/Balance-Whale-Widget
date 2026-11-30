// dsh（DeepSeek Harness）开发者区的前端状态与逻辑。
// 从 App.vue 抽出：这九张卡的状态 / 请求 / 轮询 / 清理自成一体，留在设置页里既稀释主逻辑，
// 也让「展开才读、离开即停」这类 dsh 专属约定混在通用设置里难以复核。
// 依赖全部由 App.vue 注入（services / cfg / patchCfg / activeTab ...），本模块不反向引用设置页。
import { reactive, ref } from 'vue'
import type { WhaleServices } from '../types/services'
import { type Flash } from './useFlash'
import { type ServicesDshView } from '../types/services-domain'
import { useDshUsage } from './dsh/useDshUsage'
import { useDshDiagnose } from './dsh/useDshDiagnose'
import { useDshDump } from './dsh/useDshDump'
import { useDshPatchBackup } from './dsh/useDshPatchBackup'
import { useDshIsolate } from './dsh/useDshIsolate'
import { useDshHostCompat } from './dsh/useDshHostCompat'
import { useDshMarket } from './dsh/useDshMarket'
import { useDshNotes, useDshNotesResolved } from './dsh/useDshNotes'
import { useDshLog } from './dsh/useDshLog'
// 快照 / 轮询 / 终态收尾（第八批）：快照 dsh 由它创建并交回同一引用
import { useDshStatus } from './dsh/useDshStatus'
// 版本口径（第九批）：比较 / 目标版本 / 实装版本 / 四处版本文案 / 下拉
import { useDshVersion } from './dsh/useDshVersion'
// 动作发起 + 结果回执（第十批）
import { useDshActions } from './dsh/useDshActions'
import { useDshCoreProgress } from './dsh/useDshCoreProgress'
// 「查询可用版本」的四枚状态 + 发起与收尾（第十五批）：不依赖兄弟域，故建在链路最前
import { useDshVersionQuery } from './dsh/useDshVersionQuery'
// 主控卡界面态（第十四批）：状态一句话 / Node 一行 / 忙态 / 折叠动作 / 自动刷新开关
import { useDshMainPanel } from './dsh/useDshMainPanel'

export function useDsh(opts: {
  services: Partial<WhaleServices> & { dsh: ServicesDshView } // dsh 域必选：Partial 会把整域标成可选，逼出满屏 `services.dsh!`
  cfg: any
  patchCfg: (p: Record<string, any>) => void
  activeTab: any
  DEFAULT_DSH_PORT: number
  useFlash: () => Flash
  usePolling: (fn: () => void, ms: number, immediate?: boolean) => { start: () => void; stop: () => void }
  // 各开发者卡的「读过时间戳」（0 = 没读过）。父级 App.vue 维护，这里只读不写 ——
  // 判真即「读过」（P5 起改为时间戳，语义仍是「本会话读过没有」）
  devStatsLoaded: Record<string, number>
}) {
  const { services, cfg, patchCfg, activeTab, DEFAULT_DSH_PORT, useFlash, usePolling, devStatsLoaded } = opts

// —— DeepSeek Harness（dsh，开发者） ——
const dshFlash: Flash = useFlash()
const dshResult = ref<{ msg: string; err: boolean } | null>(null)
// 快照 / 轮询 / 终态收尾整块搬到 ./dsh/useDshStatus.ts（第八批）。
// 快照 dsh 由子域创建并交回同一引用（市场进度子域往里写 log，喂「运行详情」卡）；
// 版本查询那几枚状态在本文件更靠后声明，走 setDshStatusDeps 后置注入（见子域注释）
const dshStatusDomain = useDshStatus({
  services: services as { dsh: ServicesDshView },
  DEFAULT_DSH_PORT,
  activeTab,
  usePolling,
  dshFlash,
  dshResult,
})
const {
  dsh, dshApply, dshAsync, dshNow, dshStatus, laterStatus, setDshStatusDeps,
} = dshStatusDomain
// 主控卡实时进度子域（1Hz 读 dshProgress 刷日志尾/命令/阶段）：建在 dsh 快照之后。
// 起表回调注入动作域、收表回调后置注入快照域（快照域在本文件更靠前构造，直接传会 TDZ）。
// services 的窄化口径与上面快照域一致（只取 dsh 这一域），不写 `as any` 逃类型检查
const dshCoreProgress = useDshCoreProgress({ services: services as { dsh: ServicesDshView }, dsh })
const { dshCoreTickStart, dshCoreTickStop } = dshCoreProgress
// 日志面板：开合 / DOM 节点回传 / 自动滚底整块搬到 ./dsh/useDshLog.ts（第七批）。
// 展开统一走 dshLogShow()（出错、异步收尾、用户点按钮三处同一入口），见该文件头
const dshLogDomain = useDshLog({ dsh })
// 只解构本文件体内真要用的名字；dshLogEl / dshLogOpen / setDshLogEl / dshLogToggle
// 本文件不引用，由返回对象里的 ...dshLogDomain 过桥
const { dshLogShow } = dshLogDomain
// 二段确认的待确认动作（空串 = 无）。声明放在两个构造点之前：动作域与界面态域都要拿到同一枚 ref，
// 只靠 getter 包装注入；若声明在下方，子域的 getter 在构造期被读就会踩 TDZ（历史教训）
const dshConfirm = ref('')
// 动作发起 + 结果回执整块搬到 ./dsh/useDshActions.ts（第十批）：启停/更新、清日志、维护三段、
// 就近反馈位、打开 Web UI、复制 / 定位 / 选目录 / 改端口，以及「打开过 Web UI」的招揽态 dshWebHint。
// 依赖都在上面几行已就位（services / cfg / 快照 / 终态横幅 / dshAsync / laterStatus / dshLogShow），
// dshConfirm 用 getter/setter 薄壳传：子域不会另存一份确认态，读写都落到上面那一枚 ref
// 动作域的名字除 dshWebHint（下面上升沿 watch 要用）外本文件不直接用，
// 其余统一由返回对象里的 ...dshActionsDomain 过桥
const dshActionsDomain = useDshActions({
  services: services as Pick<WhaleServices, 'copyText'> & { dsh: ServicesDshView },
  cfg,
  patchCfg,
  DEFAULT_DSH_PORT,
  dshFlash,
  dshResult,
  dsh,
  dshConfirm: { get value() { return dshConfirm.value }, set value(v) { dshConfirm.value = v } },
  dshApply,
  dshAsync,
  dshStatus,
  laterStatus,
  dshLogShow,
  dshCoreTickStart,
  dshCoreTickStop,
})
// 本文件体内还要直接用的只有 dshWebHint（「起了就亮」的上升沿 watch 在下方）
const { dshWebHint } = dshActionsDomain

// 折叠区（默认收起，卡片更短）。
// 主控卡里的实际顺序：运行详情 / dsh 故障排查 / 高级选项 / 使用说明 —— 运行详情与排查提到最前，
// 它们是「出问题时才看」的，排在卡尾等于出事时滚不到；高级选项与使用说明是配置与说明，靠后无妨。
// ⚠️ 五格由本文件持有：useDshNotes 也读它的 notes 一格（决定展开时要不要取数），
//    状态文案子域只接收这枚对象、不自己再建一份（两份必然脱钩）。
const dshFolds = reactive({ advanced: false, help: false, trouble: false, versions: false, notes: false })
// 主控卡的界面态（状态一句话 / Node 一行 / 忙态 / 四个折叠动作 / 自动刷新开关 /
// 「起了就亮」的上升沿 watch / 选版兜底 watch）整块搬到 ./dsh/useDshMainPanel.ts（第十四批）。
// ⚠️ 后置注入：dshVersionsQueried / dshQueryFailed 由查询链路子域产出，dshQueryVersions 也在那里；
//    它们都在本文件更靠后（「查询链路装配」段），传值会踩 TDZ，故走 setDshPanelDeps（见该段之后）。
// 这枚对象里的 dshConfirm 用 getter/setter 包装：dshConfirm 虽已上移声明，但仍保留包装器 ——
// 子域拿到的是「只读写 .value」的薄壳，永远不会另存一份确认态。
const dshPanelDomain = useDshMainPanel({
  dsh,
  cfg,
  patchCfg,
  activeTab,
  dshNow,
  dshConfirm: { get value() { return dshConfirm.value }, set value(v) { dshConfirm.value = v } },
  dshWebHint,
  dshFolds,
})
// 本文件体内还要用的只有这几枚：dshHasVersions（版本域 getter）、dshStateText（版本域注入）、
// dshAutoRefresh（回填给快照域）、setDshPanelDeps（后置注入），其余由 ...dshPanelDomain 过桥
const { dshHasVersions, dshStateText, setDshPanelDeps, dshAutoRefresh, DSH_QUERY_MSG } = dshPanelDomain
// 主控卡整体折叠由 views/DshMainCard.vue 自己 useFold('dshMain', true) 持有（同一份单例），
// 这里不再占一个返回表项 —— 模板搬走后 useDsh 内部没有任何地方读它。
// 「高级选项 / 使用说明」两处折叠同样在组件里就地写，各自收敛成动作函数以保住
// 「子组件不得改写父级 reactive」这条约定（语义与原先的就地写法一致）—— 动作已随第十四批
// 搬到 useDshMainPanel，由返回表里的 ...dshPanelDomain 原样转出，本文件不再留转发。
// 取说明：结果由轮询经快照的 notes / notesBusy 字段异步回传，这里不自己存结果。
// 调用本身失败（IPC 通道缺失等）用 dshFlash 提示 —— 设置页没有写宿主日志的通道，
// 页面侧的异常一律走这条既有的提示位，不吞掉也不自造第二个错误态
// ⚠️ 留在本文件而不是随折叠搬走：展开「版本说明」的时机（没取过 / 上次失败 / 手上那份过期）
//    要读 dshNotesFresh，而它来自下方说明域；这里只做「怎么取」，不做「何时取」。
function dshLoadNotes(force?: boolean) {
  try { services.dsh.loadNotes?.(force === true) } catch (err: any) {
    dshFlash.err = true
    dshFlash.msg = '取版本说明失败：' + String(err?.message || err)
  }
}
// 展开「版本说明」时按需取一次 —— **取数只由这里发起**。三条触发条件：
//  · 没取过（dsh.notes 为空）
//  · 上次失败过（ok === false）：否则用户展开只会一直看到那条失败提示，没有自愈路径
//  · 手上那份过期了（!dshNotesFresh()）：版本换过、说明还是旧的 —— 必须重取，
//    否则会拿「上一段区间」的结论冒充当前这一段
// ⚠️ 翻转 dshFolds.notes 本身也在这里做（不在界面态子域）：两处各写一份「何时取」必然漂移
function dshToggleNotes() {
  dshFolds.notes = !dshFolds.notes
  if (!dshFolds.notes) return
  const failed = !!(dsh.notes && dsh.notes.ok === false)
  const stale = !!(dsh.notes && !dshNotesFresh())
  if (!dsh.notesBusy && (!dsh.notes || failed || stale)) dshLoadNotes(failed || stale)
}
// 「装最新（含测试版）」的哨兵版本号，与宿主 constants.js 的 NEWEST_VERSION 必须一致
// （设置页不能 require 宿主模块，只能各持一份；改一处要同步，check-shared 会校验）。
// 值本身交给版本域消费（下拉的固定项 / 目标版本判定），主文件只负责守这份常量
const NEWEST_VERSION = 'newest'
// 版本口径整块搬到 ./dsh/useDshVersion.ts（第九批）：比较 / 目标版本 / 实装版本 / 四处版本文案 / 下拉。
// 那几枚派生值互相引用，隔在主文件不同段落里改一处要跨几百行核对（历史上「有新版本 0.1.7-alpha.2」自相矛盾即因此）。
// dshHasVersions / dshStateText / dshQueryFailed 在声明顺序上不先于下面对 dshVersionOptions 的首次求值，
// 所以不传值、改用 getter 后置注入（setDshVersionDeps，见下方「查询链路装配」段之后）
// ⚠️ dshHasVersions / dshStateText 现由 ./dsh/useDshMainPanel.ts（第十四批）提供，已在上面解构；
//    dshQueryFailed 由 ./dsh/useDshVersionQuery.ts（第十五批）提供
const dshVersionDomain = useDshVersion({ dsh, cfg, NEWEST_VERSION })
const {
  dshInstalledVer, setDshVersionDeps,
} = dshVersionDomain
// Node 一行 / 状态一句话 / 忙态 / 「起了就亮」的上升沿 watch / 选版兜底 watch /
// 自动刷新开关，全随第十四批搬到 ./dsh/useDshMainPanel.ts。
// 「查询可用版本」四枚状态（dshQueryFailed / dshVersionsQueried / dshVersionsCode）与
// 发起收尾 dshQueryVersions 整块搬到 ./dsh/useDshVersionQuery.ts（第十五批）。
// 它们要等快照对象 dsh、轮询立即刷新 dshStatus、说明取数 dshLoadNotes 齐了才能建，
// 所以构造点放在本文件末尾的「查询链路装配」段（那里也一并做三处注入）。
// 算法要拿它上界 —— dshInstalledVer 随版本域搬到 ./dsh/useDshVersion.ts（第九批）
const dshUsageDomain = useDshUsage({ services, useFlash })
const {
  DSH_USAGE_RANGES,
  dshUsage,
  dshUsageBarHeight,
  dshUsageBusy,
  dshUsageClearCache,
  dshUsageDays,
  dshUsageFlash,
  dshUsageLabelEvery,
  dshUsageModels,
  dshUsageRange,
  dshUsageRefresh,
  dshUsageSourceText,
  fmtDshBalanceAmount,
  fmtDshBalanceAt,
  fmtDshCost,
} = dshUsageDomain

// dsh 只读诊断：已搬到 ./dsh/useDshDiagnose.ts（P2 第二刀第二域）。
// 依赖只有 services（含 copyText）与 useFlash，由本函数注入；返回名原样转出。
// copyText 与 dsh 一起摊平成域工厂要的形状（Partial 上的其余键与本域无关）
const dshDiagnoseDomain = useDshDiagnose({ services: { dsh: services.dsh, copyText: services.copyText }, useFlash })
const {
  diagnose,
  diagnoseBusy,
  diagnoseCopy,
  diagnoseEnvText,
  diagnoseFlash,
  diagnoseLevelCls,
  diagnoseMark,
  diagnoseMarkCls,
  diagnoseRefresh,
  diagnoseRestCount,
  diagnoseShown,
  diagnoseSummary,
} = dshDiagnoseDomain

// dsh 配置转储：已搬到 ./dsh/useDshDump.ts（P2 第二刀第三域）。
// 依赖只有 services.dsh.dumpConfig / services.copyText 与 useFlash，全部由本函数注入；返回名原样转出。
// copyText 与 dsh 一起摊平成域工厂要的形状（Partial 上的其余键与本域无关）
const dshDumpDomain = useDshDump({ services: { dsh: services.dsh, copyText: services.copyText }, useFlash })
const {
  DSH_DUMP_PROFILE,
  dshDump,
  dshDumpBusy,
  dshDumpChangedNote,
  dshDumpCopy,
  dshDumpDiffText,
  dshDumpEntryLabel,
  dshDumpFlash,
  dshDumpLayerCls,
  dshDumpLayerKindText,
  dshDumpRefresh,
  dshDumpSummary,
} = dshDumpDomain

// dsh 插件开关 + 快照 + 全量导出：已搬到 ./dsh/useDshPatchBackup.ts（P2 第二刀第四域）。
// 三块共用 dshPatch / dshBackups / dshPatchProfile，故同文件；唯一的跨域动作是开关后调 E3 的
// dshIsolateRefresh()，由这里以 isolateRefresh 注入，域模块不反向引用隔离域。
const dshPatchBackupDomain = useDshPatchBackup({
  services: { dsh: services.dsh }, useFlash, cfg, patchCfg, devStatsLoaded,
  isolateRefresh: () => dshIsolateRefresh(), // 箭头包一层：装配点在 dshIsolateRefresh 定义之前，函数声明提升但这里传的是「调用时机」
})
const {
  dshBackupCreate,
  dshBackupFlash,
  dshBackupFolds,
  dshBackupReasonText,
  dshBackupRefresh,
  dshBackupRestore,
  dshBackupTime,
  dshBackupToggleList,
  dshBackups,
  dshDeleteConfirm,
  dshDeleteSnapshot,
  dshExportBusy,
  dshExportCreate,
  dshExportFlash,
  dshExportInfo,
  dshExportLastPath,
  dshExportRefresh,
  dshExportReveal,
  dshExportSetCred,
  dshExportSetNoMod,
  dshExportSize,
  dshExportSummary,
  dshKeepBusy,
  dshKeepDraft,
  dshKeepDraftInput,
  dshPatchFlash,
  dshPatchPending,
  dshPatchProfile,
  dshPatchToggle,
  dshPruneNow,
  dshRenameCancel,
  dshRenameFor,
  dshRenameSave,
  dshRenameStart,
  dshRenameText,
  dshRenameTextInput,
  dshRestoreConfirm,
  dshSaveKeep,
  dshToggleKnownGood,
} = dshPatchBackupDomain


// E3 一键隔离：已搬到 ./dsh/useDshIsolate.ts（P2 第二刀第五域）。
// profile 由上面的 E2 插件开关卡持有（两张卡操作同一份 patch），是常量 'web'，这里取值传入。
const dshIsolateDomain = useDshIsolate({
  services: { dsh: services.dsh }, useFlash,
  profile: dshPatchProfile,
})
const {
  DSH_ISOLATE_MAX_BATCH,
  dshIsolate,
  dshIsolateActionText,
  dshIsolateAll,
  dshIsolateBusy,
  dshIsolateConfirm,
  dshIsolateFlash,
  dshIsolateFolds,
  dshIsolateFoldsToggleHelp,
  dshIsolateFoldsToggleList,
  dshIsolateGroupBy,
  dshIsolateGroupCount,
  dshIsolateGroups,
  dshIsolateNoneDisabled,
  dshIsolatePicked,
  dshIsolatePlan,
  dshIsolatePlanCancel,
  dshIsolatePreview,
  dshIsolateRefresh,
  dshIsolateSetGroupBy,
  dshIsolateSubLevels,
  dshIsolateSummary,
  dshIsolateTierFolds,
  dshIsolateTogglePick,
  dshIsolateToggleTier,
} = dshIsolateDomain


// 宿主兼容 B 层：已搬到 ./dsh/useDshHostCompat.ts（P2 第二刀第六域）。
// 市场行上的「检查兼容」按钮与 C 层当前页自动标兼容性共用这一份 B 层状态（Map / 宿主版本），
// 所以只在这里装配一份，再把 9 个名字注入给市场域，绝不让市场域自己再 new 一份。
const dshHostCompatDomain = useDshHostCompat({ services: { dsh: services.dsh } })
const {
  dshMarketCompat,
  dshMarketHostVersion,
  dshMarketCompatable,
  dshMarketCompatOf,
  dshMarketCompatTagText,
  dshMarketCompatTip,
  dshMarketCompatClass,
  dshMarketCompatChecking,
  dshMarketCheckCompat,
} = dshHostCompatDomain


// dsh 插件市场：已搬到 ./dsh/useDshMarket.ts（P2 第二刀第八域）。
// 注入 E2 的 dshPatchProfile / dshBackupRefresh（卡片摘要与装完刷快照）、主控的 dshApply /
// laterStatus / dshStatus / dsh 快照（「重启 dsh」同步运行详情），以及上面的宿主兼容 B 层 9 个名字。
const dshMarketDomain = useDshMarket({
  services: { dsh: services.dsh }, cfg, useFlash, devStatsLoaded,
  dshPatchProfile, dshBackupRefresh, dshApply, laterStatus, dshStatus, dsh,
  dshMarketCompat, dshMarketHostVersion, dshMarketCompatable, dshMarketCompatOf, dshMarketCompatTagText,
  dshMarketCompatTip, dshMarketCompatClass, dshMarketCompatChecking, dshMarketCheckCompat,
})
const {
  DSH_MARKET_PAGE,
  DSH_MARKET_REGISTRIES,
  DSH_MARKET_TAIL_LINES,
  dshMarket,
  dshMarketActionLabel,
  dshMarketAllowBuilds,
  dshMarketBaseVer,
  dshMarketBusy,
  dshMarketCatExpand,
  dshMarketCategory,
  dshMarketCategoryCount,
  dshMarketCategorySplit,
  dshMarketCategoryText,
  dshMarketCheckLatestPage,
  dshMarketCompatCount,
  dshMarketConfirm,
  dshMarketElapsedText,
  dshMarketExactable,
  dshMarketFlash,
  dshMarketFolds,
  dshMarketForcePlan,
  dshMarketHasUpdate,
  dshMarketHitAt,
  dshMarketInstalledFold,
  dshMarketInstalledList,
  dshMarketInstalledNoteMap,
  dshMarketInstalledSummary,
  dshMarketKeyword,
  dshMarketLastCmd,
  dshMarketLatestBusy,
  dshMarketLatestOf,
  dshMarketLatestStales,
  dshMarketLatestSummary,
  dshMarketLatestTargets,
  dshMarketLatestText,
  dshMarketLatestTip,
  dshMarketList,
  dshMarketLoad,
  dshMarketLoaded,
  dshMarketLogEl,
  dshMarketLogTail,
  dshMarketOfficialText,
  dshMarketOnlyCompat,
  dshMarketOnlyUpdate,
  dshMarketPageCount,
  dshMarketPageItems,
  dshMarketPageList,
  dshMarketPageNo,
  dshMarketPending,
  dshMarketPhaseText,
  dshMarketPickSort,
  dshMarketPinText,
  dshMarketPlainDep,
  dshMarketPlainDepTip,
  dshMarketPing,
  dshMarketPingBusy,
  dshMarketPingOf,
  dshMarketPingRun,
  dshMarketPlan,
  dshMarketPreviewInstall,
  dshMarketPreviewInstallExact,
  dshMarketPreviewUninstall,
  dshMarketRefreshStatus,
  dshMarketRetry,
  dshMarketRetryNow,
  dshMarketRevealed,
  dshMarketSort,
  dshMarketSortDesc,
  dshMarketSortLabel,
  dshMarketSortTip,
  dshMarketSourceShort,
  dshMarketSourceText,
  dshMarketState,
  dshMarketStatus,
  dshMarketStatusBusy,
  dshMarketSummary,
  dshMarketTicking,
  dshMarketUpdateCount,
  dshMarketUpdateTip,
  dshMarketUseFastest,
  dshMarketVersionText,
  dshRestartNow,
  // P2 第二刀：模板下沉后，原先在模板里就地改状态的那几处收成了动作，统一在此转出
  setDshMarketLogEl, dshMarketDismissBuilds, dshMarketDismissRetry, dshMarketPageTo, dshMarketPickCategory,
  dshMarketSetKeyword, dshMarketPlanCancel, dshMarketReveal, dshMarketSetState, dshMarketToggleCatExpand,
  dshMarketToggleFold, dshMarketToggleInstalledFold, dshMarketToggleOnlyCompat, dshMarketToggleOnlyUpdate,
} = dshMarketDomain
// 版本域的两个纯函数与几枚派生值：下面两个子域按依赖注入要用，点名取出
const { dshTargetVersion, dshVerNewer } = dshVersionDomain

  // —— 搬出去的两片 —— 状态全在本函数里，这里按依赖注入组起来，返回名原样转出
  // 「这份说明算哪一段」要读实装 / 目标版本，用 getter 注入免得踩解构时序
  const { dshNotesResolved, dshNotesFresh } = useDshNotesResolved({
    dsh,
    dshTargetVersion,
    dshInstalledVerOf: () => dshInstalledVer.value,
    dshNotesOkOf: () => dshNotesOk.value,
    dshVerNewer,
  })
  // ── 查询链路装配（第十五批）──
  // 顺序无关性靠这一段的先后保证，动手改之前先读这里的注释：
  //   ① 查询链路子域只依赖「快照对象 / 轮询立即刷新 / 哨兵文案」，不依赖任何兄弟域，
  //      所以它的构造点最早；
  //   ② 说明域（notesDomain）要读查询四态，只能建在 ① 之后；
  //   ③ 快照域、版本域、界面态域的后置注入要等查询四态与 dshQueryVersions 齐了，放在最后。
  // 下面 dshStatus() 是函数声明（提升可用），传给子域当「立刻刷新」回调，不构成 TDZ
  const queryDomain = useDshVersionQuery({
    dsh,
    services,
    dshFlash,
    dshStatus: () => dshStatus(),
    DSH_QUERY_MSG,
  })
  // dshQueryVersions 供三处后置注入，其余三枚由返回表 ...queryDomain 原样转出
  const { dshQueryVersions, ...dshQueryState } = queryDomain
  const { dshQueryFailed, dshVersionsQueried, dshVersionsCode } = dshQueryState
  // 说明域只拿「取数期间快轮询」要用的 dshStatus，与查询四态再无耦合
  const notesDomain = useDshNotes({
    dsh,
    dshStatus,
    dshInstalledVer,
    dshTargetVersion,
    dshNotesFresh,
    dshFolds,
    dshLoadNotes,
  })
  // 只解构本文件还要用的一个：其余（dshNotes / dshNotesRow …）由返回表里的 ...notesDomain 原样转出
  const { dshNotesOk } = notesDomain
  // 版本查询四枚状态回填给快照域（它里面的轮询 / dshApply 快照回流要用）。
  // ⚠️ 必须在本行之前：dshSyncPolling 里的自动刷新与 dshApply 的 versionsCode 回流都读它们，
  //    而 dshStatusDomain 的首次 deep 探测是下面 dshSyncPolling 才会触发的，那时早已注入完毕
  // ⚠️ setDshStatusDeps 是全量赋值（逐字段覆盖），必须一次传齐：分两次会让后一次把版本态四枚
  //    重置成默认空值。主控进度表的起表（切回 dev Tab 时恢复）与收表回调同在这一行注入。
  setDshStatusDeps({ dshVersionsCode, dshVersionsQueried, dshAutoRefresh, dshQueryFailed, dshQueryVersions, dshCoreTickStop, dshCoreTickStart })
  // 版本域的 getter 后置注入：dshQueryFailed 在查询链路子域里建，到这里才拿得到。
  // 传 getter 而非传值：ref 的 .value 要实时可读
  setDshVersionDeps({
    dshHasVersionsOf: () => dshHasVersions.value,
    dshStateTextOf: () => dshStateText.value,
    dshQueryFailedOf: () => dshQueryFailed.value,
  })
  // 主控卡界面态子域（第十四批）的三枚后置注入：都到这里才齐（dshQueryVersions 来自查询链路子域）。
  // 传 getter 而非传值：ref 的 .value 要实时可读，且本行之后还有轮询回流会改它们。
  // dshMarketBusyOf 一并注入：市场卡装/卸/更新期间主控动作按钮要置灰（两条链路抢同一份 profile）。
  setDshPanelDeps({
    dshVersionsQueriedOf: () => dshVersionsQueried.value,
    dshQueryFailedOf: () => dshQueryFailed.value,
    dshQueryVersionsRun: dshQueryVersions,
    dshMarketBusyOf: () => dshMarketDomain.dshMarketBusy.value,
  })

  // 轮询停表 / 秒表复位 / 未到点延迟刷新清理，已随快照域搬进 ./dsh/useDshStatus.ts 的 onUnmounted

  // 模板与设置页脚本都要用的名字：扁平返回，调用侧直接结构解构（模板里就是 dsh / dshStatus 这种裸名）。
  // 一行 6 个是体积棘轮逼出来的排版（本文件贴着基线），不是风格偏好
  return {
    DSH_DUMP_PROFILE, DSH_ISOLATE_MAX_BATCH, DSH_MARKET_PAGE, DSH_MARKET_REGISTRIES, DSH_MARKET_TAIL_LINES, DSH_USAGE_RANGES,
    diagnose, diagnoseBusy, diagnoseCopy, diagnoseEnvText, diagnoseFlash, diagnoseLevelCls,
    diagnoseMark, diagnoseMarkCls, diagnoseRefresh, diagnoseRestCount, diagnoseShown, diagnoseSummary,
    dshBackupCreate, dshBackupFlash, dshBackupFolds,
    dshBackupReasonText, dshBackupRefresh, dshBackupRestore, dshBackupTime, dshBackupToggleList, dshBackups,
    dshConfirm,
    dshDeleteConfirm, dshDeleteSnapshot, dshDump, dshDumpBusy,
    dshDumpChangedNote, dshDumpCopy, dshDumpDiffText, dshDumpEntryLabel, dshDumpFlash, dshDumpLayerCls,
    dshDumpLayerKindText, dshDumpRefresh, dshDumpSummary, dshExportBusy, dshExportCreate, dshExportFlash,
    dshExportInfo, dshExportLastPath, dshExportRefresh, dshExportReveal, dshExportSetCred, dshExportSetNoMod,
    dshExportSize, dshExportSummary, dshFlash, dshFolds, dshIsolate,
    dshIsolateActionText, dshIsolateAll, dshIsolateBusy, dshIsolateConfirm, dshIsolateFlash, dshIsolateFolds,
    dshIsolateFoldsToggleHelp, dshIsolateFoldsToggleList, dshIsolateGroupBy, dshIsolateGroupCount, dshIsolateGroups, dshIsolateNoneDisabled,
    dshIsolatePicked, dshIsolatePlan, dshIsolatePlanCancel, dshIsolatePreview, dshIsolateRefresh, dshIsolateSetGroupBy,
    dshIsolateSubLevels, dshIsolateSummary, dshIsolateTierFolds, dshIsolateTogglePick, dshIsolateToggleTier, dshKeepBusy,
    dshKeepDraft, dshKeepDraftInput, dshLoadNotes, 
     dshMarket, dshMarketActionLabel, dshMarketAllowBuilds,
    dshMarketBaseVer, dshMarketBusy, dshMarketCatExpand, dshMarketCategory, dshMarketCategoryCount, dshMarketCategorySplit,
    dshMarketCategoryText, dshMarketCheckCompat, dshMarketCheckLatestPage, dshMarketCompat, dshMarketCompatChecking, dshMarketCompatClass,
    dshMarketCompatCount, dshMarketCompatOf, dshMarketCompatTagText, dshMarketCompatTip, dshMarketCompatable, dshMarketConfirm,
    dshMarketElapsedText, dshMarketExactable, dshMarketFlash, dshMarketFolds, dshMarketForcePlan, dshMarketHasUpdate,
    dshMarketHitAt, dshMarketInstalledFold, dshMarketInstalledList, dshMarketInstalledNoteMap, dshMarketInstalledSummary, dshMarketKeyword,
    dshMarketLastCmd, dshMarketLatestBusy, dshMarketLatestOf, dshMarketLatestStales, dshMarketLatestSummary, dshMarketLatestTargets,
    dshMarketLatestText, dshMarketLatestTip, dshMarketList, dshMarketLoad, dshMarketLoaded, dshMarketLogEl,
    dshMarketLogTail, dshMarketOfficialText, dshMarketOnlyCompat, dshMarketOnlyUpdate, dshMarketPageCount, dshMarketPageItems,
    dshMarketPageList, dshMarketPageNo, dshMarketPending, dshMarketPhaseText, dshMarketPickSort, dshMarketPinText,
    dshMarketPlainDep, dshMarketPlainDepTip, dshMarketPing, dshMarketPingBusy, dshMarketPingOf, dshMarketPingRun,
    dshMarketPlan, dshMarketPreviewInstall, dshMarketPreviewInstallExact, dshMarketPreviewUninstall, dshMarketRefreshStatus, dshMarketRetry,
    dshMarketRetryNow, dshMarketRevealed, dshMarketSort, dshMarketSortDesc, dshMarketSortLabel, dshMarketSortTip,
    dshMarketSourceShort, dshMarketSourceText, dshMarketState, dshMarketStatus, dshMarketStatusBusy, dshMarketSummary,
    dshMarketTicking, dshMarketUpdateCount, dshMarketUpdateTip, dshMarketUseFastest, dshMarketVersionText, setDshMarketLogEl,
    dshMarketDismissBuilds, dshMarketDismissRetry, dshMarketPageTo, dshMarketPickCategory, dshMarketSetKeyword, dshMarketPlanCancel,
    dshMarketReveal, dshMarketSetState, dshMarketToggleCatExpand, dshMarketToggleFold, dshMarketToggleInstalledFold, dshMarketToggleOnlyCompat,
    dshMarketToggleOnlyUpdate, dshNotesFresh, dshNotesResolved,
    dshPatchFlash, dshPatchPending, dshPatchProfile, dshPatchToggle, dshPruneNow,
    dshRenameCancel, dshRenameFor, dshRenameSave, dshRenameStart, dshRenameText,
    dshRenameTextInput, dshRestartNow, dshRestoreConfirm, dshResult, dshSaveKeep,
    // dshStateText 等已在上面解构，其余折叠动作 / 开关由下面 ...dshPanelDomain 带上
    // dshToggleNotes 留在本域（要读 dshNotesFresh），不在子域，故这里单独点名
    dshToggleKnownGood, dshToggleNotes, dshUsage, dshUsageBarHeight,
    dshUsageBusy, dshUsageClearCache, dshUsageDays, dshUsageFlash, dshUsageLabelEvery, dshUsageModels,
    dshUsageRange, dshUsageRefresh, dshUsageSourceText,
    fmtDshBalanceAmount, fmtDshBalanceAt, fmtDshCost,
    // 日志面板子域里本文件体内不引用的 dshLogEl 由整体展开带上
    ...dshLogDomain,
    // 主控进度子域：进度值挂在 dsh 快照的 core* 字段上（卡片直接读 dsh.core*），
    // 这里只带出起/收表回调供其它域注入，故无独立状态要解构
    ...dshCoreProgress,
    // 快照域里本文件体内不引用的 dshPolling 由整体展开带上（其余已在上面点名平铺）
    ...dshStatusDomain,
    // 版本域同理：dshTargetVersion / dshLatestLabel / dshLatestText / dshVerMismatch /
    // dshVersionOptions 本文件体内不引用，由展开带上（dshCurVer / dshCurText / dshHasUpdateTip /
    // dshInstalledVer 已在上面点名）
    ...dshVersionDomain,
    // 动作域同理：除 dshValueTip 外（上面已点名）都由展开带上
    ...dshActionsDomain,
    // 主控卡界面态子域（第十四批）：除 dshHasVersions / dshStateText（上面已解构）外都由展开带上
    ...dshPanelDomain,
    ...notesDomain,
    // 查询链路子域（第十五批）：除 dshQueryVersions（上面已解构、供注入）外都由展开带上
    ...queryDomain,
  }
}

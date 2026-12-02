/*
 * 对外 API（CommonJS）：注入到主窗 window.services，供设置页调用。
 */
const { K } = require('./constants')
const { logErr } = require('./log')
const {
  readConfig, patchConfig, readSecrets, resetAnchorCache, clearTimer, calibrateTodayUsage,
  readTodo, clearTodo, clearFocus, resetCursors,
} = require('./store')
// 只服务「按项清除本地数据」域的注入（取出厂默认气泡文案 / 开关），本层不再直接调用
const { defaultConfig } = require('./store')
const {
  fetchPlatformUsage, resetBalanceCache, getModelsPayload,
} = require('./api')
const {
  ensureWidget, destroyWidget, winAlive,
  applyScaleToWindow, applyOnTop, pushConfig, queueLiveScale, repositionFromAnchor,
  syncTaskbarWatch, sendToWidget, pushTodo, pushFocusStats, queueSharedSkinsPush,
} = require('./widget')
// dsh 一族合计 300KB+，且本模块在设置窗加载时会被求值。下面所有 dsh.xxx 的调用都在函数体内
// （无模块求值期引用），故改成惰性：首次访问 dsh.* 时才 require，之后复用同一份。
// ipc 同款（见下方 getWidgetCmd）：它反过来只在 emitConfigChange / emitTodoChange 等函数体内
// require 本模块，两边互在函数体内 require，无环；顶层引用会变成模块求值期的环
let ipcMod = null
function getWidgetCmd() {
  if (!ipcMod) ipcMod = require('./ipc')
  return ipcMod.sendWidgetCmd
}
let dshMod = null
function dshOf() {
  if (!dshMod) dshMod = require('./dsh')
  return dshMod
}
const dsh = new Proxy({}, {
  get(_t, key) { return dshOf()[key] },
})
// hosts.js(88KB) 只服务「GitHub 加速」这一组 API（设置页「帮助」Tab / AccelView 才用到）。
// 顶层 require 会让它在设置页 preload 求值阶段就被同步解析一遍，而绝大多数会话根本不会
// 打开加速页。改成惰性加载：首次访问 hosts.* 时才 require，之后复用同一份。
// 下面所有 hosts.xxx 的调用都在函数体内（无模块求值期引用），故 getter 方案不影响原有语义。
let hostsMod = null
function hostsOf() {
  if (!hostsMod) hostsMod = require('./hosts')
  return hostsMod
}
const hosts = new Proxy({}, {
  get(_t, key) { return hostsOf()[key] },
})
const sounds = require('./sounds')
const skins = require('./skins')
const media = require('./media')
const bubbles = require('./bubbles')
const debugTools = require('./debug-tools')
// Codex 会话统计已沉到 settings/codex.js（P1 宿主切面）；装配层的「账本」清理仍要用 clearCodexCache
const codexDomain = require('./settings/codex')

// dsh 一族（dsh-usage / dsh-dump / dsh-backup / dsh-export / dsh-patch / dsh-isolate /
// dsh-market / dsh-host-compat，合计 300KB+，且 dsh-dump 会连带把 dsh 核心也拖进来）全部
// 只在函数体内被调用（无模块求值期引用）。顶层 require 会让「打开设置页」——哪怕用户只想
// 改个通知开关——就把整族同步解析一遍，与 services.js 里「dsh 一族不在启动路径上求值」的
// 惰性设计相悖。故与上面 dsh/hosts 同款惰性代理：首次访问 xxx.* 时才 require，之后复用同一份。
function lazyRequire(id) {
  let mod = null
  return new Proxy({}, { get(_t, key) { if (!mod) mod = require(id); return mod[key] } })
}
const dshUsage = lazyRequire('./dsh-usage')
// diagnostics 同样只服务 dsh 诊断（全部调用都在函数体内），一并惰性，省掉设置页首屏的解析
const diagnostics = lazyRequire('./diagnostics')
const dshDump = lazyRequire('./dsh-dump')
const dshBackup = lazyRequire('./dsh-backup')
const dshExport = lazyRequire('./dsh-export')
const dshIsolate = lazyRequire('./dsh-isolate')
// dsh-market 是 1321 行纯函数叶子（目录解析 / 版本比对 / 已装匹配），只服务市场三域。
// 实测它是设置页求值期最后被拖进来的重模块，故与 dsh 一族同款惰性：首次访问才解析。
// 市场的三个域全是函数体里才用 dshMarket.xxx，工厂求值期只存引用，惰性语义不变
const dshMarket = lazyRequire('./dsh-market')
const dshHostCompat = lazyRequire('./dsh-host-compat')
// dsh 核心生命周期 / 版本 / 写锁 / Node 目录（「开发者」Tab 主卡）已沉到 settings/dsh-core.js
// （P1 宿主切面第二十三域）。dsh 惰性代理照约定注入；装配层不再直接用 dsh.*，故 `dsh` 代理
// 随之迁入该文件求值期（先于下方市场各域的工厂调用，注入顺序不变）。
// 打开目录要用 .dsh 主目录：dsh 核心刻意没导出 dshPrefix（Proxy 取 undefined 会静默失效），
// 由 dsh-backup 的 dshHome 注入 —— 它是同一份 homeDir({env:'DSH_HOME',fallback:'.dsh'}) 推导
const dshCoreDomain = require('./settings/dsh-core')({ dsh, dshHome: (...a) => dshBackup.dshHome(...a) })
// dsh-patch 的其余函数在函数体内调用，同样惰性；解构会立即求值，故用 getter 代理逐个转发
const dshPatch = lazyRequire('./dsh-patch')
const parsePatch = (...a) => dshPatch.parsePatch(...a)
const applyBatchDisable = (...a) => dshPatch.applyBatchDisable(...a)
const removePatchItem = (...a) => dshPatch.removeItem(...a)
// 同 id 多段时**实际生效**的 disabled 值（后出现的段覆盖先出现的段）——
// 回读校验必须按它判，不能拿「第一条」当结果（见 toggleDshPatchItem 的注释）
const effectiveDisabled = (parsed, id) => {
  const list = parsed.items.filter((it) => it.id === id)
  return list.length ? list[list.length - 1].disabled : false
}
const pnpmCompat = require('./pnpm-compat')
// 凭据 / 通知自测已沉到 settings/secrets.js（P1 宿主切面）。`saveSecrets` 要踢余额缓存，
// 故与 todo / backup 同样走工厂注入；回调一律包箭头函数，别让工厂求值期就去取能力层
const secretsDomain = require('./settings/secrets')({
  resetBalanceCache: () => resetBalanceCache(),
})
// 系统交互（更新检查 / 系统设置跳转 / 外链 / 市场跳转 / 片头消费 / 复制 / 日志）已沉到
// settings/system.js（P1 宿主切面）：依赖 api / market-link / log 三个叶子，无需注入
const systemDomain = require('./settings/system')
// 快捷键与挂件试播（含试播闸门的 isWidgetVisible / getWidgetTimerState）已沉到
// settings/widget-preview.js（P1 宿主切面）：只依赖 store / widget / widget-timer-state 叶子。
// 域内保留 `this.xxx()` 写法，故装配层按 `(...a) => domain.fn.call(this, ...a)` 转发
const widgetPreviewDomain = require('./settings/widget-preview')
// 宿主信息与窗口控制（版本 / 开发模式 / 任务栏状态 / 唤出 / 隐藏 / 位置复位）已沉到
// settings/window.js（P1 宿主切面）：只依赖 constants / store / widget 叶子，无需注入
const windowDomain = require('./settings/window')
// 素材与形象（音效 / 形象画廊 / 按需下载包 / 共享素材 / 背景视频 / 媒体库 / 气泡图 / 素材包 / 数据目录）
// 已沉到 settings/assets.js（P1 宿主切面）：依赖素材叶子 + widget 推送，域内顶层 require，无需注入
const assetsDomain = require('./settings/assets')
// 多厂商模型（余额 / 额度）：依赖 constants / store / api 叶子，域内顶层 require；
// 唯一需要注入的是推送 `whale:models` 通道的 pushModels（装配层闭包）
const modelsDomain = require('./settings/models')({ pushModels })
// dsh 本地用量统计两键（用量汇总 / 清缓存）已沉到 settings/dsh-usage.js（P1 宿主切面）：
// dsh-usage 属 dsh 一族，照约定由装配层注入惰性代理，域内不 require dsh 族
const dshUsageDomain = require('./settings/dsh-usage')({ dshUsage })
// 用量账本（趋势 / 明细 / CSV 导出导入 / 今日模型占比 / 手动校准）已沉到 settings/usage.js
// （P1 宿主切面）：账本部分只依赖 store / log / util 叶子；今日占比与校准两键需要取平台用量与
// 校准写回，按 P1 约定由装配层注入（域内不 require api）
const usageDomain = require('./settings/usage')({
  readConfig,
  readSecrets,
  calibrateTodayUsage,
  fetchPlatformUsage, // 已在上面顶层解构（设置页首屏本就要它），原样转交
})
// 首次运行引导两键（判据 / 置位）已沉到 settings/first-run.js（P1 宿主切面第二十四域）
const firstRunDomain = require('./settings/first-run')
const diskCache = require('./disk-cache')
// （errMsg 已随「按项清除本地数据」域搬到 settings/clear-data.js，本层不再需要）
const holidays = require('./holidays')

// dsh Node 目录票号只在 settings/dsh-core.js 里签发（hideNodeDir / resolveNodeDirTicket 在 dsh-export.js 解析）
// 「打开素材目录」已沉到 settings/open-dir.js（P1 宿主切面第三十域）：枚举键 → 绝对路径的推导
// 与空路径先拦的包装都在那里，装配层只转发
const openDirDomain = require('./settings/open-dir')

// dsh 插件开关（E2）已沉到 settings/dsh-patch.js（P1 宿主切面）。dsh-patch / dsh-backup 两个
// 叶子由装配层按位置参数注入，域内不拖 dsh 惰性家族
const { dshPatchPath, listDshPatchItems, toggleDshPatchItem } = require('./settings/dsh-patch')({ dshPatch, dshBackup })

// dsh 一键隔离（E3）：列候选 + 批量禁用，已沉到 settings/dsh-isolate.js（P1 宿主切面第二十二域）。
// 依赖照约定由装配层注入：dsh-patch 域的三函数 + effectiveDisabled 本地辅助 + dshIsolate / dshDump 惰性代理。
const dshIsolateDomain = require('./settings/dsh-isolate')({
  dshPatchPath, parsePatch, applyBatchDisable, effectiveDisabled, dshIsolate, dshDump,
})
const { listDshIsolateCandidates, isolateDshPlugins } = dshIsolateDomain

// 快照备份（E1/E4）已沉到 settings/dsh-backup.js（P1 宿主切面）。dshBackup 惰性代理在函数体内注入，
// 域模块自己不 require dsh 族，惰性语义不变
const backupDomain = require('./settings/dsh-backup')
// dsh 全量导出同样已沉到 settings/dsh-export.js；dshExport / dsh 惰性代理在函数体内注入
const exportDomain = require('./settings/dsh-export')

// ── dsh 插件市场（lib/dsh-market.js 的宿主入口）──
//
// 本卡是 dev tab 里**唯一会联网**的卡，所以每一步都要能被用户叫停与回看：
//   · 目录只读、可缓存（内存 60s + dbStorage 离线兜底），抓失败也把上次的目录交出去
//   · 安装/卸载是「三段式」：dryRun 预览 → 用户确认 → 写前建快照 → 跑 pnpm → 回读核验
//
// ⚠️ 不自动重启 dsh：装完插件要 dsh 重新加载才生效，但重启会掐掉用户正在跑的会话。
//    界面提示 + 「重启 dsh」按钮（复用 dshRestart）交给用户自己决定时机。

// 市场「只读」三件套（目录 / 测速 / 已装状态）与目录离线缓存已沉到 settings/market-read.js
// （P1 宿主切面）：dsh 核心照约定注入惰性代理；它要读 patch 条目，故把 dsh-patch 域的
// listDshPatchItems 一并注入（域模块不直接 require 同层工厂）。装 / 卸 / 更新仍留在下面 ——
// 与快照、宿主兼容、patch 清理交织，属另一个将来可拆的域
const marketReadDomain = require('./settings/market-read')({
  dsh,
  dshMarket,
  dshPatch: { listDshPatchItems },
})
// 只有 clearMarketCache 被装配层的「按项清除本地数据」直接调用；读写两份缓存只在域内用
const { clearMarketCache } = marketReadDomain

// dsh 插件市场的「检测 / 兼容 / 纯判定」一片已沉到 settings/market-compat.js（P1 宿主切面第二十域）：
// 更新检测、registry 回源、宿主兼容判定、版本比对、输出截尾、allowBuilds 解析。
// dsh 一族（dshBackup / dshDump / diagnostics / dshHostCompat）照约定由装配层注入惰性代理；
// listDshPatchItems 来自上一个工厂域，按位置参数转交 —— 域模块不 require 同层工厂。
const marketCompat = require('./settings/market-compat')({
  dsh,
  dshMarket,
  dshBackup,
  dshDump,
  diagnostics,
  dshHostCompat,
  listDshPatchItems,
  dshPatchPath,
  parsePatch,
  removePatchItem,
})
// 门面按同名转发；其余内部函数（profileBundles / blockedByPolicy / enforceHostCompat /
// snapNote / activationOf / runPnpmWithCompat / 卸载后的 patch 清理 …）只在装配层的装 / 卸 / 更新里调用，不挂门面
const {
  // hostDshVersion / marketPkgNameOf / cfgRegistry 已不再由装配层直接调用，只作为注入项转交
  // settings/host-compat-check.js（第二十七域）与 market-write，故仍从这里解构
  marketCheckUpdates, marketRegistryLatest, hostDshVersion,
  // downgradedBy / mismatchResolved / tailLines / parseAllowBuilds 一并由该域承接，装配层只转交
  downgradedBy, mismatchResolved, tailLines, parseAllowBuilds,
  pluginEvidence, isUpdatablePlugin, notAPluginResult,
  marketPkgNameOf, cfgRegistry, hostCompatView, hostBlockedResult,
  snapNote, realizedOf, activationOf, runPnpmWithCompat, compatText,
  enforceHostCompat, shortName, patchRowsOf, cleanupPatchRows, realDepKey,
  // updateAfterCompat 的三道回读判定要用它
  blockedByPolicy,
} = marketCompat

// 市场「写路径」（装 / 更新 / 卸，含三段式写法的 dryRun → 快照 → pnpm → 回读核验）已沉到
// settings/market-write.js（P1 宿主切面第二十一域）。与 market-read（只读）/ market-compat（检测与兼容）
// 合起来就是市场的全部实现。dsh 一族与 dshBackup 照约定由装配层注入惰性代理；market-compat 的判定
// 函数、market-read 的 marketStatus、上一域工厂的 toggleDshPatchItem 同样按位置参数转交 ——
// 域模块不 require 同层工厂，也不 require 装配层。
// `dsh-market`（1321 行纯判定叶子）原本由 market-read / market-compat / market-write 各自顶层
// require，现在统一由这里把**同一份**引用注入：三个域用的是同一个模块实例，只是不在求值期解析。
// module 本身无随机状态（导出全是纯函数 + 常量表），先取后用时点差异不影响结果
const marketWrite = require('./settings/market-write')({
  dsh,
  dshMarket,
  dshBackup,
  toggleDshPatchItem,
  marketStatus: (...a) => marketReadDomain.marketStatus(...a),
  enforceHostCompat, hostBlockedResult, hostCompatView, snapNote, realizedOf, activationOf,
  runPnpmWithCompat, compatText, tailLines, parseAllowBuilds, blockedByPolicy,
  downgradedBy, mismatchResolved, shortName, patchRowsOf, cleanupPatchRows, realDepKey,
  pluginEvidence, isUpdatablePlugin, notAPluginResult,
})
// 门面按同名转发；installWrite / updateAfterCompat 是域内真写段，不挂门面
const { marketInstall, marketUpdate, marketUninstall } = marketWrite

// 市场「宿主兼容巡检 + 纯判定」门面片（dshHostCompatCheck / dshHostVersion / parseAllowBuilds /
// classifyPnpmFailure / downgradedBy / mismatchResolved / tailLines）已沉到
// settings/host-compat-check.js（P1 宿主切面第二十七域）。dsh 一族照约定注入惰性代理，
// 判定函数来自 market-compat 域、pnpmCompat 为零依赖叶子 —— 域内不 require 同层工厂与装配层
const hostCompatCheckDomain = require('./settings/host-compat-check')({
  dshMarket,
  dshHostCompat,
  hostDshVersion,
  marketPkgNameOf,
  cfgRegistry,
  pnpmCompat,
  parseAllowBuilds,
  downgradedBy,
  mismatchResolved,
  tailLines,
})

// 用量账本（趋势 / 明细 / CSV 导出导入）已沉到 settings/usage.js（P1 宿主切面），装配层不留实现

// 配置 / 试播 / 待办 / 专注 / 导航五组订阅与广播已沉到 settings/listeners.js（P1 宿主切面第三十域）。
// 依赖按调用时取：待办要读整份清单，配置快照要把 Node 目录换成固定文案（dsh 惰性代理在调用处取）。
const listeners = require('./settings/listeners')({
  readTodo: () => readTodo(),
  snapshotConfig: () => dshExport.hideNodeDir(readConfig()),
})
const {
  emitConfigChange, emitBubblePreviewReject, emitTodoChange, emitFocusChange, emitNavigate,
  onConfigChange, onTodoChange, onFocusChange, onBubblePreviewReject, onNavigate,
} = listeners

// 配置读取 / 写入已沉到 settings/config.js（P1 宿主切面第二十九域）。saveConfig 的副作用编排
// （几何 / 置顶 / 任务栏避让 / 余额缓存 / 推送 / 回推）逐字搬移，能力全部按调用时取。
const configDomain = require('./settings/config')({
  readConfig: () => readConfig(),
  patchConfig: (p) => patchConfig(p),
  clearTimer: () => clearTimer(),
  hideNodeDir: (c) => dshExport.hideNodeDir(c),
  resolveNodeDirTicket: (p) => dshExport.resolveNodeDirTicket(p),
  queueLiveScale: (s) => queueLiveScale(s),
  applyScaleToWindow: (s, b) => applyScaleToWindow(s, b),
  repositionFromAnchor: () => repositionFromAnchor(),
  syncTaskbarWatch: () => syncTaskbarWatch(),
  applyOnTop: (v) => applyOnTop(v),
  pushConfig: () => pushConfig(),
  pushTodo: () => pushTodo(), pushFocusStats: () => pushFocusStats(), pushSharedSkins: () => queueSharedSkinsPush(),
  pushBubbles: () => sendToWidget('whale:bubbles', bubbles.getBubbleData()), pushSounds: () => sendToWidget('whale:sounds', sounds.getSoundData()),
  resetBalanceCache: () => resetBalanceCache(),
  emitConfigChange: () => emitConfigChange(),
})

// 模型列表/主显示变化后推给挂件（挂件菜单里的「模型」分组要立即跟着变）。
// 函数声明会被提升，故顶部 require('./settings/models')({ pushModels }) 求值时不报 TDZ
function pushModels() {
  sendToWidget('whale:models', getModelsPayload())
}

// GitHub 加速（hosts 方案）已沉到 settings/gh-accel.js（P1 宿主切面）。hosts 惰性代理在调用处注入
const ghAccelDomain = require('./settings/gh-accel')
// 节假日表三键已沉到 settings/holidays.js（P1 宿主切面）
const holidaysDomain = require('./settings/holidays')

// dsh 只读诊断与配置转储已沉到 settings/diagnostics.js（P1 宿主切面）。
// diagnostics 与 dsh-dump 都属 dsh 一族，照约定由装配层注入惰性代理（域内不得顶层 require dsh 族）；
// 「两个 Promise 入口必须一定 settle」的兜底闸门说明写在该文件头注释里
const diagnosticsDomain = require('./settings/diagnostics')({ diagnostics, dshDump })

// 待办清单写操作已沉到 settings/todo.js（P1 宿主切面）。四样注入都在调用时才取：
// 推送 / 通知是本层的闭包，挂件窗与指令通道属能力层，惰性存取免得设置页求值期被提前解析
const todoDomain = require('./settings/todo')({
  pushTodo: () => pushTodo(),
  emitChange: () => emitTodoChange(),
  widgetCmd: () => getWidgetCmd(),
  ensureWin: () => ensureWidget(),
})
// 专注统计只读视图已沉到 settings/focus.js（P1 宿主切面），纯函数、无注入
const focusDomain = require('./settings/focus')
// 备份 / 恢复已沉到 settings/backup.js（P1 宿主切面）。`backupApply` 恢复后要让结果立刻生效，
// 故与 todo 同样走工厂注入；回调一律包成箭头函数，别让工厂求值期就去取能力层
const backupFileDomain = require('./settings/backup')({
  sendToWidget: (...a) => sendToWidget(...a),
  getBubbleData: () => bubbles.getBubbleData(),
  pushTodo: () => pushTodo(),
  emitTodoChange: () => emitTodoChange(),
  pushFocusStats: () => pushFocusStats(),
  emitFocusChange: () => emitFocusChange(),
  resetBalanceCache: () => resetBalanceCache(),
  winAlive: () => winAlive(),
  destroyWidget: () => destroyWidget(),
  ensureWidget: () => ensureWidget(),
})
// 「按项清除本地数据」已沉到 settings/clear-data.js（P1 宿主切面）。它跨全部存储项编排，
// 依赖（存储键 / 磁盘缓存 / 素材模块 / 挂件窗 / 推送）全在本层，一律按值注入 ——
// 工厂求值期把这些引用存进闭包，不会额外求值任何能力层模块。
// dsh 一族（diagnostics / dshDump / dshUsage）与市场缓存照惰性纪律以代理形式传入
const clearDataDomain = require('./settings/clear-data')({
  K,
  utools,
  logErr,
  diskCache,
  holidays,
  defaultConfig,
  winAlive: () => winAlive(),
  clearTimer: () => clearTimer(),
  // 账本采样游标（本地磁盘）：清账本时一并清，否则下一轮会拿旧基准算出假用量
  resetLedgerCursors: () => resetCursors(),
  resetAnchorCache: () => resetAnchorCache(),
  resetBalanceCache: () => resetBalanceCache(),
  clearTodo: () => clearTodo(),
  clearFocus: () => clearFocus(),
  readConfig: () => readConfig(),
  patchConfig: (p) => patchConfig(p),
  pushConfig: () => pushConfig(),
  pushTodo: () => pushTodo(),
  pushFocusStats: () => pushFocusStats(),
  emitTodoChange: () => emitTodoChange(),
  emitFocusChange: () => emitFocusChange(),
  sendToWidget: (...a) => sendToWidget(...a),
  destroyWidget: () => destroyWidget(),
  ensureWidget: () => ensureWidget(),
  clearMarketCache: () => clearMarketCache(),
  sounds,
  skins,
  bubbles,
  media,
  dshUsage,
  diagnostics,
  dshDump,
  clearCodexCache: () => codexDomain.clearCodexCache(),
})

// 启动片头「每次插件进程启动后只自动播一次」的进程内标记已随域搬到 settings/system.js。
// 放宿主而不是 sessionStorage 的理由不变：设置窗关闭重开可能换 JS 上下文，但 preload 模块仍缓存，
// 所以「重开设置页」不会重播，插件进程重启才会重新播。

module.exports = {
  // 配置读取 / 写入已沉到 settings/config.js（P1 宿主切面），这里只转发
  getConfig: (...a) => configDomain.getConfig(...a),
  // —— 待办清单（设置页是唯一编辑面；挂件页只做勾选完成 / 设为专注，走 ipc 的 whale:todo） ——
  todoGet() {
    return readTodo()
  },
  // 输入框 maxlength 与条数上限、增删改 / 撤回 / 专注 / 排序 / 预估 / 计时方式 / 到点提醒，
  // 均已沉到 settings/todo.js（P1 宿主切面），这里只转发
  todoLimits: (...a) => todoDomain.todoLimits(...a),
  todoAdd: (...a) => todoDomain.todoAdd(...a),
  todoRename: (...a) => todoDomain.todoRename(...a),
  todoSetDone: (...a) => todoDomain.todoSetDone(...a),
  todoRemove: (...a) => todoDomain.todoRemove(...a),
  todoUndoRemove: (...a) => todoDomain.todoUndoRemove(...a),
  todoClearDone: (...a) => todoDomain.todoClearDone(...a),
  todoFocus: (...a) => todoDomain.todoFocus(...a),
  todoMove: (...a) => todoDomain.todoMove(...a),
  todoSetEst: (...a) => todoDomain.todoSetEst(...a),
  todoSetTimer: (...a) => todoDomain.todoSetTimer(...a),
  todoSetDue: (...a) => todoDomain.todoSetDue(...a),
  // ──────────────────────────────────────────────
  // 调试工具（config.debugTools 默认关，只在「开发者」Tab 里渲染入口）
  // ──────────────────────────────────────────────
  // 真机回归专用：这些操作以前只能靠拖拽 / 改 leveldb 完成，没法让用户配合验证。
  // 双保险：UI 默认不渲染，服务入口（debug-tools 内）自己也再查一次开关，避免被误调。
  // 实现整体在 ./debug-tools（演练投递 / 旧数据注入 / 专注与计时只读自检），这里只做转交 ——
  // 旧数据注入要推挂件与设置页，那两个 emit* 闭在本模块内部，故以回调传入。
  debugTodoDue: (...a) => debugTools.debugTodoDue(...a),
  debugInjectLegacy: () => debugTools.debugInjectLegacy(() => {
    try { pushConfig() } catch (err) {}
    try { pushTodo() } catch (err) {}
    emitConfigChange()
    emitTodoChange()
  }),
  debugFocusCheck: (...a) => debugTools.debugFocusCheck(...a),
  debugTimerCheck: (...a) => debugTools.debugTimerCheck(...a),
  // 专注统计汇总 / 会话明细已沉到 settings/focus.js（P1 宿主切面），这里只转发
  focusStats: (...a) => focusDomain.focusStats(...a),
  focusSessions: (...a) => focusDomain.focusSessions(...a),
  // 订阅待办变更 / 专注统计变更 / 试播拒绝回执，均返回退订函数（设置页 onMounted 订阅、onUnmounted 退订）
  onTodoChange,
  onFocusChange,
  onBubblePreviewReject,
  emitTodoChange,
  emitBubblePreviewReject,
  emitFocusChange,
  // 订阅配置变更，返回退订函数（设置页 onMounted 订阅、onUnmounted 退订）
  onConfigChange,
  emitConfigChange,
  // 订阅导航指令（挂件菜单「气泡设置」→ 设置页切 Tab 并展开目标卡），返回退订函数
  onNavigate,
  emitNavigate,
  // 宿主信息（版本 / 开发模式 / 任务栏状态）与窗口控制（唤出 / 隐藏 / 复位 / 错误）
  // 已沉到 settings/window.js（P1 宿主切面），这里只转发
  getTaskbarState: (...a) => windowDomain.getTaskbarState(...a),
  getVersion: (...a) => windowDomain.getVersion(...a),
  isDev: (...a) => windowDomain.isDev(...a),
  ensureWidget: (...a) => windowDomain.ensureWidget(...a),
  showWidget: (...a) => windowDomain.showWidget(...a),
  resetWidgetPosition: (...a) => windowDomain.resetWidgetPosition(...a),
  getWidgetError: (...a) => windowDomain.getWidgetError(...a),
  hideWidget: (...a) => windowDomain.hideWidget(...a),
  // 更新检查 / 系统动画设置跳转 / 外链 / 市场跳转 / 启动片头消费与复制，均已沉到
  // settings/system.js（P1 宿主切面），这里只转发
  checkUpdate: (...a) => systemDomain.checkUpdate(...a),
  openSystemAnimationSettings: (...a) => systemDomain.openSystemAnimationSettings(...a),
  openExternal: (...a) => systemDomain.openExternal(...a),
  redirectToMarket: (...a) => systemDomain.redirectToMarket(...a),
  // ──────────────────────────────────────────────
  // DeepSeek Harness（dsh，面向开发者用户）
  // ──────────────────────────────────────────────
  // 状态快照 / 生命周期 / 版本与说明 / 维护 / profile 写锁 / Node 目录，均已沉到
  // settings/dsh-core.js（P1 宿主切面第二十三域），这里只转发。
  // ⚠️ dshProgress 与 dshStatus 是两条通道：前者零副作用、不探端口，别拿后者顶替
  // ──────────────────────────────────────────────
  dshStatus: (...a) => dshCoreDomain.dshStatus(...a),
  // 轻量进度：零副作用、不探端口（安装/更新期间前端 1Hz 刷新，不能复用 dshStatus）
  dshProgress: (...a) => dshCoreDomain.dshProgress(...a),
  dshStart: (...a) => dshCoreDomain.dshStart(...a),
  dshStop: (...a) => dshCoreDomain.dshStop(...a),
  // 重启要等旧进程退出，结果通过回调异步更新（返回当前快照）
  dshRestart: (...a) => dshCoreDomain.dshRestart(...a),
  dshUpdate: (...a) => dshCoreDomain.dshUpdate(...a),
  dshOpenWeb: (...a) => dshCoreDomain.dshOpenWeb(...a),
  dshListVersions: (...a) => dshCoreDomain.dshListVersions(...a),
  dshLoadNotes: (...a) => dshCoreDomain.dshLoadNotes(...a),
  dshClearLog: (...a) => dshCoreDomain.dshClearLog(...a),
  dshRemovePlugin: (...a) => dshCoreDomain.dshRemovePlugin(...a),
  dshCleanNpxCache: (...a) => dshCoreDomain.dshCleanNpxCache(...a),
  // profile 写锁：检测侧只读、清理侧由 dsh 内部重新校验（详见 settings/dsh-core.js 文件头）
  dshLockStale: (...a) => dshCoreDomain.dshLockStale(...a),
  dshLockClear: (...a) => dshCoreDomain.dshLockClear(...a),
  // ── dsh 插件开关（E2）：改的是用户层 profile patch（$DSH_HOME/profiles/<p>/cordis.patch.yml）──
  dshPatchList(opts) {
    return listDshPatchItems(opts)
  },
  // 切换单个条目的 disabled。**写前自动建快照**（E1），建失败就不写 ——
  // 「宁可不让用户改，也不能让改动不可撤销」：V2 已证明 dsh 对写坏的 patch 不报错
  dshPatchToggle(opts) {
    const o = opts && typeof opts === 'object' ? opts : {}
    const profile = String(o.profile || 'web')
    const id = String(o.id || '').trim()
    const disabled = o.disabled !== false
    if (!id) return { ok: false, error: '未指定插件 id' }
    // 已是目标状态时不必浪费一份快照：先 dryRun 探一下会不会真的改
    const probe = toggleDshPatchItem({ profile: profile, id: id, disabled: disabled, dryRun: true })
    if (!probe.ok) return probe
    if (!probe.changed) {
      // ⚠️ 必须把 probe 的 message / expression 带回去：表达式行「点启用也不会变」时
      //    changed 恰是 false，漏了它界面就只能说「已经是该状态」，用户完全不知道原因。
      return {
        ok: true, changed: false, action: probe.action, id: id, disabled: disabled, backedUp: false,
        expression: !!probe.expression, message: probe.message,
      }
    }
    const snap = dshBackup.createSnapshot({ profile: profile, reason: disabled ? 'before-disable' : 'before-enable' })
    if (!snap.ok) {
      logErr('[whale][dsh-patch] 快照失败，已中止写入', snap.error || '')
      return { ok: false, error: '建快照失败，已中止改动：' + (snap.error || '未知错误') }
    }
    const res = toggleDshPatchItem({ profile: profile, id: id, disabled: disabled })
    return Object.assign({ backedUp: true, snapshot: snap.dirName }, res)
  },
  // ── dsh 一键隔离（E3）：列候选 + 批量禁用，**写前自动建一份快照** ──
  // 候选清单是 Promise：要 spawn 一次 dump 才知道组装树里有哪些真实存在的插件条目
  dshIsolateCandidates(opts) {
    return listDshIsolateCandidates(opts)
  },
  // 批量禁用。opts.dryRun=true 时**只算不写**：界面据此把「会动哪几行」交给用户过目再确认
  dshIsolateApply(opts) {
    const o = opts && typeof opts === 'object' ? opts : {}
    const profile = String(o.profile || 'web')
    const dryRun = o.dryRun === true
    const probe = isolateDshPlugins({ profile: profile, ids: o.ids, dryRun: true })
    if (!probe.ok) return probe
    // 一条都不会变时不必浪费一份快照（与 dshPatchToggle 同一取舍）
    if (dryRun || !probe.changed) return probe
    const snap = dshBackup.createSnapshot({ profile: profile, reason: 'before-isolate' })
    if (!snap.ok) {
      logErr('[whale][dsh-isolate] 快照失败，已中止写入', snap.error || '')
      return { ok: false, error: '建快照失败，已中止隔离：' + (snap.error || '未知错误') }
    }
    const res = isolateDshPlugins({ profile: profile, ids: o.ids })
    return Object.assign({ backedUp: true, snapshot: snap.dirName }, res)
  },
  // ── dsh 插件市场（见 lib/dsh-market.js）──
  // 目录数据是**派生缓存**：dbStorage 那份只当离线兜底，抓失败也照样返回内容 + from:'cache'，
  // 让界面能显示「这是上次的目录（抓取失败：…）」，而不是一片空白。
  // 只读三件套已沉到 settings/market-read.js（P1 宿主切面），这里只转发
  dshMarketCatalog: (...a) => marketReadDomain.marketCatalog(...a),
  // 已装状态 + 哪些是本卡装的。opts = { profile? }
  dshMarketStatus: (...a) => marketReadDomain.marketStatus(...a),
  // 给各镜像源测延迟（界面用来「自动选最快的」）。opts = { registries? }
  dshMarketPing: (...a) => marketReadDomain.marketPing(...a),
  // 内置镜像源清单：界面据此渲染选项，避免前后端各写一份常量对不上（同步返回）
  dshMarketRegistries: (...a) => marketReadDomain.marketRegistries(...a),
  // 装一个插件：dryRun 只算不写（界面拿到「准备执行什么」给用户过目）；
  // 真写时**先建快照**，pnpm 跑完**回读 package.json** 核验依赖真的出现了（V2 的教训）
  dshMarketInstall(opts) {
    return marketInstall(opts)
  },
  // 卸一个插件。opts.remove=true = 连带删磁盘文件（pnpm remove）；
  // false/缺省 = **只加一行 disabled: true 禁用**，包留在磁盘上（可随时启用回来）
  dshMarketUninstall(opts) {
    return marketUninstall(opts)
  },
  // 检查已装插件有没有新版（**要目录数据**，所以只在目录已加载后才调）。
  // opts = { profile?, catalog? } —— catalog 由界面把已拿到的目录原样传回来，这里不自己联网
  dshMarketCheckUpdates(opts) {
    return marketCheckUpdates(opts)
  },
  // ⚠️ 回源 registry 查**官方最新版**（**会联网**，纯手动，目录数据不作数）。
  // 目录是每日快照，里面那份 version 可能已落后于 registry —— 界面每行给一个按钮，
  // 用户点了才发请求。opts = { items: [{ pkg, key }], registry? }
  dshMarketRegistryLatest(opts) {
    return marketRegistryLatest(opts)
  },
  // 更新一个已装插件：按目录 spec 重装（不是 pnpm update，见下方装配层 marketUpdate 的注释）。
  // dryRun 只算不写；真写与安装同链路：快照 → pnpm add → 回读核验
  dshMarketUpdate(opts) {
    return marketUpdate(opts)
  },
  // 查一批目录条目与**当前宿主 DSH** 的兼容性，以及宿主版本 / allowBuilds 解析 / pnpm 失败分类 /
  // 版本降级与不匹配判定 / 输出截尾，均已沉到 settings/host-compat-check.js（P1 宿主切面第二十七域）。
  // dsh 一族与 market-compat 的判定函数照约定由装配层注入，这里是同名转发
  dshHostCompatCheck: (...a) => hostCompatCheckDomain.dshHostCompatCheck(...a),
  dshHostVersion: (...a) => hostCompatCheckDomain.hostVersion(...a),
  parseAllowBuilds: (...a) => hostCompatCheckDomain.allowBuilds(...a),
  classifyPnpmFailure: (...a) => hostCompatCheckDomain.classifyPnpmFailure(...a),
  downgradedBy: (...a) => hostCompatCheckDomain.downgradedBy(...a),
  mismatchResolved: (...a) => hostCompatCheckDomain.mismatchResolved(...a),
  tailLines: (...a) => hostCompatCheckDomain.tailLines(...a),
  // 快照列表 / 还原（E1 的 dsh-backup 透传）— 实现已沉到 settings/dsh-backup.js（P1 宿主切面）
  dshBackupList() {
    return backupDomain.listDshBackups(dshBackup)
  },
  dshBackupRestore(opts) {
    return backupDomain.dshBackupRestore(dshBackup, opts)
  },
  dshBackupRemove(dirName) {
    return backupDomain.dshBackupRemove(dshBackup, dirName)
  },
  // 手动建快照（界面上的「立即备份」）。o.name 可给个名字（E4），给了就是「手动命名的备份」→ 不受轮转
  dshBackupCreate(opts) {
    return backupDomain.dshBackupCreate(dshBackup, opts)
  },
  // 标记 / 命名（E4）：只改 meta.json，不碰快照内容
  dshBackupSetMeta(opts) {
    return backupDomain.dshBackupSetMeta(dshBackup, opts)
  },
  // 按保留份数清理一次（E4：调小保留份数后手动触发，不必等下次建快照）。
  // ⚠️ o.keep 是**本次清理的临时份数**，只影响这一次、**不写配置**（写配置是 dshBackupSetKeep 的事）——
  //    早先用已保存的配置值去清，「改数字 → 不保存 → 立即清理」会什么都不删，用户看到的就是「立即清理不工作」
  dshBackupPrune(opts) {
    return backupDomain.dshBackupPrune(dshBackup, opts)
  },
  // 改保留份数（E4）：写进配置，**不立即删**（删除等用户点「清理」或下次建快照）——
  // 用户可能只是想把数字调小看看，立刻删掉快照太粗暴；「调小 → 确认要清」之间给一次后悔的机会
  dshBackupSetKeep(n) {
    return backupDomain.dshBackupSetKeep(dshBackup, n)
  },
  // dsh 全量导出（E1/E4 之外的导出域）已沉到 settings/dsh-export.js（P1 宿主切面）。
  // dshExport / dsh 惰性代理在函数体内注入，域模块自己不 require dsh 族
  dshExportPreview(opts) {
    return exportDomain.dshExportPreview(dshExport, dsh, opts)
  },
  dshExportCreate(opts) {
    return exportDomain.dshExportCreate(dshExport, opts)
  },
  dshExportReveal() {
    return exportDomain.dshExportReveal()
  },
  // 选择 Node.js 安装目录并校验（目录里必须有 node 可执行文件）。
  // 只回票号（真实路径不出宿主）与目录名，实现在 settings/dsh-core.js
  dshPickNodeDir: (...a) => dshCoreDomain.dshPickNodeDir(...a),
  // ──────────────────────────────────────────────
  // GitHub 加速（hosts 方案，见 lib/hosts.js；纯设置页功能，不做新 IPC）
  // 实现已沉到 settings/gh-accel.js（P1 宿主切面），hosts 惰性代理按首参注入
  // ──────────────────────────────────────────────
  ghAccelStatus() { return ghAccelDomain.ghAccelStatus(hosts) },
  ghAccelSources() { return ghAccelDomain.ghAccelSources(hosts) },
  ghAccelTrace() { return ghAccelDomain.ghAccelTrace(hosts) },
  ghAccelOpLogs() { return ghAccelDomain.ghAccelOpLogs(hosts) },
  ghAccelClearOpLogs() { return ghAccelDomain.ghAccelClearOpLogs(hosts) },
  ghAccelScanConflicts() { return ghAccelDomain.ghAccelScanConflicts(hosts) },
  ghAccelEnable(ips, refresh) { return ghAccelDomain.ghAccelEnable(hosts, ips, refresh) },
  ghAccelDisable() { return ghAccelDomain.ghAccelDisable(hosts) },
  ghAccelRefreshIps(current) { return ghAccelDomain.ghAccelRefreshIps(hosts, current) },
  ghAccelVerifyIps(ips) { return ghAccelDomain.ghAccelVerifyIps(hosts, ips) },
  ghAccelProbe() { return ghAccelDomain.ghAccelProbe(hosts) },
  // 节假日表（内置 ∪ 联网覆盖层）已沉到 settings/holidays.js（P1 宿主切面）
  holidayStatus() { return holidaysDomain.holidayStatus() },
  holidayUpdate() { return holidaysDomain.holidayUpdate() },
  holidayClear() { return holidaysDomain.holidayClear() },
  // 配置写入（含窗口几何 / 推送 / 回推编排）已沉到 settings/config.js（P1 宿主切面）
  saveConfig: (...a) => configDomain.saveConfig(...a),
  // 凭据读取 / 保存、测试邮件、渠道自测、Key 与 Token 校验七个方法已沉到 settings/secrets.js
  // （P1 宿主切面），这里只转发
  getSecrets: (...a) => secretsDomain.getSecrets(...a),
  saveSecrets: (...a) => secretsDomain.saveSecrets(...a),
  saveMailSecrets: (...a) => secretsDomain.saveMailSecrets(...a),
  sendTestMail: (...a) => secretsDomain.sendTestMail(...a),
  testNotify: (...a) => secretsDomain.testNotify(...a),
  testApiKey: (...a) => secretsDomain.testApiKey(...a),
  testPlatformToken: (...a) => secretsDomain.testPlatformToken(...a),
  // 首次运行引导两键已沉到 settings/first-run.js（P1 宿主切面），这里只转发
  needFirstRunGuide: (...a) => firstRunDomain.needFirstRunGuide(...a),
  finishFirstRunGuide: (...a) => firstRunDomain.finishFirstRunGuide(...a),
  // 近 N 天用量 / 账本明细 / CSV 导出导入 / 今日模型占比 / 手动校准已沉到 settings/usage.js，
  // 这里只转发；今日占比要联网取平台用量、校准要写回账本，所需依赖由装配层在构造时注入
  getUsageHistory: (...a) => usageDomain.getUsageHistory(...a),
  getUsageDetail: (...a) => usageDomain.getUsageDetail(...a),
  getTodayModels: (...a) => usageDomain.getTodayModels(...a),
  calibrateTodayUsage: (...a) => usageDomain.calibrateTodayUsage(...a),
  // 多厂商模型（余额 / 额度）已沉到 settings/models.js（P1 宿主切面），这里只转发。
  // 域内「密钥整体重建必须带上旧值」「删模型必须清掉运行时状态」等硬约定写在该文件头注释里
  getModels: (...a) => modelsDomain.getModels(...a),
  getModelTemplates: (...a) => modelsDomain.getModelTemplates(...a),
  getModelsConfig: (...a) => modelsDomain.getModelsConfig(...a),
  saveModel: (...a) => modelsDomain.saveModel(...a),
  removeModel: (...a) => modelsDomain.removeModel(...a),
  setMainModel: (...a) => modelsDomain.setMainModel(...a),
  testModel: (...a) => modelsDomain.testModel(...a),
  refreshModels: (...a) => modelsDomain.refreshModels(...a),
  // 素材与形象（自定义音效 / 形象画廊 / 按需下载包 / 共享素材 / 背景视频 / 媒体库 /
  // 气泡图 / 素材包 / 数据目录）已沉到 settings/assets.js（P1 宿主切面），这里只转发。
  // 域内推送纪律（哪条变动推哪条通道）写在该文件头注释里
  getSounds: (...a) => assetsDomain.getSounds(...a),
  getSoundData: (...a) => assetsDomain.getSoundData(...a),
  importSound: (...a) => assetsDomain.importSound(...a),
  pickSoundFile: (...a) => assetsDomain.pickSoundFile(...a),
  importSoundFromData: (...a) => assetsDomain.importSoundFromData(...a),
  removeSound: (...a) => assetsDomain.removeSound(...a),
  listSkins: (...a) => assetsDomain.listSkins(...a),
  setSkinThumb: (...a) => assetsDomain.setSkinThumb(...a),
  getSkin: (...a) => assetsDomain.getSkin(...a),
  getSkinData: (...a) => assetsDomain.getSkinData(...a),
  importSkin: (...a) => assetsDomain.importSkin(...a),
  pickImageFile: (...a) => assetsDomain.pickImageFile(...a),
  importSkinFromPath: (...a) => assetsDomain.importSkinFromPath(...a),
  importSkinFromData: (...a) => assetsDomain.importSkinFromData(...a),
  setSkinCurrent: (...a) => assetsDomain.setSkinCurrent(...a),
  moveSkin: (...a) => assetsDomain.moveSkin(...a),
  moveSkins: (...a) => assetsDomain.moveSkins(...a),
  setSkinRandomBatch: (...a) => assetsDomain.setSkinRandomBatch(...a),
  removeSkin: (...a) => assetsDomain.removeSkin(...a),
  removeSkins: (...a) => assetsDomain.removeSkins(...a),
  listSkinPacks: (...a) => assetsDomain.listSkinPacks(...a),
  downloadSkinPacks: (...a) => assetsDomain.downloadSkinPacks(...a),
  downloadSkinPackItem: (...a) => assetsDomain.downloadSkinPackItem(...a),
  listSharedSkins: (...a) => assetsDomain.listSharedSkins(...a),
  listSharedSounds: (...a) => assetsDomain.listSharedSounds(...a),
  downloadSharedSkin: (...a) => assetsDomain.downloadSharedSkin(...a),
  downloadSharedSound: (...a) => assetsDomain.downloadSharedSound(...a),
  downloadProgress: (...a) => assetsDomain.downloadProgress(...a), cancelDownload: (...a) => assetsDomain.cancelDownload(...a), downloadHosts: (...a) => assetsDomain.downloadHosts(...a),
  setSharedRoles: (...a) => assetsDomain.setSharedRoles(...a),
  readSharedSoundData: (...a) => assetsDomain.readSharedSoundData(...a),
  removeSharedSound: (...a) => assetsDomain.removeSharedSound(...a),
  dataDirs: (...a) => assetsDomain.dataDirs(...a),
  bgVideoStatus: (...a) => assetsDomain.bgVideoStatus(...a),
  bgVideoDownload: (...a) => assetsDomain.bgVideoDownload(...a),
  bgVideoData: (...a) => assetsDomain.bgVideoData(...a),
  bgVideoRemove: (...a) => assetsDomain.bgVideoRemove(...a),
  bootIntroConsume: (...a) => assetsDomain.bootIntroConsume(...a),
  bootIntroHasPlayed: (...a) => assetsDomain.bootIntroHasPlayed(...a),
  mediaList: (...a) => assetsDomain.mediaList(...a),
  mediaPick: (...a) => assetsDomain.mediaPick(...a),
  mediaImport: (...a) => assetsDomain.mediaImport(...a),
  mediaRemove: (...a) => assetsDomain.mediaRemove(...a),
  mediaData: (...a) => assetsDomain.mediaData(...a),
  mediaClearAll: (...a) => assetsDomain.mediaClearAll(...a),
  listBubbles: (...a) => assetsDomain.listBubbles(...a),
  pickBubbleFile: (...a) => assetsDomain.pickBubbleFile(...a),
  importBubbleFromData: (...a) => assetsDomain.importBubbleFromData(...a),
  removeBubble: (...a) => assetsDomain.removeBubble(...a),
  assetsExport: (...a) => assetsDomain.assetsExport(...a),
  assetsPick: (...a) => assetsDomain.assetsPick(...a),
  assetsApply: (...a) => assetsDomain.assetsApply(...a),
  assetsCancel: (...a) => assetsDomain.assetsCancel(...a),
  // Codex 本地会话统计已沉到 settings/codex.js（P1 宿主切面），这里只转发
  codexSummary: (...a) => codexDomain.codexSummary(...a),
  codexSummaryCached: (...a) => codexDomain.codexSummaryCached(...a),
  clearCodexCache: (...a) => codexDomain.clearCodexCache(...a),
  // dsh 本地用量统计两键已沉到 settings/dsh-usage.js（P1 宿主切面），这里只转发。
  // 「按项清除本地数据」（clearAllData）仍直接用 dshUsage 清，不经本域
  dshUsageSummary: (...a) => dshUsageDomain.dshUsageSummary(...a),
  clearDshUsageCache: (...a) => dshUsageDomain.clearDshUsageCache(...a),
  // dsh 只读诊断与配置转储已沉到 settings/diagnostics.js（P1 宿主切面），这里只转发。
  // `clearDshDiagnoseCache` 的 `{ ok: true }` 返回是既有契约（设置页据此提示「已清除」），别跟着实现一起搬丢
  diagnoseDsh: (...a) => diagnosticsDomain.diagnoseDsh(...a),
  clearDshDiagnoseCache() {
    diagnosticsDomain.clearDshDiagnoseCache()
    return { ok: true }
  },
  dumpDshConfig: (...a) => diagnosticsDomain.dumpDshConfig(...a),
  clearDshDumpCache() {
    diagnosticsDomain.clearDshDumpCache()
    return { ok: true }
  },
  // 导出近 N 天用量为 CSV（UTF-8 BOM，Excel 可直接打开）
  exportUsageCsv: (...a) => usageDomain.exportUsageCsv(...a),
  // 导入用量 CSV（与导出格式一致：日期,用量[,币种]）：弹系统打开框 → 解析 → 合并进账本历史。
  // 同日以导入值覆盖；只保留最近 30 天；不影响当天实时记账基准。
  importUsageCsv: (...a) => usageDomain.importUsageCsv(...a),
  // 按项清除本地数据已沉到 settings/clear-data.js（P1 宿主切面），这里只转发。
  // 它要碰存储键、磁盘缓存、素材模块、挂件窗与推送，依赖全部由装配层注入（域内不 require 能力层）
  clearAllData: (...a) => clearDataDomain.clearAllData(...a),
  // ── 备份 / 恢复 ──
  // 备份导出 / 选择 / 恢复 / 放弃已沉到 settings/backup.js（P1 宿主切面），这里只转发。
  // 恢复后要推的六样（气泡 / 待办 / 专注统计）与挂件重建都属装配层闭包与能力层，由工厂注入
  backupExport: (...a) => backupFileDomain.backupExport(...a),
  backupPick: (...a) => backupFileDomain.backupPick(...a),
  backupApply: (...a) => backupFileDomain.backupApply(...a),
  backupCancel: (...a) => backupFileDomain.backupCancel(...a),
  // 复制文本到剪贴板：已沉到 settings/system.js（P1 宿主切面），这里只转发
  copyText: (...a) => systemDomain.copyText(...a),
  // 快捷键与挂件试播（含试播闸门 isWidgetVisible / getWidgetTimerState）已沉到
  // settings/widget-preview.js（P1 宿主切面）。分发时必须 .call(this, ...)：域内保留
  // `this.isWidgetVisible()` / `this.cmdPreview()` 的原样写法，this 要指向本门面
  redirectHotKeySetting(...a) { return widgetPreviewDomain.redirectHotKeySetting.call(this, ...a) },
  getCmdHotKey(...a) { return widgetPreviewDomain.getCmdHotKey.call(this, ...a) },
  isWidgetVisible(...a) { return widgetPreviewDomain.isWidgetVisible.call(this, ...a) },
  getWidgetTimerState(...a) { return widgetPreviewDomain.getWidgetTimerState.call(this, ...a) },
  bubblePreview(...a) { return widgetPreviewDomain.bubblePreview.call(this, ...a) },
  ringPreview(...a) { return widgetPreviewDomain.ringPreview.call(this, ...a) },
  themePreview(...a) { return widgetPreviewDomain.themePreview.call(this, ...a) },
  cmdPreview(...a) { return widgetPreviewDomain.cmdPreview.call(this, ...a) },
  // 诊断日志读取与用系统程序打开日志：已沉到 settings/system.js（P1 宿主切面），这里只转发
  getDebugLog: (...a) => systemDomain.getDebugLog(...a),
  openLogFile: (...a) => systemDomain.openLogFile(...a),
  // 在文件管理器里打开**本插件自己的**素材目录（「资源」页的「打开」按钮）。
  // uTools 审核 1.16.0：入参从「任意路径」收紧成枚举键，绝对路径由域内按 key 现算
  openDir: (...a) => openDirDomain.openDir(...a),
  // 打开插件那份 dsh 的安装目录（路径由宿主推导，页面不传参）；注意 openDir 只服务素材目录
  dshOpenHome: (...a) => dshCoreDomain.dshOpenHome(...a),
}

// dsh 域命名空间（docs/spec/13-evolution.md）：键是前台短名，值取导出对象上已有的平铺方法，故不新建实现、
// 不动惰性；平铺旧名永久保留为兼容别名。改本表要同步 ipc-parity.test.mjs 的 DOMAIN_VIEWS 与 services-domain.d.ts
const DSH_DOMAIN = {
  usageSummary: 'dshUsageSummary', clearUsageCache: 'clearDshUsageCache',
  diagnose: 'diagnoseDsh', clearDiagnoseCache: 'clearDshDiagnoseCache',
  dumpConfig: 'dumpDshConfig', clearDumpCache: 'clearDshDumpCache',
  status: 'dshStatus', progress: 'dshProgress', start: 'dshStart', stop: 'dshStop',
  restart: 'dshRestart', update: 'dshUpdate', openWeb: 'dshOpenWeb', openHome: 'dshOpenHome',
  listVersions: 'dshListVersions', loadNotes: 'dshLoadNotes', clearLog: 'dshClearLog',
  removePlugin: 'dshRemovePlugin', cleanNpxCache: 'dshCleanNpxCache',
  marketCatalog: 'dshMarketCatalog', marketRegistries: 'dshMarketRegistries',
  marketPing: 'dshMarketPing', marketStatus: 'dshMarketStatus',
  marketInstall: 'dshMarketInstall', marketUninstall: 'dshMarketUninstall',
  marketCheckUpdates: 'dshMarketCheckUpdates', marketRegistryLatest: 'dshMarketRegistryLatest',
  marketUpdate: 'dshMarketUpdate', hostCompatCheck: 'dshHostCompatCheck', hostVersion: 'dshHostVersion',
  lockStale: 'dshLockStale', lockClear: 'dshLockClear', pickNodeDir: 'dshPickNodeDir',
  patchList: 'dshPatchList', patchToggle: 'dshPatchToggle',
  isolateCandidates: 'dshIsolateCandidates', isolateApply: 'dshIsolateApply',
  backupList: 'dshBackupList', backupCreate: 'dshBackupCreate', backupRestore: 'dshBackupRestore',
  backupRemove: 'dshBackupRemove', backupSetMeta: 'dshBackupSetMeta',
  backupPrune: 'dshBackupPrune', backupSetKeep: 'dshBackupSetKeep',
  exportPreview: 'dshExportPreview', exportCreate: 'dshExportCreate', exportReveal: 'dshExportReveal',
}
const exported = module.exports
exported.dsh = Object.fromEntries(Object.entries(DSH_DOMAIN).map(([k, v]) => [k, exported[v]]))

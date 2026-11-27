// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// window.services 的门面契约（设置页注入的 WhaleServices）。
import type { ServicesDshView } from '../services-domain'
import type { WhaleConfig } from './config'
import type {
  ModelBalanceResult,
  ModelSaveResult,
  WhaleModel,
  WhaleModelsResult,
  WhaleModelTemplatesResult,
} from './models'
import type { CodexSummaryResult } from './codex'
import type {
  BalanceTestResult,
  PlatformUsageTestResult,
  WhaleMailResult,
  WhaleMailSecrets,
  WhaleMailTestInput,
  WhaleNotifyTestResult,
  WhaleSecrets,
} from './secrets'
import type {
  CalibrateResult,
  TodayModelsResult,
  UsageCsvImportResult,
  UsageCsvResult,
  UsageDetailResult,
  UsageHistoryResult,
} from './usage'
import type { DebugLogResult, TaskbarState, UpdateCheckResult, WidgetResult } from './system'
import type {
  FocusSession,
  FocusStatsResult,
  TodoLimits,
  TodoMutateResult,
  TodoState,
} from './todo-focus'
import type { SoundImportResult, SoundMeta, SoundPickResult, SoundRole } from './sounds'
import type {
  SkinGallery,
  SkinImportResult,
  SkinMeta,
  SkinPackDownloadResult,
  SkinPackList,
  SkinPickResult,
} from './skins'
import type {
  AssetsApplyResult,
  AssetsExportResult,
  AssetsPreviewResult,
  DownloadProgress,
  SharedPackDownloadResult,
  SharedSkinList,
  SharedSoundList,
} from './packs'
import type {
  BgVideoData,
  BgVideoDownloadResult,
  BgVideoStatus,
  MediaDataResult,
  MediaImportResult,
  MediaList,
  MediaPickResult,
} from './media'
import type { BubbleImportResult, BubbleList, BubblePickResult } from './bubbles'
import type {
  GhAccelConflict,
  GhAccelOpLog,
  GhAccelOpResult,
  GhAccelProbeResult,
  GhAccelRefreshResult,
  GhAccelStatus,
  GhAccelTrace,
  GhAccelVerifyResult,
  HolidayStatus,
  HolidayUpdateResult,
} from './gh-accel'
import type {
  BackupApplyResult,
  BackupExportResult,
  BackupPreviewResult,
  ClearDataResult,
} from './backup'
import type { DshDiagnoseResult, DshDumpResult, DshUsageResult } from './dsh-inspect'
import type {
  DshBackupCreateResult,
  DshBackupListResult,
  DshBackupMetaResult,
  DshBackupPruneResult,
  DshBackupRestoreResult,
  DshExportCreateResult,
  DshExportPreviewResult,
  DshIsolateApplyResult,
  DshIsolateCandidatesResult,
  DshPatchListResult,
  DshPatchToggleResult,
} from './dsh-config'
import type {
  DshHostCompatCheckResult,
  DshMarketCatalogResult,
  DshMarketCheckUpdatesResult,
  DshMarketInstallResult,
  DshMarketPingEntry,
  DshMarketRegistryLatestResult,
  DshMarketStatusResult,
  DshMarketUninstallResult,
} from './dsh-market'
import type {
  DshDirPickResult,
  DshLockClearResult,
  DshLockStale,
  DshProgress,
  DshStatus,
} from './dsh-status'

export interface WhaleServices {
  dsh: ServicesDshView
  getConfig(): WhaleConfig
  // 订阅配置变更（挂件菜单改设置时宿主广播过来），返回退订函数
  onConfigChange(cb: (cfg: WhaleConfig) => void): () => void
  // 订阅导航指令（挂件菜单「气泡设置」/「管理待办」→ 宿主唤窗并投递 target，设置页据此切 Tab 并展开目标卡）；
  // 返回退订函数。target 目前有 'bubble'（按压气泡卡）与 'focus'（专注与待办卡），未知值前端忽略
  onNavigate(cb: (target: string) => void): () => void
  // 任务栏当前状态：visible = 正在占位（常显/自动隐藏已弹出）/ hidden = 已自动收起 / none = 未识别到
  getTaskbarState(): TaskbarState
  getVersion(): string; isDev(): boolean // isDev = uTools 开发模式（决定「调试工具」卡是否渲染）
  checkUpdate(force?: boolean): Promise<UpdateCheckResult>
  openExternal(url: string): boolean
  // 打开系统「动画效果 / 减少动态效果」设置页（Windows 10 轻松使用→显示 / Win11 辅助功能→视觉效果）
  openSystemAnimationSettings(): { ok: boolean; uri?: string; error?: string }
  // 让 uTools 底座跳「插件应用市场」并搜索关键词；返回 false 表示底座不支持，需调用方兜底
  redirectToMarket(keyword: string): boolean
  // __live: 拖动滑块中的实时预览，只改窗口几何，不写存储
  saveConfig(patch: Partial<WhaleConfig> & { __live?: boolean }): WhaleConfig
  getSecrets(): WhaleSecrets; // 脱敏视图（只有 has* 与末四位掩码），明文不出宿主
  saveSecrets(secrets: { apiKey?: string; platformToken?: string; models?: Record<string, string> }): { hasApiKey: boolean; hasPlatformToken: boolean } // 只写不读：不传的字段沿用现值
  // 是否需要弹「首次运行引导」：guideDone 未置位且尚未填 API Key（老用户升级上来不会为 true）
  needFirstRunGuide(): boolean
  // 结束首次运行引导（保存凭据或跳过都调它），置位 guideDone
  finishFirstRunGuide(): boolean
  // 邮件通知的 SMTP 凭据：走加密存储（不进备份）。mailPass 留空 = 沿用已保存的授权码
  saveMailSecrets(mail: Partial<WhaleMailSecrets>): WhaleMailSecrets
  // 用给定（或已保存的）SMTP 配置发一封测试邮件，不落库
  sendTestMail(mail: WhaleMailTestInput): Promise<WhaleMailResult>
  // 按当前开着的通知渠道各发一条测试通知（不做去重），不落库
  testNotify(): Promise<WhaleNotifyTestResult>
  // 联网校验，不落库。**空参 = 测已保存的那把**：页面只有脱敏视图，手里没有明文
  testApiKey(apiKey?: string): Promise<BalanceTestResult>
  testPlatformToken(platformToken?: string): Promise<PlatformUsageTestResult>
  getUsageHistory(days?: number): UsageHistoryResult
  // 账本明细：近 N 天每日用量 + 当天的异常变动/校准记录（检索由设置页本地过滤）
  getUsageDetail(days?: number): UsageDetailResult
  // 今日各模型金额占比（令牌模式；记账模式接口不给模型明细，返回 ok:false）
  getTodayModels(): Promise<TodayModelsResult>
  // 手动校准今日已用（仅记账模式有意义；令牌模式下平台返回会覆盖）
  calibrateTodayUsage(amount: number): CalibrateResult
  // —— 自定义音效（按压/释放两段 + 四类提醒各一组；文件复制进 userData/whale-sounds） ——
  // shared 槽位（共享音效库）只在 getSounds 的返回里出现：按压气泡「气泡音效」下拉的选项来源
  getSounds(): Record<SoundRole | 'shared', SoundMeta[]>
  // 音效本体（base64 data URL 数组），供设置页试听
  getSoundData(): Record<SoundRole, string[]>
  importSound(role: SoundRole): SoundImportResult
  // 选音频（不落盘）→ 设置页裁剪 → importSoundFromData 写入裁剪后的 WAV
  pickSoundFile(): SoundPickResult
  importSoundFromData(role: SoundRole, name: string, dataUrl: string): SoundImportResult
  // 不给 file 时清空整个槽位
  removeSound(role: SoundRole, file?: string): { ok: boolean; role: string; removed?: number; error?: string }
  // —— 自定义挂件形象画廊（多张图片；文件复制进 userData/whale-skins） ——
  // 画廊列表：元信息 + 缩略图 data URL（current = 挂件当前用的那张的 id）
  listSkins(): SkinGallery
  // 补写某张的缩略图（设置页懒补老数据）：只服务官方图（builtin），且已有缩略图时跳过
  setSkinThumb(id: string, thumb: string): { ok: boolean; skipped?: boolean; error?: string }
  // 当前形象元信息（画廊为空时返回 null），供「自定义素材」卡片展示
  getSkin(): SkinMeta | null
  // 当前形象本体（base64 data URL，挂件 img.src 直接用）；空串表示无自定义形象
  getSkinData(): string
  importSkin(): SkinImportResult
  // 选图片（不落盘）→ 设置页裁剪 → importSkinFromData 写入裁剪后的 PNG
  pickImageFile(): SkinPickResult
  // 已选好的文件直接复制（不裁剪）：动图（gif/apng）走这条路径保留动画。thumb 是设置页生成的缩略图。
  // 第一个参数是 pickImageFile 返回的票号（**不是路径**），票一次性、用完即废
  importSkinFromPath(ticket: string, name: string, thumb: string): SkinImportResult
  importSkinFromData(name: string, dataUrl: string, thumb: string): SkinImportResult
  // 换用画廊里的某一张
  setSkinCurrent(id: string): { ok: boolean; current?: string; error?: string }
  // 移动画廊里某张的位置：to = 'top'（置顶）/ 'up' / 'down'（上下挪一格）/ 'to'（配合拖拽，需传 index 落点下标）。
  // moved=false 表示已在边界（最前/最后）或落点即原位，不是错误
  moveSkin(id: string, to: 'top' | 'up' | 'down' | 'to', index?: number): { ok: boolean; moved?: boolean; index?: number; error?: string }
  // 批量搬动：把 ids 整体搬到 index 落点，被搬的那批保持原相对顺序。moved=false 表示落点即原位（或全被选中），不是错误
  moveSkins(ids: string[], index: number): { ok: boolean; moved?: boolean; index?: number; error?: string }
  // 批量改「参与随机」：map = { id: boolean }，宿主只读改写盘一次
  setSkinRandomBatch(map: Record<string, boolean>): { ok: boolean; changed?: number; error?: string }
  removeSkin(id: string): { ok: boolean; current?: string; left?: number; error?: string }
  // 批量删除：一趟读改写盘删完；removed 为实际删掉的张数，failed 为查不到的 id 数
  removeSkins(ids: string[]): { ok: boolean; removed?: number; failed?: number; current?: string; left?: number; error?: string }
  // —— 可选下载的内置形象（v1.7.x 起随包只留默认那张，其余挂 Release 按需下） ——
  // 可下载清单 + 已装状态（缩略图与清单是设置页内嵌的静态资源，不走这条 IPC）
  listSkinPacks(): SkinPackList
  // 下载并安装整包（已装过的跳过写盘）；成功后宿主会把新形象推给挂件。
  // prefix 是用户自填的加速前缀（'' = 只用内置候选链：默认 ghfast + 直连兜底）
  downloadSkinPacks(prefix?: string): Promise<SkinPackDownloadResult>
  // 下载并安装单张随包内置形象（与共享角色同语义：点一张下一张，走单张 raw 直链）。
  // thumb 是缩略图的 data URL（webp），由设置页从打包资源 whale-pack/thumbs 读好传来 ——
  // 宿主定位不到插件目录，不给的话画廊只能回落读原图
  downloadSkinPackItem(id: string, prefix?: string, thumb?: string): Promise<SharedPackDownloadResult>
  // —— 共享素材（角色图 36 张 / 音效库 45 个，上游 QQ 群素材，v1.9.0 起按需单张下载） ——
  // 可下载清单 + 已装状态（缩略图是设置页内嵌静态资源 resources/thumbs，不走这条 IPC）
  listSharedSkins(): SharedSkinList
  listSharedSounds(): SharedSoundList
  // 下载并安装单张共享角色（与内置形象同链路，装完推给挂件）。
  // thumb 是缩略图的 data URL（webp/png），由设置页从打包资源 resources/thumbs 读好传来 ——
  // 宿主定位不到插件目录，不给的话画廊只能回落读原图（MB 级），很快耗尽回落预算变「无预览」
  downloadSharedSkin(id: string, prefix?: string, thumb?: string): Promise<SharedPackDownloadResult>
  // 下载并安装单个共享音效到 shared 槽位（下载只是入库，默认不参加任何槽位的播放，故不推给挂件）
  downloadSharedSound(id: string, prefix?: string): Promise<SharedPackDownloadResult>
  // 从共享音效库删一段（按落盘文件名定位，见 SharedSoundItem.file）。
  // 池里那段本身就是播放载体（roles 记在它自己身上），删掉即各槽位自动少一段，无副本要清
  removeSharedSound(file: string): { ok: boolean; error?: string }
  // 素材包下载进度快照：只读内存、零副作用，供设置页下载期间 1Hz 轮询。
  // 返回 null 表示从未下载过；下载结束后快照仍保留终态一小段时间（含命中源与体积）
  downloadProgress(): DownloadProgress | null
  // 取消当前进行中的下载（三条下载链共用一份进度，无需带 pack 参数）。
  // 没有进行中的下载时返回 ok:false；下载函数会返回 { ok:false, cancelled:true }
  cancelDownload(): { ok: boolean; error?: string }
  // 下载会访问的第三方域名（按候选链顺序去重；用户自填源不在内，它由设置页另行说明）。
  // 从宿主 constants 的候选链现推，设置页只负责展示 —— 不要在页面里手写域名副本
  downloadHosts(): { shared: string[]; skinPack: string[]; bgVideo: string[] }
  // —— 「未至之境」视频壁纸（CC BY-NC-SA 4.0，用户主动下载，不随包分发） ——
  bgVideoStatus(): BgVideoStatus
  // 下载并校验（jsDelivr / ghfast / raw 候选链），进度走 downloadProgress（pack='bg-video'）
  bgVideoDownload(): Promise<BgVideoDownloadResult>
  // 设置页背景层用：读成 data URL（渲染进程转 blob），挂件不读
  bgVideoData(): BgVideoData
  bgVideoRemove(): { ok: boolean; error?: string }
  // 启动片头消费式标记：每次插件进程启动后第一次调用返回 true，之后 false。
  // 「预览片头」不调用它，用户主动重看不受影响。
  bootIntroConsume(): boolean
  // 本次插件进程是否已经自动播过片头（只读；预览不改变它）
  bootIntroHasPlayed(): boolean
  // —— 背景 / 片头媒体库（用户导入的图片 / 视频，文件落 userData/whale-media） ——
  mediaList(): MediaList
  mediaPick(kind: 'image' | 'video'): MediaPickResult
  mediaImport(opts: { ticket: string; name?: string; thumb?: string }): MediaImportResult
  // 删除；若正被背景/片头引用，宿主会把对应配置退回安全默认值并广播
  mediaRemove(id: string): { ok: boolean; configChanged?: boolean; error?: string }
  // 设置页背景层 / 片头用：data URL；视频按需读一次
  mediaData(id: string): MediaDataResult
  mediaClearAll(): { ok: boolean; configChanged?: boolean; error?: string }
  // 设置共享库某段「参加哪些槽位的播放」（file 是共享库里那段的文件名；传空数组 = 从所有槽位摘掉）。
  // 取代旧的「选用到某槽位」：不再搬副本，改在池里那段上记槽位，故同一段可同时属于多个槽位
  setSharedRoles(file: string, roles: SoundRole[]): { ok: boolean; file?: string; roles?: SoundRole[]; error?: string }
  // 试听共享库里的一段：按落盘文件名取一段 data URL（shared 槽位不在 getSoundData 里）。
  // 传 file 而非 name —— 素材池允许同名，按 name 会误取第一条（见 SharedSoundItem.file）
  readSharedSoundData(file: string): { ok: boolean; url?: string; error?: string }
  // —— 自定义气泡图片（点鲸鱼随机显示一张；文件复制进 userData/whale-bubbles） ——
  // 列表：元信息 + 缩略图 data URL
  listBubbles(): BubbleList
  // 选图片（不落盘）→ 设置页生成缩略图 → importBubbleFromData 写入原图
  pickBubbleFile(): BubblePickResult
  importBubbleFromData(name: string, dataUrl: string, thumb: string): BubbleImportResult
  removeBubble(id: string): { ok: boolean; left?: number; error?: string }
  // —— 素材包（形象 + 音效 + 气泡图打包成一个 .whaleassets 文件，换机器时一次带走） ——
  assetsExport(): AssetsExportResult
  // 选择素材包并解析预览（不写任何数据）
  assetsPick(): AssetsPreviewResult
  // 按勾选项写入：形象/气泡图补充（新 id）、音效同槽位覆盖
  assetsApply(opts: { skins?: boolean; sounds?: boolean; bubbles?: boolean }): AssetsApplyResult
  // 放弃本次选择
  assetsCancel(): { ok: boolean }
  // Codex 本地会话统计：读 ~/.codex/sessions 下的 rollout JSONL，按天/模型聚合。
  // 宿主侧是异步扫描（切片让出事件循环），此入口 await 一次真实扫描（「刷新」按钮用）
  codexSummary(): Promise<CodexSummaryResult>
  // 同步取最近一次快照（可能过期 / 首帧为 null，且会顺手在后台补一次，绝不阻塞）
  codexSummaryCached(): CodexSummaryResult | null
  clearCodexCache(): void
  // dsh 本地用量统计：读 $DSH_HOME（默认 ~/.dsh）下 dsh-usage 的账本与会话投影缓存，按天/模型聚合
  dshUsageSummary(): DshUsageResult
  clearDshUsageCache(): void
  // dsh 只读诊断：跑 5 项本地检查（重复模块 / patch 条目 / patch 语法 / settings.yaml / 3080 端口）。
  // 纯只读，不写入任何配置。60s TTL 缓存，force:true 绕过。
  // ⚠️ 必须返回 Promise：C5 端口探测走异步回调，如果这里同步等结果，
  // 宿主就把整个渲染进程冻住（设置页会卡死）—— 别把它改成同步返回
  diagnoseDsh(opts?: { force?: boolean }): Promise<DshDiagnoseResult>
  clearDshDiagnoseCache(): void
  // dsh 配置转储（阶段二）：跑 `node bin.js --profile <n> --dump-config` 与
  // `--dump-default-config`，解析成「五层 patch 分层」+「生效树 vs 默认树 diff」。
  // 纯只读：不改任何配置、不写 dsh 的任何文件。
  // ⚠️ 与 diagnoseDsh 同理必须返回 Promise：内部要 spawn 子进程（每次 8s 上限、两次串行），
  // 同步等结果会冻住整个渲染进程。宿主侧另有 20s 兜底闸门保证一定 settle。
  dumpDshConfig(opts?: { force?: boolean; profile?: string }): Promise<DshDumpResult>
  clearDshDumpCache(): void
  // ── dsh 插件开关（E2）：只读写用户层 profile patch（$DSH_HOME/profiles/<p>/cordis.patch.yml）──
  // 列出该文件里的条目（**不是** dump 出来的组装树：那份清单里绝大多数条目这个文件改不动）
  dshPatchList(opts?: { profile?: string }): DshPatchListResult
  // 切换单个条目的 disabled。**写前自动建快照**，建失败则中止写入（宁可不让改，也不能让改动不可撤销）。
  // 返回的 needsRestart=true 表示「启用」场景：patchReload 单向，取消禁用必须重启 dsh 才看得到
  dshPatchToggle(opts: { profile?: string; id: string; disabled: boolean }): DshPatchToggleResult
  // 快照（E1 的 whale-dsh-backup）：列表 / 立即备份 / 还原 / 删除
  dshBackupList(): DshBackupListResult
  // 立即备份。给了 name 就是「手动命名的备份」→ 不受轮转清理（E4）
  dshBackupCreate(opts?: { profile?: string; name?: string }): DshBackupCreateResult
  dshBackupRestore(opts: { dirName: string; dryRun?: boolean }): DshBackupRestoreResult
  dshBackupRemove(dirName: string): { ok: boolean; error?: string }
  // ── E4：known-good 标记 / 命名 / 可配保留份数 ──
  // 命名与打标记只改快照目录里的 meta.json，**不碰快照内容**（标记错了重标即可）。
  // name 传空串清名字、knownGood 传 false 取消标记；只传一项时另一项保持不变
  dshBackupSetMeta(opts: { dirName: string; name?: string; knownGood?: boolean }): DshBackupMetaResult
  // 按保留份数清理一次（known-good 与手动命名的快照不参与轮转）。
  // ⚠️ opts.keep 是**本次清理的临时份数**，只影响这一次、不写配置 —— 界面上「改了数字但没点保存
  // 就点立即清理」时用它，否则会拿已保存的旧值去清、什么都不删（看着像按钮坏了）。省略则用配置值
  dshBackupPrune(opts?: { keep?: number }): DshBackupPruneResult
  // 改保留份数（1–200）。**只写配置、不立即删**，删除由 dshBackupPrune 或下次建快照触发
  dshBackupSetKeep(n: number): { ok: boolean; error?: string; keep?: number }
  // ── dsh 全量导出（与上面的 dshBackup* 是两回事，别混）──
  // dshBackup* 是**快照**：白名单 3 个文件、落在 $DSH_HOME/whale-dsh-backup/、为了回滚 patch；
  // dshExport* 是**导出**：整个 $DSH_HOME 打成 zip、落用户选的路径、为了打包带走/存档。
  // 挂件不解析包内容、不负责还原 —— 还原就是用户自己解压覆盖。
  //
  // 预检：不写盘，只回报「会备多少 / 会排除什么」，让用户先看到凭据被排除再决定。
  // ⚠️ 返回 Promise：宿主内部异步探一次 3080，看 dsh 在不在跑（结果在 running 字段）
  dshExportPreview(opts?: { includeCred?: boolean; skipModules?: boolean }): Promise<DshExportPreviewResult>
  // 导出全量包。**不接受页面传路径**：落点由宿主弹保存对话框自己拿（canceled=true 表示取消）
  dshExportCreate(opts?: { includeCred?: boolean; skipModules?: boolean }): DshExportCreateResult
  // 定位导出包。**无参**：只认上次导出成功时宿主登记的那张一次性票
  dshExportReveal(): { ok: boolean; error?: string }
  // ── E3「我的一键隔离」：一次把勾选的条目全禁掉 ──
  // 候选清单必须 spawn `dsh --dump-config`，故返回 Promise（宿主侧有 20s 兜底闸门）。
  // 组装树读不到时**降级**：treeError 说明原因、items 只含 patch 里的条目，不算整体失败
  dshIsolateCandidates(opts?: { profile?: string }): Promise<DshIsolateCandidatesResult>
  // 执行隔离。**只动 ids 里的条目**，其余一个字节不碰（计划书 §5.2 的红线）。
  // dryRun=true 只算不写，返回 plans 让界面把「会动哪几行」先摆给用户过目；
  // 真正写入时写前自动建快照（reason='before-isolate'），建失败即中止
  dshIsolateApply(opts: { profile?: string; ids: string[]; dryRun?: boolean }): DshIsolateApplyResult
  // ── dsh 插件市场：本 Tab 里**联网动作最集中的卡**（其余卡的联网动作都要单独点按钮）──
  // 抓目录。锁定的来源**同时发请求、先到先用**，胜出者一到就 abort 其余连接（实测官方源
  // body 要下 50–130s，串行回退等于白等）。全部来源都挂时**不返回 ok:false**，而是降级给
  // 上次的目录并置 stale=true + staleReason —— 界面必须把这两项显示出来。
  // registry 传空串表示用内置默认（实测最快的 npmmirror）；official 默认 false（官方源实测常连不上）
  dshMarketCatalog(opts?: { force?: boolean; url?: string; mirror?: boolean; registry?: string; official?: boolean }): Promise<DshMarketCatalogResult>
  // 给「目录来源」选择区列出可选 registry（id/url/label），界面单选时用
  dshMarketRegistries(): { id: string; url: string; label: string }[]
  // 目录来源测速：并发打各 registry 的元数据，按延迟升序返回（不通的排最后并带 error）。
  // **只测速不改配置** —— 改哪个源由用户点「用最快的」决定
  dshMarketPing(opts?: { registries?: { id: string; url: string; label: string }[] }): Promise<{ ok: boolean; list: DshMarketPingEntry[] }>
  // 已装状态（profile/package.json 的依赖 + 用户层 patch 条目）
  dshMarketStatus(opts?: { profile?: string }): DshMarketStatusResult
  // 安装：dryRun=true 只回「准备执行什么」不跑 npm。真装时写前建快照，npm 后回读 package.json 核验。
  // ⚠️ 装的是 spec（目录 install 字段剥出来的原话），不是 npm 字段 —— 近半数条目 npm 为 null
  // ⚠️ version 是**目录条目的版本号**（DshMarketPlugin.version），必须传：
  //    宿主只靠 profile/package.json 的声明范围判「装没装」，而 `^1.48.0` 是容得下 `1.49.0` 的，
  //    不传版本会让「已装但落后」的包被判成「无需重复安装」。传了才比实装版本、才判得出该更新
  // ⚠️ exact=true + targetVersion：按「裸 npm 包名@确切版本」精确安装（只在 npm 来源可用）。
  //    为什么需要：profile 的 pnpm-lock.yaml 会锁住旧版，`pnpm add <spec>` 会命中 lock、原样复用旧版；
  //    只有把确切版本拼进 spec 才能装到用户查到的 registry 版本
  // ⚠️ force = 用户在界面上看过「宿主不兼容」的后果、明确选择强装（2026-09-25 加）。
  //    dryRun 与真写**都要带**：宿主那两道闸判的是同一件事，只给 dryRun 带的话，
  //    用户点头之后仍会被拦在写入前。带上后宿主照样判定，只是不再以它作为拦路依据
  dshMarketInstall(opts: { profile?: string; spec: string; npm?: string; name?: string; version?: string; needsBuild?: boolean; dryRun?: boolean; exact?: boolean; targetVersion?: string; force?: boolean }): Promise<DshMarketInstallResult>
  // 卸载：remove 缺省 = 只写 disabled: true 禁用（包留磁盘）；remove=true = npm uninstall 删包。
  // spec 可替代 npm 传入，宿主会自己反查 package.json 里真实的键名
  // ⚠️ id = dryRun 返回的 patch 条目 id（用户当前写在 patch 里的那个名字，可能是去掉 scope 的短名）。
  // 真写会把它带回来，宿主优先按它写 patch，反查只在没有 id 时才做 —— 用户手工改过 patch 时，
  // 重算出来的 id 可能与他当初在单据上看到的不是同一个，写错 id 等于往 dsh 里塞一条死条目
  dshMarketUninstall(opts: { profile?: string; npm?: string; spec?: string; id?: string; name?: string; remove?: boolean; dryRun?: boolean }): Promise<DshMarketUninstallResult>
  // 检查已装插件有没有新版。⚠️ **要目录数据**（catalog 由界面把已拿到的目录原样传回来，
  // 宿主不自己联网）—— 所以只在目录已加载后才调，否则就等于绕过「默认零网络请求」
  dshMarketCheckUpdates(opts?: { profile?: string; catalog?: DshMarketCatalogResult }): DshMarketCheckUpdatesResult
  // ⚠️ 回源 registry 查**官方最新版**（**会联网** —— 所以纯手动，界面每行一个按钮）。
  // 目录是每日快照，里面那份 version 可能已落后于 registry（实测目录停在 9/24 而包已发到 1.65.1），
  // 「目录说已最新」本身可能过时。只在能剥出裸 npm 包名的条目上调（github / tarball 查了必然 404）。
  dshMarketRegistryLatest(opts?: { items?: { pkg?: string; key?: string }[]; registry?: string }): Promise<DshMarketRegistryLatestResult>
  // 更新一个已装插件：按目录 spec **重装**（不是 npm update —— 后者只在声明范围内升，
  // 而「有更新」的定义正是超出范围）。dryRun 只算不写；真写与安装同链路：快照 → npm → 回读核验
  //
  // ⚠️ version = **目录条目给的版本**，dryRun 时传下去、真写时再带回来。没有它，更新被 profile 的
  // 供应链策略（minimumReleaseAgeExclude）挡下时，宿主只能说「目标版本」，用户不知道该往白名单写哪个号
  dshMarketUpdate(opts: { profile?: string; spec: string; npm?: string; name?: string; version?: string; dryRun?: boolean; force?: boolean }): Promise<DshMarketInstallResult>
  // 查一批插件与**当前宿主 DSH** 的兼容性（见 preload/lib/dsh-host-compat.js）。
  // entries 走目录条目（宿主自己从 spec 剥包名，剥不出的当场返 unknown 且不发请求）；
  // packages 走裸包名数组。两者都空则返空表。
  // ⚠️ 读不到宿主版本时**整体不联网**，全部返 unknown —— 没有宿主版本，任何结论都是编的
  dshHostCompatCheck(opts?: { entries?: { name?: string; spec?: string; npm?: string }[]; packages?: string[]; registry?: string }): Promise<DshHostCompatCheckResult>
  // 当前宿主的 DSH 版本（与诊断卡同源）。空串 = 读不到，界面据此说「无法判定」而不是「兼容」
  dshHostVersion(): string
  // pnpm 失败的分类（纯函数，见 preload/lib/pnpm-compat.js）。
  // 把 pnpm 的报错原文 + 退出码翻译成 { code, retryable, reason, hint }；认不出时 code 为空串。
  // ⚠️ 归类**只用于解释与提示**，绝不用于自动改用户配置（尤其不放行 release-age 供应链策略）
  classifyPnpmFailure(text: string, exitCode?: number): { code: string; retryable: boolean; reason: string; hint: string }
  exportUsageCsv(days?: number): UsageCsvResult
  importUsageCsv(): UsageCsvImportResult
  // 按项清除本地数据：true 的项才会被清除。
  // bubble = 按压气泡「文案 + 配图」一起清（重置 config.bubble 并清 whale:bubbles），与 config 不互斥；
  // todo = 待办清单 + 专注记录一起清（whale:todo + whale:focus）
  clearAllData(opts?: { secrets?: boolean; config?: boolean; ledger?: boolean; window?: boolean; sounds?: boolean; skins?: boolean; bubbles?: boolean; bubble?: boolean; todo?: boolean }): ClearDataResult
  ensureWidget(): WidgetResult
  showWidget(): WidgetResult
  getWidgetError(): string | null
  hideWidget(): boolean
  // 把挂件位置复位到默认锚点（右下角、紧贴边缘）
  resetWidgetPosition(): WidgetResult
  copyText(text: string): boolean
  redirectHotKeySetting(cmdLabel?: string): boolean
  // 读取指令当前绑定的全局快捷键（uTools 8.0 起；未绑定或旧版本返回空串）
  getCmdHotKey(cmdLabel?: string): string
  isWidgetVisible(): boolean
  // 挂件计时运行态（落库态 ∪ 页面回推）：finished = 已到点未处理；occupy = 气泡占用者（''/timer/remind/drag/preview）
  getWidgetTimerState(): { running: boolean; paused: boolean; finished: boolean; active: boolean; occupy: string }
  onBubblePreviewReject(cb: (msg: string) => void): () => void // 订阅挂件页试播拒绝回执（真正放不出气泡的原因只有页面知道），返回退订
  // 预览类：看效果不落盘（ringPreview 亮 3/4 圈、themePreview 换主题色）；bubblePreview 试播泡泡队列
  bubblePreview(payload: { items: unknown[] }): { ok: boolean; error?: string }
  ringPreview(payload?: { ms?: number }): { ok: boolean; error?: string }
  themePreview(payload?: { theme?: string; ms?: number }): { ok: boolean; error?: string }
  // —— 待办清单 ——
  todoGet(): TodoState
  // 输入框 maxlength 与条数上限（来源 constants.js）
  todoLimits(): TodoLimits
  // 写操作统一回 { ok, todo, error? }：todo 是操作后的整份清单，失败时也回传供界面回填
  todoAdd(text: string): TodoMutateResult
  todoRename(id: string, text: string): TodoMutateResult
  todoSetDone(id: string, done: boolean): TodoMutateResult
  todoRemove(id: string): TodoMutateResult
  // 撤回最近一次 todoRemove：宿主只保留最近删除的一条内存快照（原位置 / 全部字段 / 是否专注目标）。过期后（又删了一条 / 插件重启）返回 ok:false，error 给用户看的说明
  todoUndoRemove(id: string): TodoMutateResult
  // 清掉全部已完成条目（专注目标若指向已完成条目会一并清空）
  todoClearDone(): TodoMutateResult
  // 设为 / 取消当前专注目标（id 传空串 = 直接取消）；start=true 时顺带让挂件按该条的 tm / mins 起计时
  todoFocus(id: string, start?: boolean): TodoMutateResult
  // 设置待办条目的预估番茄轮数（est）：0 = 未设置，1–99 有效。设置页入口 v1.15 已移除（保留接口与字段，旧脚本 / 备份仍可读写）
  todoSetEst(id: string, est: number): TodoMutateResult
  // 设置待办条目自己的计时方式与倒计时分钟数（挂件点「开始」按它启动）
  todoSetTimer(id: string, tm: 'down' | 'up' | '', mins: number): TodoMutateResult
  todoSetDue(id: string, remind: { remindOn: boolean; remindKind: 'once' | 'daily' | 'weekdays' | 'weekly'; remindAt: number; remindDow: number }): TodoMutateResult
  // —— 调试工具（config.debugTools 默认关；各入口在宿主侧还会再校验一次开关）——
  // 后两条会写：演练一次到点提醒（通知 + 气泡，不写幂等位）、注入旧数据（三类历史现场）
  debugFocusCheck(): { ok: boolean; error?: string; sessions: number; rounds: number; todayMs: number; total: number; streak: number; gate: boolean }
  debugTimerCheck(): { ok: boolean; error?: string; mode: string; running: boolean; paused: boolean; isBreak: boolean; remainMs: number; cycle: number }
  debugTodoDue(id: string): { ok: boolean; error?: string; id?: string; dueAt?: number }
  debugInjectLegacy(): { ok: boolean; error?: string; todoId?: string; ghostId?: string }
  // 专注统计：series 只覆盖最近 days 天（默认 7），total 与图上柱对得上
  focusStats(days?: number): FocusStatsResult
  // 最近 days 天（默认 7）的专注会话明细，按时间倒序
  focusSessions(days?: number): FocusSession[]
  // 订阅待办变更（挂件勾选 / 本页写操作都会触发），回调带整份清单；返回退订函数
  onTodoChange(cb: (todo: TodoState) => void): () => void
  // 订阅专注统计变更（无载荷，收到后按当前窗口重算）；返回退订函数
  onFocusChange(cb: () => void): () => void
  // 诊断日志（落盘于 %TEMP%\whale-debug.log，进程被 uTools 结束也不丢）
  getDebugLog(): DebugLogResult
  openLogFile(): { ok: boolean; path: string }
  // 打开**本插件自己的**目录：入参是枚举键，路径由宿主按 key 现算（渲染层传不了任意路径）
  openDir(key: 'skins' | 'sounds' | 'bubbles' | 'media' | 'cache' | 'log'): { ok: boolean; path: string }
  // 打开插件自己那份 dsh 的安装目录（无参）
  dshOpenHome(): { ok: boolean; path: string }
  // 素材落盘目录（形象 / 音效 / 气泡各一个）：设置页「资源」页展示位置并提供「打开」按钮。
  dataDirs(): { skins: string; sounds: string; bubbles: string; media: string }
  // DeepSeek Harness（dsh）：状态与 启动/重启/结束/更新/打开页面
  dshStatus(): DshStatus
  // 轻量进度（只回命令行与日志尾部，不探端口）。安装/更新这类长跑操作期间前端 1Hz 轮询它
  // 做进度回显 —— 复用 dshStatus() 会每秒起一个 netstat 子进程，代价与收益完全不成比例
  dshProgress(): DshProgress
  dshStart(): DshStatus
  dshStop(): DshStatus
  dshRestart(): DshStatus
  dshUpdate(): DshStatus
  // 打开 Web UI（用捕获到的带 token 地址），返回实际打开的地址，失败返回 ''
  dshOpenWeb(): string
  // 查询可用版本（结果在状态的 versions 字段里，稍后刷新状态可见）
  dshListVersions(): DshStatus
  // 取「实装版本 → 目标版本」区间的更新说明（区间聚合，见 preload/lib/dsh-notes.js）。
  // 结果不经返回值，而是随状态快照的 notes / notesBusy 字段异步回传
  dshLoadNotes(force?: boolean): unknown
  // 清空内存日志
  dshClearLog(): DshStatus
  // 删除插件目录里的那份 dsh
  dshRemovePlugin(): DshStatus
  // 清理 npx 缓存里含 dsh 的历史副本
  dshCleanNpxCache(): DshStatus
  // dsh profile 写锁的孤儿检测（只读，不清算）。profile 缺省时宿主按当前 profile 处理
  dshLockStale(opts?: { profile?: string }): DshLockStale
  // 清理孤儿写锁（用户确认后调用）。宿主会重新校验，非孤儿一律不删
  dshLockClear(opts?: { profile?: string }): DshLockClearResult
  // 选择 Node.js 安装目录（文件夹选择器，校验目录里有 node）
  dshPickNodeDir(): DshDirPickResult
  // —— GitHub 加速（hosts 方案，纯设置页功能） ——
  // 实际状态：读 hosts 文件现算（标记块存在 = 生效），不依赖配置里的开关意图。
  // 异步：宿主是同进程直调（非 IPC），读文件走异步 fs 以免阻塞渲染线程
  ghAccelStatus(): Promise<GhAccelStatus>
  // 最近一次 IP 获取的来源追踪（内存态）：每个域名最终 IP 从哪来（DoH/社区源表/当前表/快照/兜底）
  ghAccelTrace(): GhAccelTrace
  // 可选的社区源表清单（含默认顺序 / 当前生效顺序）：设置页「自定义源表优先级」按它渲染，
  // 前端不抄一份 URL，避免随版本漂移。
  // custom 是宿主校验后的自定义源（设置页贴的 URL 是否被接受以这份为准）、max 是数量上限
  ghAccelSources(): {
    all: Array<{ url: string; host: string; custom?: boolean }>
    order: string[]
    custom?: string[]
    max?: number
  }
  // 块之外已存在的目标域名条目（其它工具也写 hosts 时会覆盖本插件，提示先关掉对方）
  ghAccelScanConflicts(): Promise<GhAccelConflict[]>
  // 开启：refresh=true 时先静默刷新 GitHub520 并逐 IP 探测，只写当前网络可达的；
  // 全不可达时拒绝写入并返回 error。结果 ips = 实际写入的表（刷新后可能与传入不同）
  ghAccelEnable(ips?: Array<{ domain: string; ip: string }>, refresh?: boolean): Promise<GhAccelOpResult>
  ghAccelDisable(): Promise<GhAccelOpResult>
  // 一键刷新 IP 表（GitHub520 源）：current 传当前表，源里没有的域名沿用当前值，不会丢失
  ghAccelRefreshIps(current?: Array<{ domain: string; ip: string }>): Promise<GhAccelRefreshResult>
  // 校验 IP 表：逐条探测只给结论（不删表），删除由设置页确认后走 saveConfig
  ghAccelVerifyIps(ips?: Array<{ domain: string; ip: string }>): Promise<GhAccelVerifyResult>
  // GitHub 加速操作日志（内存态，最多 50 条，重开插件清空）
  ghAccelOpLogs(): GhAccelOpLog[]
  // 清空操作日志，cleared = 清掉的条数
  ghAccelClearOpLogs(): { cleared: number }
  // 连通性自检（HEAD https://github.com），开启前后各测一次做对比
  ghAccelProbe(): Promise<GhAccelProbeResult>
  // —— 节假日表（峰谷判定的法定节假日，手动联网更新） ——
  // 当前状态：是否已联网更新过 / 覆盖年份 / 拉取时间 / 各年份命中源
  holidayStatus(): HolidayStatus
  // 手动联网更新（当年 + 次年），只在用户点击时发起。失败不抛，返回 { ok:false, error }
  holidayUpdate(): Promise<HolidayUpdateResult>
  // 清除联网覆盖层，回到纯内置表
  holidayClear(): { ok: boolean }
  // —— 备份 / 恢复 ——
  // 导出备份（secrets=true 用 password 加密凭据；bubbles=true 把按压气泡配图 base64 内嵌进 JSON）
  backupExport(opts: { secrets?: boolean; bubbles?: boolean; password?: string }): BackupExportResult
  // 选择备份文件并解析预览（不写任何数据）
  backupPick(): BackupPreviewResult
  // 按勾选项恢复（同名覆盖）
  backupApply(opts: { config?: boolean; ledger?: boolean; window?: boolean; timer?: boolean; holidays?: boolean; bubbles?: boolean; todo?: boolean; focus?: boolean; secrets?: boolean; password?: string }): BackupApplyResult
  // 放弃本次选择
  backupCancel(): { ok: boolean }
  // —— 多厂商模型（余额 / 额度） ——
  // 列表（含内置 DeepSeek 那条）+ 当前主显示模型，供列表渲染
  getModels(): WhaleModelsResult
  // 厂商模板表（含数量上限），供「添加模型」时预填
  getModelTemplates(): WhaleModelTemplatesResult
  // 完整模型配置（含接口地址与字段路径），供行内编辑原样回填
  getModelsConfig(): WhaleModel[]
  // 新增 / 编辑：key 省略 = 不动密钥，空串 = 清空该模型密钥
  saveModel(model: Partial<WhaleModel>, key?: string): ModelSaveResult
  removeModel(id: string): { ok: boolean; error?: string }
  // 切换挂件主显示模型（不存在时宿主回退内置 DeepSeek）
  setMainModel(id: string): { ok: boolean; mainModelId?: string; error?: string }
  // 用给定条目直接验证（不落库）：key 省略时取该模型已保存的密钥
  testModel(model: Partial<WhaleModel>, key?: string): Promise<ModelBalanceResult>
  // 刷新余额/额度（ids 省略 = 全部；force=false 时跳过刚拉过的）
  // errors = 本轮查询失败的模型清单：宿主逐条查询，单条失败只记进该模型的 error、整批仍 resolve，
  // 所以「已刷新」不能只看没抛异常，还要看这份清单
  refreshModels(ids?: string[] | null, force?: boolean): Promise<{ ok: boolean; errors?: { id: string; name: string; error: string }[] }>
}

declare global {
  interface Window {
    services: WhaleServices
  }
}

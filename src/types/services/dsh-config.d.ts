// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// dsh 配置写入侧：patch 条目开关、快照备份、全量导出与一键隔离。
// 用户层 patch（$DSH_HOME/profiles/<p>/cordis.patch.yml）里的一个条目。
// ⚠️ 清单只来自**这一个文件**，不是 dump 出来的组装树 —— 后者里绝大多数条目这份文件改不动
export interface DshPatchItem {
  id: string
  disabled: boolean
  // 条目在文件里的行号（1 基），方便用户对照着打开文件看
  line: number
  // 条目下除 disabled 外还有内容（config 等）
  hasConfig: boolean
  // disabled 是 `!!js` 表达式而非字面量：状态由 dsh 在组合时求值，
  // 市场不会写字面量覆盖它（点了「启用」也可能不变化，界面据此解释）
  expression?: boolean
}

export interface DshPatchListResult {
  ok: boolean
  error?: string
  // patch 文件绝对路径与 profile：界面必须把「改的是哪个文件」说清楚
  file?: string
  profile?: string
  // 文件当前是否存在。false 是正常空态（这份 profile 还没写过 patch），不是错误
  exists?: boolean
  items?: DshPatchItem[]
}

// 切换一个条目的结果。
// ⚠️ needsRestart：V4 实测 patchReload 是**单向**的 —— 加 disabled 即时生效，
// **取消禁用不恢复**。所以「启用」后界面必须提示重启，不能谎称已生效
export interface DshPatchToggleResult {
  ok: boolean
  error?: string
  changed?: boolean
  // 'append' 新增条目 | 'update' 改已有条目的 disabled 行 | 'insert' 给已有条目补 disabled 行 | 'noop'
  action?: string
  id?: string
  disabled?: boolean
  // 本次改动前是否成功建了快照（建失败会中止写入，故写成功时必为 true）
  backedUp?: boolean
  snapshot?: string
  needsRestart?: boolean
  // 表达式段的启用被保留（市场不覆盖 `!!js`）：changed 可能为 false，或仅为清理字面量段
  expression?: boolean
  // 面向用户的说明（目前只在 expression 场景给出，界面应优先展示它）
  message?: string
}

// dsh 配置快照（E1 的 whale-dsh-backup/<时间戳>/）
export interface DshBackupSnapshot {
  dirName: string
  // ISO 时间串
  at: string
  profile: string
  // 'manual' / 'before-disable' / 'before-enable' …
  reason: string
  // 系统记的「这份快照是为哪个对象建的」（如包名 `dshmarket@1.65.1`）。空串 = 没记
  // ⚠️ 与 name 是两回事：name 是**用户**起的，note 是**系统**记的事实。两者都会显示
  note: string
  total: number
  // 建快照时真的存在、被备走的文件数（< total 说明有文件当时就不存在，属正常）
  present: number
  // 用户给的名字（E4）。空串 = 没名字
  name: string
  // 用户指认的「已知良好」回滚目标（E4）。列表里这类排最前，且**不会被自动轮转删掉**
  knownGood: boolean
  // 快照文件在磁盘上是否完好（sha256 校验通过）。false = 快照目录被删过/改过，还原必然失败
  intact: boolean
  // intact 的反面，给界面直接判 `v-if` 用（避免模板里写 !s.intact 时看反）
  damaged: boolean
}

export interface DshBackupListResult {
  ok: boolean
  error?: string
  // 快照根目录（$DSH_HOME/whale-dsh-backup）
  root?: string
  // **当前生效**的保留份数（读用户配置，E4 起可调），不是常量上限
  max?: number
  // 保留份数的可调范围（设置页输入框用）
  keepMin?: number
  keepMax?: number
  snapshots: DshBackupSnapshot[]
}

export interface DshBackupRestoreResult {
  ok: boolean
  error?: string
  dirName?: string
  // 被覆盖回去的文件（相对 $DSH_HOME）
  written?: string[]
  // 建快照时就不存在、故未还原的文件
  skipped?: string[]
  // 写文件中断时已**逆序回滚**掉的文件（失败态下有值；written 此时为 []，
  // 因为目录已回到「动手之前」，不存在「部分成功」这个状态）
  rolledBack?: string[]
}

export interface DshBackupCreateResult {
  ok: boolean
  error?: string
  dirName?: string
  at?: string
  profile?: string
  // 建快照时不存在、只记了 missing 的文件数
  missing?: number
  // 建快照时一并打上的名字 / 标记（E4）
  name?: string
  knownGood?: boolean
}

// E4：命名 / 打 known-good 标记（只改 meta.json，不碰快照内容）
export interface DshBackupMetaResult {
  ok: boolean
  error?: string
  dirName?: string
  name?: string
  knownGood?: boolean
}

// E4：按当前保留份数清理一次
export interface DshBackupPruneResult {
  ok: boolean
  error?: string
  keep?: number
  // 被删掉的快照目录名
  removed?: string[]
}

// ── dsh 全量导出（lib/dsh-export.js）──
// 没进包的一项及原因（凭据未勾选 / 读取失败 / 超限 / node_modules）
export interface DshExportSkipped {
  // 相对 $DSH_HOME 的路径
  rel: string
  why: string
}

export interface DshExportPreviewResult {
  ok: boolean
  error?: string
  // $DSH_HOME 实际解析到的绝对路径
  dshHome?: string
  // 会进包的条目数与原始总字节数
  entries?: number
  bytes?: number
  // 文件数超过 20 万上限（此时导出会被拒绝，界面要提前提示用户清理）
  truncated?: boolean
  // 没进包的条目数
  excluded?: number
  // 未勾选「包含凭据」时被排除的凭据文件（界面用它做警示文案）
  credFiles?: string[]
  skipped?: DshExportSkipped[]
  maxFileBytes?: number
  maxEntries?: number
  // 恒排除的目录名（.git / whale-dsh-backup 等）
  excludeDirs?: string[]
  // 3080 上有没有 dsh 在跑（异步探测回填）。**null = 探测失败/拿不到**，
  // 与「确实没在跑」是两回事：界面据此分别显示「可以放心导」与「无法确认」
  running?: DshExportRunning | null
}

// dsh 运行状态（导出前提示用）。判据全部来自 dsh.js 的 snapshot，本处只做搬运
export interface DshExportRunning {
  // 有 dsh 在跑（本插件启的 / 别的终端的，都算）
  running: boolean
  // 在跑的 dsh 的 pid，判不出来时为 0
  pid?: number
  name?: string
  // 3080 被**非 dsh** 程序占用时的进程名（性质与「dsh 在跑」不同，措辞要分开）
  other?: string
  // 是否本插件自己启的那份
  self?: boolean
}

export interface DshExportCreateResult {
  ok: boolean
  error?: string
  // 用户在保存对话框点了取消（此时不算失败，不给用户看报错）
  canceled?: boolean
  // 产出包的绝对路径（界面只念给用户看，不再回传给宿主：定位走 dshExportReveal() 无参）
  exportPath?: string
  at?: string
  // 包内条目数（含包内清单 whale-dsh-export.json）
  entries?: number
  // 包文件本身的字节数
  bytes?: number
  // 原始文件的总字节数（store 模式不压缩，所以与 bytes 接近）
  sourceBytes?: number
  // includeCred 是否带上了凭据文件
  includeCred?: boolean
  // 没进包的条目及原因 —— 界面必须展示，否则用户拿到一个「少了东西但看着正常」的包
  skipped?: DshExportSkipped[]
  skippedTotal?: number
  // 遍历与读取之间消失的文件数（dsh 在跑时会话文件会变，属正常竞态）
  missing?: number
}

// ── E3「我的一键隔离」 ──
// 候选项 = 用户层 patch 里的条目 ∪ dump 出来的组装树条目。
// source 决定免责文案：'patch' 是改自己那一行（最稳），'plugin' 是**新增**一条 patch
// —— V1 实测带 client 入口的插件（如 dsh-better-sidebar）这样禁用**无效**，界面须提示
export interface DshIsolateCandidate {
  id: string
  // 'patch' | 'plugin'
  source: string
  // 已在用户层 patch 里（source === 'patch'）
  inPatch: boolean
  // 当前状态，**三态**：true 已禁用 / false 启用中 / undefined 状态未知。
  // ⚠️ undefined 不是「启用」—— 它表示宿主没拿到该条目的 dump 状态（调用方漏传 disabledOf）。
  // 界面必须把 undefined 显示成「状态未知」，当成 false 会把已禁用的插件谎报成启用中
  disabled?: boolean
  // 条目在 patch 文件里的行号（1 基）；不在 patch 里时为 0
  line: number
  // 条目下除 disabled 外还有 config 等子块
  hasConfig: boolean
  // disabled 由 `!!js` 表达式决定（不是字面量）
  expression?: boolean
  // 'patched' | 'third' | 'core' —— 分组用的档位（见 dsh-isolate.tierOfBundle）。
  // 'patched' = 已在用户 patch 里 / 'third' = 第三方插件 / 'core' = dsh 官方框架节点。
  // ⚠️ 只用于界面分组与默认折叠，**不是**权限或安全边界
  tier: string
  // 归属包名（来自 dump 分节头）。core/third 的实际判据，界面可显示出来
  bundle?: string
}

export interface DshIsolateCandidatesResult {
  ok: boolean
  error?: string
  // patch 文件绝对路径与 profile：界面必须说清「改的是哪个文件」
  file?: string
  profile?: string
  // patch 文件当前是否存在。false 是正常空态（还没写过 patch），不是错误
  exists?: boolean
  // 组装树读不到时的降级原因。**非空不代表整体失败** ——
  // 此时 items 只含 patch 里的条目，隔离照样能做（与 D26 同一取舍）
  treeError?: string
  // 候选**不再截断**（早先截到 MAX_BATCH=100，导致第 101 条起勾都勾不到）。
  // MAX_BATCH 现在只约束「一次写入多少条」，见 dshIsolateApply
  items?: DshIsolateCandidate[]
}

// 一条将改动的行。⚠️ line 是**改动前**的行号（1 基），append 的为 0
export interface DshIsolatePlan {
  id: string
  // 'update' 改已有 disabled 行 | 'insert' 给已有条目补 disabled 行 | 'append' 新增条目 | 'noop' 已是禁用
  action: string
  line: number
  // 改动前该条目的 disabled 状态
  was: boolean
}

export interface DshIsolateApplyResult {
  ok: boolean
  error?: string
  dryRun?: boolean
  changed?: boolean
  file?: string
  profile?: string
  plans?: DshIsolatePlan[]
  // plans 里 action !== 'noop' 的条数：界面据此说「改了 N 条」而不是「N 条已隔离」
  changedCount?: number
  // 写前是否成功建了快照（建失败会中止写入，故写成功时必为 true）
  backedUp?: boolean
  snapshot?: string
  // 写入后回读校验未通过的 id（V2 的静默失效靠这一步暴露）
  mismatch?: string[]
  // V4：加 disabled 是单向热重载中会生效的那一半，故为 false
  needsRestart?: boolean
}

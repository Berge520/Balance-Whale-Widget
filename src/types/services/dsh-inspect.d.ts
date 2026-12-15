// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// dsh 只读观测：本地用量统计、只读诊断与配置转储。
// dsh 本地用量统计：读 $DSH_HOME（默认 ~/.dsh）下 dsh-usage 的按天账本与会话投影缓存，
// 纯本地读取，不需要 API Key。source 说明这份数字来自哪里：ledger=按天账本 / sessions=会话级聚合 / none=都没有
export interface DshUsageResult {
  ok: boolean
  error?: string
  home?: string
  source?: 'ledger' | 'sessions' | 'none'
  // 数据源为空时的提示（有数据时为空串）
  note?: string
  // 轮次计数单位：账本给的是 LLM 调用次数，会话缓存给的是对话轮次
  turnsLabel?: string
  // 会话投影缓存文件数 / 其中有实际用量的 / 本次重新解析的
  sessions?: number
  activeSessions?: number
  changed?: number
  todayTokens?: number
  monthTokens?: number
  totalTokens?: number
  inTokens?: number
  cachedTokens?: number
  outTokens?: number
  reasonTokens?: number
  turns?: number
  // 只汇总原始账目里可确认的成本；None/Unknown 和部分已计价不做成人民币零元。
  costToday?: number | null
  costMonth?: number | null
  costTotal?: number | null
  costCurrency?: string | null
  costStatus?: 'known' | 'partial' | 'unknown'
  costTodayStatus?: 'known' | 'partial' | 'unknown' | 'none'
  costMonthStatus?: 'known' | 'partial' | 'unknown' | 'none'
  // 近 31 天明细（索引 0 是今天），设置页按 7/14/30 档位取尾部
  days31?: { date: string; tokens: number; cost: number | null; costStatus?: 'known' | 'partial' | 'unknown' | 'none'; turns: number }[]
  byModel?: Record<string, { tokens: number; in: number; cached: number; out: number; reason: number; turns: number; cost: number | null; costStatus?: 'known' | 'partial' | 'unknown' }>
  // dsh-usage 抓到的官方余额快照（可能为空）
  balance?: { provider: string; currency: string; amount: number; at: number } | null
  spendWatch?: { accruedCny: number; since: number; lastBalanceCny: number } | null
}

// dsh 只读诊断里单条问题明细。level 与 severity 是两套东西：
// level 描述「这条明细有多严重」，severity 描述「这个检查项本身归哪一档」
export interface DshDiagnoseFinding {
  level: 'ok' | 'warn' | 'error'
  text: string
  // 给出下一步怎么办（诊断的价值在于说清「为什么」和「怎么办」）
  hint?: string
}

// 单个检查项的结果。threw 表示该项自身抛错（§3.2 约定 2：不影响其余项）
export interface DshDiagnoseItem {
  id: string
  title: string
  severity: 'critical' | 'warning' | 'ok'
  // 本期恒 false（只读诊断不做修复）
  fixable: boolean
  ok: boolean
  summary: string
  findings: DshDiagnoseFinding[]
  threw: boolean
}

// dsh 只读诊断结果。
// ⚠️ ok 只看「是否存在 error 级 finding」；C5 端口「无法判定」是 warning，
// 会让对应项显示 [!] 但不应让整轮 ok 变 false（D26）
export interface DshDiagnoseResult {
  ok: boolean
  at: number
  // 命中 60s TTL 缓存时为 true（设置页据此提示「这是旧结果」）
  cached: boolean
  pass: number
  bad: number
  results: DshDiagnoseItem[]
  // 整轮编排层失败时的原因（单项抛错不走这里）
  error?: string
  // 读环境失败 / 超时兜底时为 null，设置页要按「读不到」渲染而不是当「未安装」
  env: {
    // $DSH_HOME（默认 ~/.dsh），与 dsh 用量统计同口径
    home: string
    nodeVersion: string
    dshVersion: string
    dshSource: string
    profile: string
    installed: boolean
  } | null
}

// dsh 配置转储的一层（D1 五层分层可视化）。
// kind 的三种取值对应「这一层的来源」：
//   · base   —— bundle 内置（没被任何 patch 覆盖的包）
//   · bundle —— 包内另一份 patch（如 @deepseek-ai/dsh-web-app 覆盖 dsh-base）
//   · user   —— 用户层（profile / home 的 cordis.patch.yml），按**绝对路径**聚合
export interface DshDumpLayer {
  kind: 'base' | 'bundle' | 'user'
  // 界面显示名：包名，或用户层缩短后的来源名（如 profiles/web）
  name: string
  // 用户层为 cordis.patch.yml 绝对路径；包内层为包名；base 层为 ''
  source: string
  // 该层覆盖到的条目 id，**已去重**（dump 会把同一批条目在多个分节里重复列出）
  items: string[]
  // items 的条数
  itemCount: number
  // 界面直接渲染的预览：items 的前 40 个（避免一次渲染上百个 id）
  preview: string[]
  // dump 里该层的 id 出现次数是否多于去重后的条数（true 说明分节有重复列举）
  repeat: boolean
  // 该层涉及的 dump 分节数（一个包 patch 多个包就会有多个分节）
  sectionCount: number
  // 首次出现序号，用于稳定排序
  order: number
}

// dump 里一个条目的骨架。⚠️ 刻意不含 config 的**值**：可能含密钥，且体积大（§4.3 只解析到条目级）
export interface DshDumpEntry {
  id: string
  name: string
  // disabled 为 `!!js '...'` 这类运行期表达式时同样算 true（原样保留不求值，§4.3）
  disabled: boolean
  hasConfig: boolean
  // config 下的顶层字段名（最多 12 个），只留名字不留值
  configKeys: string[]
  // 归属包名（dump 分节头的第一个字段，如 `@deepseek-ai/dsh-base` / `dsh-mnemon`）。
  // dsh 一键隔离拿它分档（官方框架 vs 第三方插件）—— id 本身看不出归属
  bundle?: string
}

// 生效树 vs 默认树 diff（D2）。三个数组都截断到 200 条，总数在 *Total 里。
// added / removed 只给 id + name（没有对照物，比不出细节）；changed 带 before/after 两边骨架
export interface DshDumpDiff {
  changed: { id: string; name: string; before: DshDumpEntry; after: DshDumpEntry }[]
  added: { id: string; name: string }[]
  removed: { id: string; name: string }[]
  changedTotal: number
  addedTotal: number
  removedTotal: number
}

// dsh 配置转储结果（阶段二 D1 + D2）。
// ok:false 时只有 error，layers/entries/diff 均缺省
export interface DshDumpResult {
  ok: boolean
  at: number
  // 命中 60s TTL 缓存时为 true
  cached: boolean
  profile: string
  error?: string
  // dsh 根本没装到可用（全局与插件目录都没有）：界面要给「先装一次」的空态，
  // 而不是笼统的「读取失败」—— 两者要做的事完全不同
  notInstalled?: boolean
  // dump 里的分节数（0 表示输出没能解析出任何分节，通常是 dsh 报错而非配置为空）
  sections?: number
  layers?: DshDumpLayer[]
  entries?: DshDumpEntry[]
  // 一个分节都没解析出来（输出格式变了 / dsh 报错）。界面要提示「解析不了」而不是「配置为空」
  unparsed?: boolean
  // 默认树读取失败时为 null，原因在 diffError（分层可视化仍可用，属降级不属失败）
  diff?: DshDumpDiff | null
  diffError?: string
  // 生效树里的「挂载名」三源快照，供 verifyActivation 判「装了是否生效」。
  // ⚠️ 不能拿 entries 当已知清单：dump 的条目清单**不完整**（见 docs/spec/10-settings-dsh.md「C2 判据踩坑」），只能采信 dsh 自己说了什么
  bundles?: DshDumpBundles
  // dsh 输出里「跳过了某个 profile bundle」的声明（最有价值的一态，见 verifyActivation）。
  // ⚠️ 与 layers/entries 同源于同一次转储；缺失表示 dsh 没报跳过，不是「没解析」
  skipped?: DshDumpSkip[]
}

// 生效树的挂载名快照。三源并查，任一命中即算已装配（见 docs/spec/10-settings-dsh.md 的「三个互不相通的命名空间」表）
export interface DshDumpBundles {
  // 分节标题里的包名（如 dsh-better-sidebar，已剥 `patched by` 后缀、去 scope、小写）
  bundles: string[]
  // 条目 `name:` 字段的值（如 dshmarket，可能与分节标题不同）
  names: string[]
  // patch 的 `- id:`（组装树注册 id，如 better-sidebar）
  ids: string[]
  // 是否解析出了分节。false 时三个数组都不可信，调用方必须当 unknown 处理
  complete: boolean
}

// dsh 主动声明「跳过某个 profile bundle」的一条（输出形如
// `dsh: skipping profile bundle "dsh-find-plugin": Error: ...`）
export interface DshDumpSkip {
  name: string
  // dsh 给出的跳因原文（截到行尾）
  reason: string
  // 出现在输出的第几行（1 基），方便用户对照原始转储
  line: number
}

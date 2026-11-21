// 由 src/types/services.d.ts 按域拆出（docs/spec/13-evolution.md §13.5 第十五刀）；
// 设置页统一从 ../types/services 聚合入口导入，不要直接引用本文件。
// dsh 插件市场与宿主兼容性判定。
// ── dsh 插件市场（lib/dsh-market.js）──
// 目录来源实测 https://awesome-dsh-plugin.com/plugins.json（2026-09-23：4183 条）
export interface DshMarketPlugin {
  name: string
  owner: string
  url: string
  page: string
  category: string
  descZh: string
  descEn: string
  // ⚠️ 目录里这一项**可以是空串**（原始 JSON 里为 null，实测 4183 条里 2033 条即 48.6%）：
  // 这些条目**并非装不了**，只是 install spec 换了形态（见下面的 spec），仅用于展示与短名兜底比对
  npm: string
  version: string
  stars: number
  downloads: number
  install: string
  added: string
  screenshots: string[]
  // === 安装能力三件套（取代旧的 installable）===
  // 真正交给安装命令的 spec：裸包名 / `github:owner/repo` / `https://…/x.tgz`
  spec: string
  // 'npm' | 'github' | 'tarball' | ''（''=我们认不出的形态，界面不给按钮）
  specKind: string
  // github / tarball 靠 prepare 脚本在安装时构建，pnpm 默认拦一次；界面据此标「需构建」
  needsBuild: boolean
  // 宿主 normPlugin 由 spec 反推的仓库网页地址（「源码」按钮用；空串 = 无入口）
  sourceWeb: string
}

export interface DshMarketCatalogResult {
  ok: boolean
  error?: string
  // 'official' | 'mirror' | 'custom' | 'cache'
  from?: string
  // 命中内存缓存（60s TTL）或 304：内容与上次一致
  cached?: boolean
  // 命中了 dbStorage 里的离线副本（所有来源都挂）—— 此时 ok 仍为 true，
  // 但必须把 stale/staleReason 显示出来，不能让用户以为是刚抓的
  stale?: boolean
  staleReason?: string
  // 离线副本的落库时间（epoch ms）
  at?: number
  // 目录自称的更新日期（YYYY-MM-DD）
  updated?: string
  // 分类键 → 双语名（目录里给的 24 类，保留原顺序）
  categories?: Record<string, { en: string; zh: string }>
  plugins?: DshMarketPlugin[]
  count?: number
  // 这次竞速从发起到胜出者拿到完整目录花掉的毫秒数（界面显示「耗时 x.xxs」）
  tookMs?: number
  // 胜出来源的 registry 地址；只有 from==='mirror' 时非空，界面据此反查 label
  registry?: string
  // 逐条链路的失败原因（ok:false 时给出，便于用户判断是网络还是来源挂了）
  failures?: string[]
}

// 一次目录来源测速的结果。只打 registry 的元数据（不下载 tarball），故比抓目录快得多
export interface DshMarketPingEntry {
  id: string
  url: string
  label: string
  // 元数据往返耗时（ms）；ok 为 false 时无意义
  ms: number
  ok: boolean
  error?: string
  // 该源当前发布的目录包版本号（能顺手证明它是不是活的）
  version?: string
}

// 一个包在 profile 里的状态。两个来源说的是两件事，界面要分开显示
export interface DshMarketInstalledEntry {
  // npm 层面装没装（profile/package.json 的 dependencies）
  inDeps: boolean
  depVersion: string
  // dsh 层面有没有 patch 条目 / 是否被禁用
  inPatch: boolean
  disabled: boolean
}

export interface DshMarketStatusResult {
  ok: boolean
  error?: string
  profile: string
  // profile/package.json 与 patch 文件的绝对路径（界面说清「装到哪儿、改的是哪个文件」）
  file: string
  patchFile: string
  // 键是用户实际写的那个名字（可能是去掉 scope 的短名），界面用包名去对
  installed: Record<string, DshMarketInstalledEntry>
  count: number
}

// 「装了是否真的生效」的判定结论（preload/lib/dsh-dump.js 的 verifyActivation）。
// 五态语义见 DshMarketInstallResult.activation 处的注释
export interface DshMarketActivation {
  state: 'active' | 'skipped' | 'pending' | 'shadowed' | 'unknown'
  // 归一化后的包名（去 scope、小写）；来源没有 npm 名时为空串
  pkg: string
  // 补充说明：skipped 为 dsh 给出的跳因、pending/unknown 为原因、active/shadowed 为空
  reason: string
}

export interface DshMarketInstallResult {
  ok: boolean
  error?: string
  dryRun?: boolean
  changed?: boolean
  // 实际交给安装命令的 spec（github / tarball 条目只有它，没有 npm 名）
  spec?: string
  npm?: string
  name?: string
  version?: string
  profile?: string
  // 'install' | 'update' | 'already'
  action?: string
  message?: string
  snapshot?: string
  // 更新时的「更新前声明版本 → 更新后实装版本」中的前一端。
  // ⚠️ 2026-09-25 起**精确安装（exact）也回这个字段** —— 它同样是「按版本重装」，
  //    结果卡要画 `1.62.0 → 1.65.1`，且这个值取自实装版本回读，比目录版本可信
  from?: string
  // 目录条目给的版本（dryRun 按 `to` 回传，前端存进 plan、真写时再带回）。
  // ⚠️ 被供应链策略挡下时靠它拼出可照抄的白名单行；缺了就只能写「目标版本」
  to?: string
  // github / tarball 靠 prepare 脚本构建；pnpm 会拦一次，界面据此提示「若加载失败按引导再来」
  needsBuild?: boolean
  // 失败时的 pnpm 构建拦截引导（只有 needsBuild 且输出里含 allowBuilds 才有）。
  // key 带 commit hash —— 安装前拿不到，所以这类条目注定先失败一次
  allowBuilds?: { key: string; file: string } | null
  // 装完必须 dsh 重新加载才生效 —— 界面提示 + 手动「重启 dsh」按钮，宿主不自动重启
  needsRestart?: boolean
  // 更新时「pnpm 报成功但实装版本没变」（多为 profile 的供应链策略拦截）。
  // 这时 ok:false —— 不能让界面显示「已更新 v1.48.0 → v1.48.0」这种假成功
  blocked?: boolean
  // 更新时「pnpm 报成功、版本确实变了但变得**更低**」（镜像滞后 / registry 把 @latest
  // 解析成旧版本），与 blocked 是相反方向的两个静默失败。同样 ok:false，且建议回滚
  downgraded?: boolean
  // 被挡时给出该改哪个文件的哪个键（pnpm-workspace.yaml 的 minimumReleaseAgeExclude）
  policyFile?: string
  policyKey?: string
  // 「版本没动」到底是为什么挡的：'release-age' = 目标版本太新、还没满最小发布年龄；
  // 'allowlist' = 白名单没放行这一条；'unknown' = 输出里找不到可识别的线索。
  // 只有 release-age 才该劝用户「等它满期」—— 劝错了会让用户去改一个根本不起作用的配置
  staleReason?: 'release-age' | 'allowlist' | 'unknown'
  // 同一件事能不能靠「原样重试」解决。age 类要等时间；白名单类要改配置；构建类要先放行脚本。
  // 界面据此决定是给「重试」按钮还是给「去改配置」引导，避免让用户白点
  retryable?: boolean
  // pnpm 失败的分类码（见 preload/lib/pnpm-compat.js），认不出时为空串。
  // ⚠️ 与 staleReason 不是一回事：那条说的是「退出码 0 但版本没动」，这条说的是「进程真的失败了」。
  //    界面可据此把「安装失败（退出码 1）」翻译成具体原因（网络抖动 / 锁被占 / 太新被拦…）
  failureCode?: string
  // 这次失败之前**已经按分类自动重试过一次**（只发生在网络抖动 / 超时 / 补 -w 的 root-add）。
  // 界面据此在结果卡上说明「已自动重试一次」，免得用户以为宿主什么都没做
  autoRetried?: boolean
  // 「pnpm 报告成功，但实装版本**低于**目标」（RESOLVED_VERSION_MISMATCH 语义）。
  // ⚠️ 高于目标**不算** mismatch —— 镜像抢先发版是好结果，别报成失败
  mismatch?: boolean
  // mismatch 时的目标版本（拼文案用），与 to 同源
  expected?: string
  // 原生命令输出的**尾部**若干行（pnpm 的关键报错在尾部，头部多是进度条噪音）
  tail?: string
  // 该插件声明的 DSH 版本范围容不下**当前宿主**（确证不兼容，dryRun 阶段就拦下，ok:false）。
  // ⚠️ 只拦确证的 incompatible —— unknown（没声明 / manifest 拉不到）照常放行，
  //    否则目录里近半没有 DSH 声明的条目会被整体拦死
  // ⚠️ 带 force 时**照样回 true**（结论没变，只是不再作为拦路依据）——
  //    界面靠它把单据卡切成「你正在强行装…」的措辞
  hostIncompatible?: boolean
  // 这次判定是在 force 放行下做的（用户在界面上看过后果、明确选择强装）。
  // 用来把「宿主拦下了」与「宿主拦了但被用户放行」这两种完全不同的态分开
  hostForced?: boolean
  // 兼容性判定的完整结论（dryRun 回传，供列表/详情显示「要求 DSH x ∩ y，当前 z」）
  hostCompat?: DshHostCompatVerdict
  // 「装上了」≠「真的生效」：装完后拿生效树核对一次（见 preload/lib/dsh-dump.js 的 verifyActivation）。
  // ⚠️ dependencies 里的 npm 包名、profile bundles 的挂载名、patch 的 `- id:` 是**三个互不相通的
  //    命名空间**（docs/spec/10-settings-dsh.md 的「三个互不相通的命名空间」表），只对包名比对会漏；故三源并查。
  // state 五态互斥，界面按顺序读，不要合并：
  //   · active   —— 生效树里认得它，本次安装确实进入了组装树
  //   · skipped  —— dsh 自己声明跳过了它（如 peerDependencies 不兼容），最有价值的一态
  //   · pending  —— 转储早于本次安装（陈旧），重启 dsh 后才会生效
  //   · shadowed —— 转储是新的、树里却没有：真的没被装配
  //   · unknown  —— 读不到判据（转储失败 / 解析不出分节 / 该来源没有 npm 名）。
  //                ⚠️ 读不到**必须**是 unknown，绝不能降级成 shadowed —— 那等于凭空断言「装失败」
  activation?: DshMarketActivation
}

// 一个插件与当前宿主 DSH 的兼容性结论（三态，见 preload/lib/dsh-host-compat.js）
export interface DshHostCompatVerdict {
  // 'compatible' = 全部声明都容得下当前宿主；'incompatible' = 有任一条确证容不下；
  // 'unknown' = 判不了（没声明 / manifest 拉不到 / 一条都解析不出）
  status: 'compatible' | 'incompatible' | 'unknown' | string
  // 'peer' = 按 peer/engines 声明判出来的；'no-host-version' = 读不到宿主版本；
  // 'undeclared' = 插件没声明 DSH 要求；'unavailable' = manifest 拿不到
  reason: string
  // 声明原文（多条用 ∩ 连，表明是合取）
  requirement: string
  // 判定时用的宿主版本
  host?: string
  // 从目录条目的 spec 剥出的裸 npm 包名（判不了时为空串）
  package?: string
}

export interface DshHostCompatCheckResult {
  ok: boolean
  // 当前宿主 DSH 版本；空串表示读不到（此时整体短路、未发任何请求）
  host: string
  // 键是目录条目的 name（与界面列表的 key 一致），值是判定结论
  results: Record<string, DshHostCompatVerdict>
}

export interface DshMarketUninstallResult {
  ok: boolean
  error?: string
  dryRun?: boolean
  changed?: boolean
  npm?: string
  name?: string
  // true = 已连带删除磁盘包（npm uninstall）；false = 只写 disabled: true 禁用
  remove?: boolean
  // 实际写进 patch 的条目 id（可能是短名）
  id?: string
  profile?: string
  action?: string
  message?: string
  snapshot?: string
  needsRestart?: boolean
  // 卸载（remove: true）成功后顺带清理的 patch 残留条目结论。
  // ⚠️ 清理失败**不代表卸载失败** —— 包确实卸掉了，回滚只会让用户把刚删的插件装回来，
  //    所以失败只在这里如实回报（ok:false + error），由界面提示「可手动清理」。
  patchCleanup?: DshMarketPatchCleanup
}

export interface DshMarketPatchCleanup {
  ok: boolean
  // 删掉的条目段数（同 id 多段时算多段）
  removed: number
  // 本次尝试清理的条目 id
  ids: string[]
  error?: string
}

// 一条「已装 vs 目录」的版本比对结果。
// ⚠️ installed 是 node_modules 里读到的**实装版本**（裸 `0.5.11`），不是 package.json 里的
//    声明范围；后者放在 range 字段。口径：实装版本 < 目录版本 → 有更新。
export interface DshMarketUpdateEntry {
  spec: string
  npm: string
  name: string
  // 实装版本（node_modules/<name>/package.json 的 version）。读不到时为空字符串 ——
  // 此时若 range 有值，state 是按声明范围退回来的判定结果
  installed: string
  // profile/package.json 里写的声明范围（`^0.5.11` / `0.19.1`），仅作展示与退回判定用
  range: string
  latest: string
  // 'update' = 实装版本低于目录版本（退回判定时：目录版本超出声明范围）；
  // 'current' = 实装版本已不低（退回时：目录版本落在声明范围内）；
  // 'unknown' = 目录没给 version（github/tgz 来源）或已装侧两边都拿不到，比不了
  state: 'update' | 'current' | 'unknown'
  // 判定依据：'realized' = 比实装版本；'range' = 退回比声明范围；'none' = 无法比对
  basis: 'realized' | 'range' | 'none'
  // true = 它比目录版本旧，但只是 profile 里的**普通依赖**（不是 bundle）——
  // 市场的更新通道装不了它，所以宿主把 state 打回 'current'（不报可更新），
  // 同时保留 latest / installed 供界面说明「有新版本，但市场更新不了」。
  // （对齐上游 dsh-market #793；三条证据任一成立即算插件，不确定一律算插件）
  notAPlugin?: boolean
}

export interface DshMarketCheckUpdatesResult {
  ok: boolean
  error?: string
  profile: string
  // 只含**已装**的条目（未装的不参与「有没有新版」）
  entries: DshMarketUpdateEntry[]
  updates: number
  unknown: number
  // 有新版但只是普通依赖（不是插件）的条数 —— 它们**不计入 updates**，见 DshMarketUpdateEntry.notAPlugin
  notAPlugin?: number
  checked: number
}

// 回源 registry 查到的「官方最新版」结论（**会联网**，纯手动触发）。
// ⚠️ 与 DshMarketUpdateEntry.latest 的区别：那个是**目录快照**里的 version（可能已落后），
//    这个是 registry 上当前的真实 latest。两者不一致 = 目录快照滞后。
export interface DshMarketRegistryLatestEntry {
  // 查询用的裸 npm 包名
  pkg: string
  // registry 上的 latest 版本；拉失败时为空串（看 error）
  version: string
  // 拉失败的原因（网络 / 404）；成功时为空串
  error: string
  // true = 命中宿主内存缓存（5 分钟 TTL），本次没出站
  cached: boolean
}

export interface DshMarketRegistryLatestResult {
  ok: boolean
  // 本次查询实际使用的 registry 地址
  registry: string
  // 键是调用方传的 key（界面用目录条目的 spec）
  results: Record<string, DshMarketRegistryLatestEntry>
}

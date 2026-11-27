// dsh 插件市场（P2 第二刀第八域）。从 ../useDsh.ts 原样搬出，实现逐字未改（仅整体缩进两格）。
// 范围：目录加载 / 搜索筛选分页 / 镜像测速 / 回源 registry 查「官方最新版」/ C 层当前页自动标兼容性 /
// 三段式写入（预览 dryRun → 确认 → 真正执行）/ 安装卸载进度回显。
// 依赖全部由调用方注入（services / cfg / useFlash / dshPatchProfile / dshBackupRefresh / dshApply /
// laterStatus / dshStatus / dsh 快照），本模块不反向 require 任何已拆域，也不引 useDsh 以免成环。
// ⚠️ dshPatchProfile / dshBackupRefresh 来自 E2 插件开关域（useDshPatchBackup），这里只接注入值。
// ⚠️ 宿主兼容 B 层的 9 个名字从 useDshHostCompat 注入 —— B 层 Map 全应用只此一份（C 层当前页自动标
//    兼容性写的也是它），这里绝不能自己再调一次 useDshHostCompat，否则结论与展示会脱钩。
// ⚠️ 进度回显的 interval 归本域：onUnmounted 里自己停表（原来挂在主文件的公共收尾上）。
import { computed, onUnmounted, reactive, ref, watch } from 'vue'
import type {
  DshMarketCatalogResult,
  DshMarketInstalledEntry,
  DshMarketPingEntry,
  DshMarketPlugin,
  DshMarketStatusResult,
  DshMarketUpdateEntry,
} from '../../types/services'
import { type Flash } from '../useFlash'
import { type ServicesDshView } from '../../types/services-domain'
// 「官方最新版」子域（查 registry / 滞后判据 / 分页结论清理）与两域共用的版本比较
import { useDshMarketLatest } from './useDshMarketLatest'
// 安装/卸载进行中的进度回显（计时 + npm 输出尾巴 + 阶段旁白），自带计时器与 DOM 引用
import { useDshMarketProgress } from './useDshMarketProgress'
// 已装包一族（已装判定三把 / 清单 / 摘要 / 「目录里没有」说明 / 折叠），第十一批
import { useDshMarketInstalled } from './useDshMarketInstalled'
// 列表视图（筛选 / 排序 / 分类 chip / 更新判定与文案 / 分页），第十三批
import { useDshMarketList } from './useDshMarketList'
// 三段式动作与回执（预览 → 确认 → 真写 + 回执文案 + 强制安装 / 重试），第十二批
import { useDshMarketOps } from './useDshMarketOps'
import { cmpVerText } from './useDshUtils'

export function useDshMarket(opts: {
  services: { dsh: ServicesDshView }
  cfg: any
  useFlash: () => Flash
  devStatsLoaded: Record<string, number>
  // 以下由 ../useDsh.ts 注入：跨域读值 / 主控动作 / B 层兼容结论，本模块不持有
  dshPatchProfile: string
  dshBackupRefresh: () => void
  dshApply: (s: any) => void
  laterStatus: (fn: () => void, ms: number) => void
  dshStatus: (deep?: boolean) => void
  dsh: { lastCmd: string; log: string }
  dshMarketCompat: any
  dshMarketHostVersion: any
  dshMarketCompatable: any
  dshMarketCompatOf: any
  dshMarketCompatTagText: any
  dshMarketCompatTip: any
  dshMarketCompatClass: any
  dshMarketCompatChecking: any
  dshMarketCheckCompat: any
}) {
  const {
    services, cfg, useFlash, devStatsLoaded, dshPatchProfile, dshBackupRefresh, dshApply, laterStatus, dshStatus, dsh,
    dshMarketCompat, dshMarketHostVersion, dshMarketCompatable, dshMarketCompatOf, dshMarketCompatTagText,
    dshMarketCompatTip, dshMarketCompatClass, dshMarketCompatChecking, dshMarketCheckCompat,
  } = opts

  // ⚠️ 进度回显的 interval 归本域；原来挂在主文件的公共 onUnmounted 上，搬走后由本域自己收
  onUnmounted(() => {
    dshMarketTickStop()
  })

  // ── dsh 插件市场 ──
  //
  // 与其余 7 张 dev 卡的**唯一不同点：这张卡会联网**。其余卡都在 hint 里写明「不发网络请求」，
  // 所以这里反过来必须显式声明「本卡会联网」—— 不能靠用户自己猜。
  //
  // 三段式（预览 → 确认 → 写入）与 dshIsolate 同构，但**不共用** flash/busy/plan：
  // 两张卡操作的不是同一批对象（那边是 patch 条目 id，这边是 npm 包名），
  // 共用会让「插件开关」卡显示「正在安装 xxx」这种不成立的话。
  const dshMarketFlash: Flash = useFlash()
  // 目录：DshMarketCatalogResult | null；installed：DshMarketStatusResult | null
  const dshMarket = ref<DshMarketCatalogResult | null>(null)
  const dshMarketStatus = ref<DshMarketStatusResult | null>(null)
  const dshMarketBusy = ref(false)
  // 已装状态与目录是两个独立的只读请求（前者不联网、可单独刷新），所以各自一个 busy
  const dshMarketStatusBusy = ref(false)
  // 目录没来时只显示空态提示，不来一大片骨架
  const dshMarketLoaded = ref(false)
  // 「准备浏览」的显式动作：只有点过它（加载目录 / 强制重抓 / 改来源 / 用最快的）才解锁浏览区。
  // ⚠️ 为什么要有这层 gate：本卡展开只读本地、不联网，但一旦浏览区渲染出来，
  // 里面的来源单选、测速、已装状态就会跟着跑（改来源会触发 dshMarketLoad）。
  // 用一个显式开关把「打开卡片」与「进入市场」分开，保证**展开卡片本身零网络请求**。
  const dshMarketRevealed = ref(false)
  const dshMarketFolds = reactive({ help: false, filters: false, source: false, install: false })
  // 安装/卸载的待确认计划：非空即处于「待确认」态（三段式的第二步）
  const dshMarketPlan = ref<{ action: 'install' | 'uninstall' | 'remove' | 'update'; npm: string; name: string; message: string; id?: string; needsBuild?: boolean; spec?: string; version?: string; exact?: boolean; targetVersion?: string; npmName?: string; depVersion?: string; hostIncompatible?: boolean; hostForced?: boolean } | null>(null)
  // 行级操作中的包名（避免同一行被连点两次）
  const dshMarketPending = ref('')
  // ── 安装/卸载进行中的进度反馈（拆到 useDshMarketProgress，2026-11-20） ──
  // ⚠️ 为什么需要它：`dshMarketConfirm` 要等 npm 退出才 resolve，而 github / tarball 来源的条目
  //    靠 prepare 脚本在安装时构建（clone + 装依赖 + 构建），动辄几分钟。此前界面上只有一个
  //    按钮文案「写入中…」，用户看到的是一动不动的一行字，既不知道在装、也不知道进行到哪。
  //    这里把「耗时计时 + npm 实时输出」回显出来，让等待可见。
  //
  // ⚠️ npm 输出**不需要新开通道**：runNpm 里 bindOutput 已经把 stdout/stderr 都 pushLog 进
  //    state.log，而 dshStatus() 的 snapshot 会带上它（`log` 字段）。所以这里只需在 busy 期间
  //    起一个更快的轮询读回来即可 —— 不动宿主 IPC 签名，也不违背「零依赖 / 最小改动」。
  //
  // ⚠️ 注入的 `dsh` 与父域是**同一个对象**：子域往里写 lastCmd / log，等于顺手喂了「运行详情」卡
  //    （那张卡读的就是这份快照），所以这里只传引用、不复制。
  const dshMarketProgress = useDshMarketProgress({
    services,
    dsh,
    plan: () => dshMarketPlan.value,
  })
  // 只解构本文件体内真要调的两个动作；其余只读值（计时 / 日志尾巴 / DOM 引用 / 文案函数）
  // 本文件不引用，一律由下面 return 的 ...dshMarketProgress 过桥
  const { dshMarketTickStart, dshMarketTickStop } = dshMarketProgress
  // pnpm 构建拦截的引导信息：github / tarball 来源靠 prepare 脚本构建，pnpm 默认拦截，
  // 失败时 dsh 会给出那把带 commit hash 的 allowBuilds key。这里存下来让用户照着写一遍再重试
  const dshMarketAllowBuilds = ref<{ spec: string; name: string; key: string; file: string } | null>(null)
  // 「值得原样再试一次」的失败（P3）。宿主按 pnpm 输出分类后回传 retryable，只有三类**瞬时**成因
  // 才为真：网络抖动 / 拉取超时 / workspace 存在时的 root-add。落成独立 ref 而不是复用 allowBuilds：
  // 两者的出路**相反** —— allowBuilds 要用户去改配置再点，retryable 是「什么都不用改，再点一次」，
  // 混在一起会出现「既让你重试又让你改白名单」的自相矛盾指引。
  // ⚠️ 只存「提示态」，不存命令本身：重试必须**重跑 dryRun**（见 dshMarketRetryNow），
  //    不能拿旧 plan 直接 confirm —— 失败可能已改盘（如 root-add 被 pnpm 部分写盘），旧单据会过期。
  const dshMarketRetry = ref<{ name: string; code: string } | null>(null)

  // 更新检查结果：键是 spec（目录条目的 install spec，全目录唯一），值是判定结果。
  // ⚠️ 为什么按 spec 而不是 npm 名做键：目录近半数条目 npm 为 null，只有 spec 一定存在；
  //    而且宿主 marketCheckUpdates 也是按条目遍历的，spec 天然一一对应。
  // 空 Map = 还没查过（此时卡片不显示任何「可更新」标记，而**不是**显示成「已是最新」）
  const dshMarketUpdates = ref<Map<string, DshMarketUpdateEntry>>(new Map())
  const dshMarketUpdateBusy = ref(false)

  // ── 回源 registry 查「官方最新版」（**卡片顶部一个按钮，纯手动，会联网**）──
  //
  // ⚠️ 为什么需要它：目录（dsh-plugin-catalog / 官方 plugins.json）是**每日快照**。实测
  //    2026-09-25：目录停在 2026.924.4355（9/24），dshmarket 那条写着 1.61.0，而 registry 上
  //    早已是 1.65.1 —— 界面上「可更新」的判断全部基于目录，于是「目录说已是目录最新版」
  //    并不等于「你已是最新版」。要确证只能问 registry。
  // ⚠️ 但**不进自动链路**：自动查就是一开卡片打几十上百个请求（与「刷新目录默认零网络」
  //    同一考量）。所以做成一个按钮，用户点了才查。
  // ⚠️ 查询范围 = **当前分页展示的条目**（用户选的「当前列表」口径）：一页 80 条封顶，
  //    翻页后由 watch 清掉旧结论，避免「查了第 1 页、翻到第 3 页却看到第 1 页的数」。
  // ── 回源 registry 查「官方最新版」（拆到 useDshMarketLatest，2026-11-20） ──
  // 结论按 spec 存（与 dshMarketUpdates / dshMarketCompat 同口径）。
  // 这一段自带独立状态（结论 Map / busy / 本轮时间与失败数）与三处判据（能查 / 基准版本 / 滞后），
  // 只与本域共享「当前分页」「实装版本」与消息槽，故拆成子 hook；键名不变，这里直接平铺。
  // 只解构本文件体内真要用到的名字；其余（dshMarketLatest / dshMarketLatestable / dshMarketLatestBusy /
  // dshMarketExactable / dshMarketCheckLatestPage / dshMarketLatestSummary）全体不在此引用，
  // 单独解构会被 no-unused-vars 拦，统一由下方 return 的 ...dshMarketLatestDomain 过桥转出
  // ⚠️ pageList / updateOf 传 getter：列表视图子域在下面才构造（第十三批），直接传值会 TDZ
  const dshMarketLatestDomain = useDshMarketLatest({
    services,
    flash: dshMarketFlash,
    pageList: () => dshMarketPageList.value,
    updateOf: (p: DshMarketPlugin) => dshMarketUpdateOf(p),
  })
  const {
    dshMarketLatestOf, dshMarketBaseVer, dshMarketLatestStale, dshMarketLatestTargets,
  } = dshMarketLatestDomain
  // 本轮里「官方版本 > 基准版本」的条目 —— 顶部汇总区逐个列出。
  // 基准见 dshMarketBaseVer（实装优先），故文案说的是「已装 vX → 官方 vY」而不是目录版本
  // ⚠️ 汇总区也要排除纯依赖（notAPlugin）：那套「已装 → 官方」+「装这一版」按钮同样是为
  //    「更新插件」服务的，而市场更新通道装不了纯依赖 —— 留在汇总区等于给用户一个必然失败的入口
  const dshMarketLatestStales = computed(() => dshMarketLatestTargets.value.filter((p) => dshMarketLatestStale(p) && !dshMarketPlainDep(p)))

  // 某一行的「官方最新 vX」短文案（在顶部汇总区里用）
  function dshMarketLatestText(p: DshMarketPlugin): string {
    const v = dshMarketLatestOf(p)
    if (!v) return ''
    if (v.error || !v.version) return '未查到'
    return 'v' + v.version
  }
  // 卡片行内也要能看出「官方有新版本」—— 这套结论原先只在列表**上方**的汇总区
  // （.mkt-latest-list）成立，卡片里只写目录版本的 `vA → vB`，两处口径不同：
  // 汇总区比的是**官方 registry**（dshMarketLatestStale），卡片比的是**目录快照**
  // （dshMarketUpdateOf），于是同一插件会出现「上面说能升到 0.4.3、卡片里只在 0.4.2→0.4.3 间打转」，
  // 用户得在两屏之间来回对。这里把汇总区那条「已装 vX → 官方 vY」的话术复用到卡片上，
  // 有官方滞后结论时优先说它（那才是用户真正想点的升级目标）。
  // ⚠️ 纯依赖（notAPlugin）整行不出：徽章与版本行必须同进同退，否则会出现
  //    「可更新的标没了、版本箭头还留着」的不一致，用户照样会去点那行
  function dshMarketOfficialText(p: DshMarketPlugin): string {
    if (dshMarketPlainDep(p)) return ''
    if (!dshMarketLatestStale(p)) return ''
    const v = dshMarketLatestOf(p)
    const reg = String(v?.version || '')
    if (!reg) return ''
    const base = dshMarketBaseVer(p)
    return base ? '已装 v' + base + ' → 官方 v' + reg : '官方 v' + reg
  }
  // 汇总区某一条的完整说明（title）
  function dshMarketLatestTip(p: DshMarketPlugin): string {
    const v = dshMarketLatestOf(p)
    if (!v) return ''
    if (v.error) return '从 npm registry 拉该包最新版本失败：' + v.error + ' —— 不代表已是最新版'
    const reg = String(v.version || '')
    const up = dshMarketUpdateOf(p)
    const realized = String(up?.installed || '')
    const cat = String(up?.latest || '')
    const base = 'npm registry 上的最新版本是 v' + reg
      + (v.cached ? '（5 分钟内查过，直接用的缓存）' : '')
    // 基准是「实装版本优先」，与 dshMarketBaseVer 同口径；有实装就只说实装，别拿更旧的目录版本搅混
    const mine = realized || cat
    if (!mine) return base
    if (cmpVerText(reg, mine) > 0) {
      return base + '，而你机器上是 v' + mine
        + (realized ? '（实装）' : '（目录记录）')
        + ' —— 目录（dsh-plugin-catalog）是每日快照，会落后于实际发版。'
        + '此时以 registry 的 v' + reg + ' 为准'
    }
    return base + '，与你机器上的 v' + mine + ' 一致'
  }

  // 镜像源测速结果（按延迟升序，失败的排最后）。空数组 = 还没测过
  const dshMarketPing = ref<DshMarketPingEntry[]>([])
  const dshMarketPingBusy = ref(false)
  // 按 registry URL 取测速结果（源列表不长，线性找足够；模板里别写重复的 find 链）
  function dshMarketPingOf(url: string) {
    return dshMarketPing.value.find((x) => x.url === url)
  }

  // 每条的已装状态，按**目录 spec** 索引。
  // ⚠️ 为什么用 spec 当键而**不是**数组下标（2026-09-25 修，用户报「切到「范围=已装」后
  //    卡片只剩「安装」按钮」）：这里原先返回的是 `(DshMarketInstalledEntry|null)[]`，
  //    与 `dshMarket.value.plugins` **下标对齐**，模板里按 `(p, pi)` 的 `pi` 去取。
  //    但模板遍历的是 `dshMarketPageList` —— 它是 `dshMarketList`（**筛选 + 排序**后）再切片。
  //    两套下标只有在「不筛不排」时才碰巧一致：一旦筛选，`pi` 是筛选后列表的位置，
  //    却被拿去索引原始目录数组，取到的是**另一条插件的已装状态**。
  //    「范围=已装」把 4311 条筛成 5 条，`pi` 变成 0..4，于是拿原始目录第 0..4 条
  //    （排序最前的那几条，恰好都没装）去判 → 卡片上的「已装」徽章错乱、按钮整块消失。
  //    spec 是条目的稳定身份（`dshMarketUpdateOf` 也是按 spec 存的，同一套道理），
  //    换成它之后下标错位这类问题从根上不可能再出现。
  // ⚠️ 别在模板里直接调 dshMarketHitOf：单个条目的模板要读它 7 次（已装 / 已禁用 / 未写 patch /
  // 按钮 disabled…），一次列表在屏上就上百条 → 几千次调用，而每次都要重建候选名数组 +
  // 对 package.json 的全部键做二次遍历。实测单次约 60ms，乘上渲染趟数就是明显的卡顿。
  const dshMarketHitMap = computed(() => {
    const arr = dshMarket.value?.plugins || []
    const out = new Map<string, DshMarketInstalledEntry>()
    for (const p of arr) {
      const hit = dshMarketHitOf(p)
      if (hit && p.spec) out.set(String(p.spec), hit)
    }
    return out
  })
  function dshMarketHitAt(p: DshMarketPlugin): DshMarketInstalledEntry | null {
    return dshMarketHitMap.value.get(String(p.spec || '')) || null
  }


  // 单据卡要按动作找不同的入口（install / exact / update），而那几个预览函数收的是**目录条目**
  // （要 p.spec / p.npm / p.needsBuild），plan 里没存这些。这里按 plan 里记的 spec 反查回条目。
  //
  // ⚠️ 为什么要反查而不是把整个 p 存进 plan：plan 的每个字段都是「宿主真写要用到的入参」或
  //    「单据要展示的事实」，塞进去一个完整目录条目会让这个 ref 变成半个缓存，之后谁都能往里塞东西。
  //    反查的代价是 O(条目数)，只在点「仍要强制安装」时算一次，可以接受。
  // ⚠️ 只给 **handler** 用，不给模板用：模板里 `v-if` 挡不住 TS 的 null 窄化，
  //    在模板上直接传它会报 TS2345（computed 的可空类型跨不过模板的 v-if）。
  //    所以按钮只绑 handler，由 handler 自己判空并兜一句提示，用户不会遇到「点了没反应」。
  function dshMarketPlanPlugin(): DshMarketPlugin | null {
    const plan = dshMarketPlan.value
    if (!plan) return null
    const key = String(plan.spec || plan.npm || '')
    if (!key) return null
    return dshMarketList.value.find((x) => String(x.spec || '') === key) || null
  }

  // 已装包一族搬到 ./useDshMarketInstalled.ts（第十一批）：三把判定 + 清单 / 摘要 / 说明 / 折叠。
  // 目录与已装状态两个只读快照在这里已就位，直接传值（子域全程读写它们的 .value，不会失效）
  const dshMarketInstalled = useDshMarketInstalled({ dshMarket, dshMarketStatus })
  // 本文件体内还要用的只有 hitOf（目录条目的已装徽章与筛选都要它）
  const { dshMarketHitOf } = dshMarketInstalled

  // ── 列表视图（第十三批：拆到 ./useDshMarketList，2026-11-20） ──
  // 筛选条件 / 排序 / 分类 chip / 更新判定与文案 / 分页 → 全是纯派生，零网络。
  // ⚠️ 构造点必须在已装包一族之后（hitOf 从这里取）；目录 / 已装 / 更新 / 兼容四份快照直接传值。
  const dshMarketListDomain = useDshMarketList({
    dshMarket,
    dshMarketStatus,
    dshMarketUpdates,
    dshMarketCompat,
    hitOf: dshMarketHitOf,
  })
  // 本文件体内还要用的（以下解构名都是**本文件真会读**的，改名会被 lint 的 no-unused-vars 抓到）：
  //   动作域要 plainDep / plainDepTip、planPlugin 要 list、「官方最新版」汇总区要 plainDep、
  //   兼容性 C 层要当前页（pageList）与「只看兼容」开关、dshMarketCheckUpdates 要「只看可更新」开关。
  // 其余（筛选条件 / 排序 / 分类 chip / 分页 / 更新文案 / 各写入口）一律由 return 的 ...dshMarketListDomain 过桥
  const {
    dshMarketList, dshMarketPlainDep, dshMarketPlainDepTip, dshMarketUpdateOf,
    dshMarketPageList, dshMarketOnlyUpdate, dshMarketOnlyCompat,
  } = dshMarketListDomain

  // 翻页 / 换筛选会换掉整批条目，「官方最新版」那批结论就过期了。清理动作归最新版子域
  // （resetIfQueried），watch 必须注册在这里 —— 列表子域刚刚构造完，pageList 才可安全求值。
  // ⚠️ 不能把这段 watch 挪回 useDshMarketLatest：那里构造早于列表子域，watch 构造期求值会 TDZ 白屏
  watch(dshMarketPageList, () => { dshMarketLatestDomain.dshMarketLatestResetIfQueried() })

  // ── 三段式动作与回执（第十二批：拆到 ./useDshMarketOps，2026-11-20） ──
  // ⚠️ 构造点必须在上面这些名字声明之后（hitOf 来自已装包一族、planPlugin 在本段之前、
  //    latestOf 来自官方最新版子域）：提前会触发 TS2448 / TS2454。refreshStatus 是函数声明，有提升。
  const dshMarketOps = useDshMarketOps({
    services,
    dshPatchProfile,
    flash: dshMarketFlash,
    busy: dshMarketBusy,
    plan: dshMarketPlan,
    pending: dshMarketPending,
    retry: dshMarketRetry,
    allowBuilds: dshMarketAllowBuilds,
    hitOf: dshMarketHitOf,
    plainDep: dshMarketPlainDep,
    plainDepTip: dshMarketPlainDepTip,
    latestOf: dshMarketLatestOf,
    planPlugin: dshMarketPlanPlugin,
    tickStart: dshMarketTickStart,
    tickStop: dshMarketTickStop,
    refreshStatus: dshMarketRefreshStatus,
    backupRefresh: dshBackupRefresh,
  })

  // ── C 层：当前页自动标兼容性 ──
  //
  // ⚠️ 为什么只拉「当前已显示的条目」而不是整个目录：目录 4183 条，全量拉 manifest
  //    就是 4183 个 HTTP 请求 —— 一打开卡片就开始，用户还没想好要装什么。
  //    按页拉则是「你看到多少，我们就查多少」，翻到哪查到哪，且宿主侧 24h 缓存
  //    保证重复翻页不会重复请求。
  //
  // ⚠️ 为什么用 watch 而不是 computed：computed 里发请求会造成「每次重算都发一轮」，
  //    而重算频率由渲染决定，不受我们控制（改个关键词就是一次）。watch 只对
  //    「当前页条目集合」的变化做反应，且我们自己能保证同一批只发一次。
  // ⚠️ 但关键词变了会换一整批条目，所以依赖里必须带上它 —— 否则筛完不查。
  const dshMarketCompatPending = ref(false)
  async function dshMarketLoadCompatPage() {
    if (dshMarketCompatPending.value) return
    // 宿主版本读不到：一条都判不出来，别发请求（发了也只能得到一堆 no-host-version）
    if (!dshMarketHostVersion.value) return
    // 只查「能剥出裸 npm 包名」且**还没查过**的（查过的复用结论，不再请求）
    const todo: { spec: string; pkg: string }[] = []
    const seen = new Set<string>()
    for (const p of dshMarketPageList.value) {
      if (!dshMarketCompatable(p)) continue
      if (dshMarketCompat.value.has(p.spec)) continue
      const pkg = String(p.npm || '').trim()
      if (!pkg || seen.has(pkg)) continue
      seen.add(pkg)
      todo.push({ spec: p.spec, pkg: pkg })
    }
    if (!todo.length) return
    dshMarketCompatPending.value = true
    try {
      const r = await Promise.resolve(services.dsh.hostCompatCheck?.({
        packages: todo.map((t) => t.pkg),
      }))
      const results = (r && r.results) || {}
      const next = new Map(dshMarketCompat.value)
      for (const t of todo) {
        // ⚠️ 拉失败也要落一条 unknown：不落的话这批条目每翻一次页都重拉一遍，
        //    而「拉不到」在有缓存冷却前会反复撞同一堵墙（宿主侧有 5min 冷却兜底）
        next.set(t.spec, results[t.pkg] || { status: 'unknown', reason: 'unavailable', requirement: '', package: t.pkg })
      }
      dshMarketCompat.value = next
    } catch (err) {
      // 整体失败：什么都不落，下次翻页重试（宿主内部的失败冷却会挡住连打）
    } finally {
      dshMarketCompatPending.value = false
    }
  }
  // 当前页 + 筛选条件一变就查（含「再加载更多」把新条目纳入显示范围时）
  watch([dshMarketPageList, dshMarketOnlyCompat], () => { dshMarketLoadCompatPage() }, { immediate: true })

  // 镜像源清单由宿主给（单一来源，避免两边各写一份常量对不上）
  const DSH_MARKET_REGISTRIES: { id: string; url: string; label: string }[] = services.dsh.marketRegistries?.() || []

  // 结果行：说「这一份目录是从哪来的、什么时候的、花了多久」。
  // ⚠️ 与 dshMarketSourceShort（折叠按钮上的「偏好」摘要）分工不同，别合并：
  //   前者是**事实**（数据实际来自哪条源），后者是**配置**（你希望用哪条源）。
  //   默认走「延迟最低」时两者可能不一致 —— 那不是 bug，正是竞速的结果，要能分辨。
  const dshMarketSourceText = computed(() => {
    const r = dshMarket.value
    if (!r) return ''
    // 镜像来源要说清**是哪个** registry —— 用户可能自己换过，硬编成「腾讯云」会撒谎
    const from = r.from === 'official' ? '官方目录'
      : r.from === 'mirror' ? ('npm 镜像（' + (DSH_MARKET_REGISTRIES.find((x) => x.url === r.registry)?.label || r.registry || '未知') + '）')
        : r.from === 'custom' ? '自定义目录'
          : r.from === 'cache' ? '上次的离线副本'
            : (r.from || '未知来源')
    const parts = [from]
    if (r.updated) parts.push('更新于 ' + r.updated)
    if (r.cached && !r.stale) parts.push('未变化，复用缓存')
    // 耗时只在这一轮真的抓了网才显示：命中内存缓存时 tookMs 是最初那次的值，显示出来会误导
    if (!r.cached && typeof r.tookMs === 'number' && r.tookMs > 0) parts.push('耗时 ' + (r.tookMs / 1000).toFixed(2) + 's')
    return parts.join(' · ')
  })

  // 折叠时的来源摘要：只说要紧的两件事（用哪条源、官方参不参赛），
  // 让用户不展开也知道当前配置 —— 用完整 label 会太长，折叠按钮一行放不下。
  // 测过速之后把最快的一条的延迟也带上：否则「测速」的结果只出现在 flash 消息里，
  // 消息一被下一次操作清掉就再也看不到，用户等于白测。
  const dshMarketSourceShort = computed(() => {
    const url = cfg.dshMarketRegistry
    const label = url
      ? (DSH_MARKET_REGISTRIES.find((x) => x.url === url)?.label || url)
      : '默认'
    const fastest = dshMarketPing.value.find((x) => x.ok)
    const ping = fastest ? ` · 最快 ${fastest.ms} ms` : ''
    return (cfg.dshMarketOfficial ? label + ' + 官方' : label) + ping
  })

  // 可更新条数。⚠️ 只数 state === 'update'，'unknown' 不算（目录没给版本，比不了）
  const dshMarketUpdateCount = computed(() => {
    let n = 0
    for (const e of dshMarketUpdates.value.values()) {
      if (e.state === 'update') n++
    }
    return n
  })

  // 已确证兼容的条数（只数 compatible，unknown / 没查过都不算）。
  // 用作「只看 DSH 兼容」开关的可用性与计数 —— 一条都没有时开关置灰，
  // 而不是给一个点了必然空屏的按钮
  const dshMarketCompatCount = computed(() => {
    let n = 0
    for (const v of dshMarketCompat.value.values()) {
      if (v.status === 'compatible') n++
    }
    return n
  })

  const dshMarketSummary = computed(() => {
    const r = dshMarket.value
    // 与其余 7 张卡同构：摘要的可用性看「本会话是否展开读过」，而不是「有没有联网抓过目录」。
    // 市场卡展开只读本地已装状态（不联网），所以未抓目录时也能报出已装包数 ——
    // 这里若改用 dshMarketLoaded 当闸门，摘要会一直停在「点击展开浏览」，
    // 即便用户已经展开读过、profile 里有多少已装包早已拿到。
    if (!devStatsLoaded.dshMarket) return '点击展开浏览'
    if (!r) {
      const instLocal = dshMarketStatus.value?.count
      return instLocal ? `profile 里 ${instLocal} 个已装包 · 点击进入市场` : '点击进入市场'
    }
    if (!r.ok) return '目录加载失败'
    const n = r.count || r.plugins?.length || 0
    const inst = dshMarketStatus.value?.count || 0
    // 有更新时把数字挂到摘要上 —— 这是用户最想一眼看到的（否则得自己翻筛选）
    const up = dshMarketUpdateCount.value
    return `${n} 个插件 · profile 里 ${inst} 个已装包` + (up ? ` · ${up} 个可更新` : '')
  })

  // 只读本地已装状态（**不联网**）：展开卡片时自动跑，装/卸之后也要重跑
  function dshMarketRefreshStatus() {
    if (dshMarketStatusBusy.value) return
    dshMarketStatusBusy.value = true
    try {
      const r = services.dsh.marketStatus?.({ profile: dshPatchProfile })
      dshMarketStatus.value = r || null
      // 已装状态变了 → 「谁有新版」的结论也跟着变（装/卸/更新之后都会走到这里）。
      // 目录没加载时它自己会清空 Map，不会误报
      dshMarketCheckUpdates()
    } catch (err: any) {
      dshMarketFlash.err = true
      dshMarketFlash.msg = '读取本地已装状态失败：' + String(err?.message || err)
    } finally {
      dshMarketStatusBusy.value = false
    }
  }

  // 检查已装插件有没有新版（**纯本地计算**：拿已加载的目录去比 package.json 的声明范围，
  // 不联网 —— 目录已经在手上了，这里只是算）。
  // ⚠️ 只在目录 ok 之后才调：没有目录就没有 version 可比，查了也全是 unknown。
  // 每次目录刷新后都要重跑：目录换了，能比的条目也就变了。
  function dshMarketCheckUpdates() {
    const cat = dshMarket.value
    if (!cat?.ok) {
      dshMarketUpdates.value = new Map()
      // ⚠️ 必须同时关掉「只看可更新」：它是个与状态筛选并列的**与**条件，
      //    目录一没就没人可更新，留着这个开关会让列表恒空 —— 用户看到的是
      //    「没有符合条件的插件」，但真正原因是自己开着一个已经没有意义的开关
      dshMarketOnlyUpdate.value = false
      return
    }
    if (dshMarketUpdateBusy.value) return
    dshMarketUpdateBusy.value = true
    try {
      const r = services.dsh.marketCheckUpdates?.({ profile: dshPatchProfile, catalog: cat })
      const map = new Map<string, DshMarketUpdateEntry>()
      if (r && r.ok && Array.isArray(r.entries)) {
        for (const e of r.entries) map.set(String(e.spec || ''), e)
      }
      dshMarketUpdates.value = map
    } catch (err: any) {
      // 查更新失败不该打断浏览 —— 只是没有「可更新」标记，卡片其余部分照常。
      // 这里走 flash 而不是静默：宿主真出错时用户得能看见，否则「怎么没有可更新标记」
      // 会变成一句查不出原因的疑问
      dshMarketUpdates.value = new Map()
      dshMarketFlash.err = true
      dshMarketFlash.msg = '检查更新失败：' + String(err?.message || err)
    } finally {
      dshMarketUpdateBusy.value = false
    }
  }

  // 抓目录（**会联网**）：force 用于「强制重抓」与「改了目录源之后」。
  // 注意宿主返回的是 Promise（要发 HTTP），与 dshMarketStatus 的同步返回不同
  function dshMarketLoad(force = false) {
    if (dshMarketBusy.value) return
    dshMarketBusy.value = true
    dshMarketLoaded.value = true
    // 走到这儿说明用户明确要抓目录 —— 解锁浏览区（来源选择等也跟着出现）
    dshMarketRevealed.value = true
    dshMarketFlash.msg = ''
    dshMarketFlash.err = false
    // 重抓意味着这一轮的筛选结果可能全变，上一轮的待确认计划随之作废
    dshMarketPlan.value = null
    Promise.resolve(services.dsh.marketCatalog?.({ force, url: cfg.dshMarketUrl || '', mirror: cfg.dshMarketMirror, registry: cfg.dshMarketRegistry || '', official: cfg.dshMarketOfficial }))
      .then((r) => {
        if (!r) {
          dshMarketFlash.err = true
          dshMarketFlash.msg = '宿主 API 不可用'
          return
        }
        dshMarket.value = r
        if (!r.ok) {
          dshMarketFlash.err = true
          dshMarketFlash.msg = r.error || '目录加载失败'
          return
        }
        // 降级到离线副本时必须说清楚 —— 否则用户以为看到的是最新目录，
        // 会照着几天前的 stars/downloads 做判断
        if (r.stale) {
          dshMarketFlash.err = true
          dshMarketFlash.msg = `在线来源都取不到（${r.staleReason || '未知原因'}），以下是上次抓到的目录，可能已过期。`
          return
        }
        dshMarketFlash.msg = `已加载 ${r.count || r.plugins?.length || 0} 个插件（${dshMarketSourceText.value}）`
        // 目录到手就顺手算一次「哪些已装包有新版」—— 纯本地计算，不额外发请求。
        // 用 try 包住：dshMarketCheckUpdates 内部异常若冒出来会跳过下面的复位，
        // 导致按钮永远转圈（同 .catch 那条链）
        try {
          dshMarketCheckUpdates()
        } catch (err: any) {
          dshMarketUpdates.value = new Map()
          dshMarketFlash.err = true
          dshMarketFlash.msg = '检查更新失败：' + String(err?.message || err)
        }
      })
      .catch((err) => {
        dshMarketFlash.err = true
        dshMarketFlash.msg = '目录加载失败：' + String(err?.message || err)
      })
      // 用 finally 而不是正序 .then 复位：上面任何一个分支（含 catch 自身）若抛错，
      // 按钮都不会永久卡在 busy 态
      .finally(() => {
        dshMarketBusy.value = false
      })
  }

  // 给各镜像源测延迟。只打元数据（几百字节），不下载目录 —— 测速本身不该很慢。
  // 结果按延迟升序，界面在每项旁显示「xx ms」并据此推荐「用最快那个」。
  function dshMarketPingRun() {
    if (dshMarketPingBusy.value) return
    dshMarketPingBusy.value = true
    dshMarketFlash.msg = ''
    dshMarketFlash.err = false
    Promise.resolve(services.dsh.marketPing?.({}))
      .then((r) => {
        if (!r || !r.ok || !Array.isArray(r.list)) {
          dshMarketFlash.err = true
          dshMarketFlash.msg = '宿主 API 不可用'
          return
        }
        dshMarketPing.value = r.list
        const first = r.list.find((x) => x.ok)
        if (!first) {
          dshMarketFlash.err = true
          dshMarketFlash.msg = '所有镜像源都测不通，检查网络后重试。'
          return
        }
        // 测速不改用户的配置 —— 只报告结果。「用最快的」是个显式动作，避免静默改配置
        dshMarketFlash.msg = `测速完成：最快是「${first.label}」（${first.ms} ms）。要改用它请点「用最快的」。`
      })
      .catch((err) => {
        dshMarketFlash.err = true
        dshMarketFlash.msg = '测速失败：' + String(err?.message || err)
      })
      .then(() => {
        dshMarketPingBusy.value = false
      })
  }

  // 把 registry 设成实测最快的那条。没有测速结果时先测一次再设。
  function dshMarketUseFastest() {
    const first = dshMarketPing.value.find((x) => x.ok)
    if (!first) {
      dshMarketFlash.err = true
      dshMarketFlash.msg = '先点「测速」拿到结果，再选最快的。'
      return
    }
    cfg.dshMarketRegistry = first.url
    dshMarketFlash.err = false
    dshMarketFlash.msg = `已改用「${first.label}」（${first.ms} ms）。正在按新来源重新加载…`
    // 来源变了，缓存键也就变了 —— 下一次 load 必然重抓，不需要额外 force
    dshMarketLoad(false)
  }

  // 重启 dsh：**永远由用户显式点**（装完插件不会自动重启 —— 会掐掉正在跑的会话）。
  // 复用既有的 services.dsh.restart()，不另开通道 —— 它本来就在主控卡里当「重启」按钮用，
  // 这里只是把同一个动作摆到装完插件之后的位置
  function dshRestartNow() {
    try {
      const api = services.dsh
      dshApply(api.restart?.())
      dshMarketFlash.err = false
      dshMarketFlash.msg = '已请求重启 dsh，稍后自动刷新状态。'
      laterStatus(dshStatus, 2500)
      laterStatus(dshStatus, 6000)
    } catch (err: any) {
      dshMarketFlash.err = true
      dshMarketFlash.msg = '重启请求失败：' + String(err?.message || err)
    }
  }

  function dshMarketPinText(p: DshMarketPlugin) {
    const parts = []
    if (p.stars) parts.push(`★ ${p.stars}`)
    if (p.downloads) parts.push(`${p.downloads} 次下载`)
    if (p.version) parts.push('v' + p.version)
    return parts.join(' · ')
  }

  // ── 卡内动作（P2 第二刀：模板下沉到 DshMarketCard 后，原先就地赋值的状态一律收敛到此处） ──
  // 理由：子组件改不了域里的 ref（那是改 props / 绕过域边界），且「点一下改几项」的组合写法留一处才好读。
  function dshMarketToggleFold(k: 'help' | 'filters' | 'source' | 'install') { dshMarketFolds[k] = !dshMarketFolds[k] }
  function dshMarketReveal() { dshMarketRevealed.value = true }
  // 失败提示的两个「知道了」：清掉提示本身，按钮随之消失
  function dshMarketDismissRetry() { dshMarketRetry.value = null }
  function dshMarketDismissBuilds() { dshMarketAllowBuilds.value = null }
  function dshMarketPlanCancel() { dshMarketPlan.value = null }
  // 浏览条件与分页的写入口（分类开关 / 关键词 / 范围 / 两个只看 / 翻页）随列表视图子域搬走（第十三批），
  // 这里不再留转发 —— 它们已由 return 的 ...dshMarketListDomain 原样转出

  // 只导出调用方 / 模板真有的键（tick 计时器、latest 缓存、分类与分页中间态等内部私有不出门）。
  // 排成一行 6 个不是审美：本文件贴着体积棘轮基线，逐名一行会让新动作一加就超
  return {
    DSH_MARKET_REGISTRIES, dshMarket, dshMarketAllowBuilds,
    dshMarketBusy, dshMarketCheckCompat, dshMarketCompatChecking, dshMarketCompatClass, dshMarketCompatCount,
    dshMarketCompatOf, dshMarketCompatTagText, dshMarketCompatTip, dshMarketCompatable, dshMarketDismissBuilds, dshMarketDismissRetry,
    dshMarketReveal, dshMarketToggleFold, dshMarketPlanCancel,
    // 三段式动作域（第十二批）：本文件体内不引用任何一个动作，整体展开过桥；
    // dshMarketRefreshStatus 另外被上层（useDsh）单独取用，故仍在下面点名转出
    ...dshMarketOps,
    dshMarketFlash, dshMarketFolds,
    dshMarketHitAt,
    dshMarketLatestStales, dshMarketLatestText, dshMarketLatestTip,
    dshMarketLoad, dshMarketLoaded,
    // 进度回显子域里本文件体内不引用的只读值（dshMarketElapsed）由整体展开带上
    ...dshMarketProgress,
    // 已装包一族（第十一批）：除 dshMarketHitOf 外本文件体内不用，整体展开过桥
    ...dshMarketInstalled,
    // 「官方最新版」子域的键整体转出：dshMarketLatest / dshMarketLatestable 本文件体内不用，
    // 单独解构会被 no-unused-vars 拦，只能从这里过桥
    ...dshMarketLatestDomain,
    // 列表视图子域（第十三批）：筛选 / 排序 / 分类 chip / 更新判定与文案 / 分页整体过桥。
    // 已解构的 dshMarketList / dshMarketPlainDep / dshMarketPlainDepTip / dshMarketUpdateOf /
    // dshMarketPageList / dshMarketOnlyUpdate / dshMarketOnlyCompat 不再点名（同名点一遍会被 spread 覆盖，TS2783）
    ...dshMarketListDomain,
    dshMarketOfficialText,
    dshMarketPending,
    dshMarketPinText, dshMarketPing, dshMarketPingBusy, dshMarketPingOf,
    dshMarketPingRun, dshMarketPlan, dshMarketRefreshStatus,
    dshMarketRetry, dshMarketRevealed, dshMarketSourceShort, dshMarketSourceText,
    dshMarketStatus, dshMarketStatusBusy, dshMarketSummary, dshMarketUpdateCount,
    dshMarketUseFastest, dshRestartNow,
  }
}

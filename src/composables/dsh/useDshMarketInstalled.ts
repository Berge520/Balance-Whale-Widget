// dsh 插件市场 · 「已装包」一族（从 ./useDshMarket.ts 拆出，2026-11-20 第十一批）。
//
// 范围：已装包清单（含排序 / 摘要 / 折叠）、「目录里有没有这个包」的逐行说明，
// 以及三把共用的判定 —— 按 npm 名判已装、按 install spec 判已装、统一入口。
//
// 为什么整块搬：这三把判定被**两条路**共用 —— 目录条目的「已装 / 禁用 / 按钮」徽章
// （dshMarketHitMap → dshMarketHitAt）与已装清单的「目录里没有」说明（反向遍历目录）。
// 两边口径必须一致，否则出现「卡片说未安装、宿主说已装」；它们原先夹在市场大文件的
// 目录段与筛选段之间，改一处要跨几百行核对。
//
// ⚠️ 不反向 require ../useDsh 或 ./useDshMarket：目录与已装状态两个只读快照一律注入。
// ⚠️ 这里全是派生值 + 一枚折叠 ref，**不发任何请求** —— 已装状态由市场域在卡片展开时取一次。
import { computed, ref } from 'vue'
import type {
  DshMarketCatalogResult,
  DshMarketInstalledEntry,
  DshMarketPlugin,
  DshMarketStatusResult,
} from '../../types/services'

export function useDshMarketInstalled(deps: {
  // 目录：DshMarketCatalogResult | null；已装状态：DshMarketStatusResult | null
  dshMarket: { value: DshMarketCatalogResult | null }
  dshMarketStatus: { value: DshMarketStatusResult | null }
}) {
  const { dshMarket, dshMarketStatus } = deps

  // 已装包名集合。⚠️ 目录条目的 npm 是完整包名（@scope/x），而宿主 installed 的键
  // 可能是短名（x）—— 所以要按「完整名优先、短名兜底」判，不能直接 has(npm)。
  // 这与宿主 dsh-market.matchInstalled 是**同一套口径**，两边的判法必须一致，
  // 否则会出现「卡片说未安装、宿主说已经装了」这种自相矛盾。
  function dshMarketInstalledOf(npm: string): DshMarketInstalledEntry | null {
    const map = dshMarketStatus.value?.installed
    if (!map || !npm) return null
    if (map[npm]) return map[npm]
    const slash = npm.indexOf('/')
    const short = slash >= 0 ? npm.slice(slash + 1) : npm
    return map[short] || null
  }

  // 按 install spec 反查已装（npm 字段为 null 的那近半数条目靠这个）。
  // 与宿主 dsh-market.matchInstalledBySpec 同一套候选规则 —— 两边口径必须一致，
  // 否则会出现「卡片说未安装、宿主 dryRun 说已装」
  function dshMarketInstalledBySpec(p: DshMarketPlugin): DshMarketInstalledEntry | null {
    const map = dshMarketStatus.value?.installed
    const spec = String(p.spec || '')
    if (!map || !spec) return null
    const cands: string[] = [spec]
    const gh = spec.match(/^github:([^/#]+)\/([^/#]+)/i)
    if (gh) {
      cands.push(gh[1] + '/' + gh[2])
      cands.push(gh[2])
    }
    if (/^https?:\/\//i.test(spec)) {
      const noQuery = spec.split(/[?#]/)[0]
      const seg = noQuery.slice(noQuery.lastIndexOf('/') + 1)
      const base = seg.replace(/\.(tar\.gz|tgz)$/i, '')
      cands.push(base)
      cands.push(base.replace(/-\d+\.\d+\.\d+.*$/, ''))
    }
    const keys = Object.keys(map)
    for (const c of cands) {
      const lc = c.toLowerCase()
      for (const k of keys) {
        if (k.toLowerCase() === lc) return map[k]
      }
    }
    return null
  }

  // 统一入口：先按 spec 反查，再退回 npm 名（对老数据 / 裸包名条目更稳）
  function dshMarketHitOf(p: DshMarketPlugin): DshMarketInstalledEntry | null {
    return dshMarketInstalledBySpec(p) || dshMarketInstalledOf(p.npm)
  }

  // ── 已装包清单（「卸载」的兜底入口，2026-09-25）──
  // 为什么需要它：卸载按钮原先只长在市场**目录条目**上，于是两类包永远找不到入口 ——
  //   · 已装但不在目录里（市场列表完全由 catalog 驱动，这类包连行都没有）
  //   · 在目录里但 install 字段认不出（specKind 为空，按钮整块不渲染）
  // 而「装了什么」的权威真相是 profile/package.json + patch，与目录无关 ——
  // 宿主 marketStatus 返回的 installed 正是这两者的合并（见 dsh-market.js 的 installedMap），
  // 早先界面只拿它去**匹配目录条目**，从没把这份表本身列出来。这里把表列出来补齐盲区。
  //
  // 排序：先按「在依赖里」分组（可彻底删除的在前），组内按名字。inDeps 决定有没有「彻底删除」，
  // 排一起便于一眼看清哪些能真删。
  //
  // ⚠️ 数据从哪来（2026-09-25 核实）：`dshMarketStatus` 的**唯一**触发点就是展开本卡时
  //    `toggleDevCard('dshMarket')` → `dshMarketRefreshStatus()`（见 toggleDevCard 的注释），
  //    所以这份清单在「卡片一展开」就有数据，不依赖「进入市场」或目录加载。
  //    ⚠️ 别在这里再加一个 `watch(devFolds.dshMarket)` 的兜底 —— 那条路已经存在，重复触发
  //    只会白多一次 `dshMarketCheckUpdates`（`dshMarketRefreshStatus` 里会调它）。
  const dshMarketInstalledList = computed(() => {
    const map = dshMarketStatus.value?.installed
    if (!map) return []
    const keys = Object.keys(map)
    keys.sort((a, b) => {
      const da = map[a]?.inDeps ? 0 : 1
      const db = map[b]?.inDeps ? 0 : 1
      if (da !== db) return da - db
      return a.localeCompare(b)
    })
    return keys.map((k) => ({ key: k, hit: map[k] }))
  })

  const dshMarketInstalledFold = ref(true)

  // 已装包折叠区的摘要：能删的（在 dependencies 里）单列一个数，因为那才是「彻底删除」的适用范围
  const dshMarketInstalledSummary = computed(() => {
    const list = dshMarketInstalledList.value
    if (!list.length) return '暂无已装包'
    const removable = list.filter((x) => x.hit?.inDeps).length
    return `${list.length} 个已装包 · 其中 ${removable} 个可彻底删除`
  })

  // 目录里没有这条包时的说明。
  //
  // ⚠️ 为什么单独说清楚（2026-09-25 用户反馈「更明确点」）：市场目录只渲染目录里有的条目，
  //    已装但目录里没有的包（自装的、作者删了词条的、github/tarball 装的）在这里**只有
  //    「禁用 / 彻底删除」两把钥匙** —— 没有「安装 / 更新」，也看不到有没有新版。
  //    用户在这个清单里找不到「更新」会以为界面漏了，所以直说缺的是什么、为什么。
  // 判据与目录列表同源（dshMarketHitOf / spec 反查），避免「目录里明明有、这里却说没有」
  //
  // ⚠️ 必须**预计算**（2026-09-25 修，用户报「点击已装包（38个已装包·其中5个可彻底删除）
  //    导致 uTools 插件卡死」）：逐行在模板里现算，代价是 O(目录条数 × 已装包数 × 每行调用次数)
  //    —— 目录 4183 条、已装 38 个、模板里同一格调 **两次**（v-if 一次、插值一次），
  //    约 32 万次比较，而每次比较还要先重建候选名数组 + 对 package.json 的全部键做二次遍历。
  //    这不是「有点慢」而是**展开即卡死**。故改成一个 computed 预先算好「哪些已装包在目录里」，
  //    之后再按包名查表 —— 与 dshMarketHitMap 是同一套做法（该 computed 的注释已警告过
  //    不要逐次调用，此处是那个坑的第二次踩中）。
  // 反向查找为什么可行：目录条目与已装条目是**同一批对象**（dshMarketHitOf 的比较就是
  //    「引用相等」），所以拿每个目录条目的命中结果倒推「已装包在目录里」是等价且只需一遍的。
  const dshMarketInstalledInCatalog = computed(() => {
    const cat = dshMarket.value?.plugins
    if (!cat || !cat.length) return null
    const set = new Set<unknown>()
    for (const p of cat) {
      const hit = dshMarketHitOf(p)
      if (hit) set.add(hit)
    }
    return set
  })

  const dshMarketInstalledNoteMap = computed(() => {
    const list = dshMarketInstalledList.value
    const out: Record<string, string> = {}
    if (!list.length) return out
    const inCat = dshMarketInstalledInCatalog.value
    if (!inCat) {
      for (const row of list) out[row.key] = '目录还没加载 —— 加载后这里会显示它有没有新版'
      return out
    }
    for (const row of list) {
      if (!inCat.has(row.hit)) out[row.key] = '目录里没有这个包 —— 没有「更新 / 装这一版」可用，只能禁用或彻底删除'
    }
    return out
  })

  // 折叠开关的翻转动作归这里（组件不能直接改 ref）
  function dshMarketToggleInstalledFold() { dshMarketInstalledFold.value = !dshMarketInstalledFold.value }

  return {
    dshMarketInstalledOf, dshMarketInstalledBySpec, dshMarketHitOf,
    dshMarketInstalledList, dshMarketInstalledFold, dshMarketInstalledSummary,
    dshMarketInstalledNoteMap, dshMarketToggleInstalledFold,
  }
}

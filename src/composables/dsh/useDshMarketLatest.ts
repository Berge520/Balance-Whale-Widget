// 「官方最新版」子域：回源 registry 查当前分页条目的官方版本，并给出「快照滞后」判据。
//
// 为什么从 useDshMarket 拆出来：这一段自带一整套独立状态（结论 Map / busy / 本轮时间与失败数）
// 与三处判据（能不能查、基准版本、是否滞后），只与市场域共享「当前分页」「实装版本」与消息槽，
// 而文件已贴着体积棘轮基线。拆的是「查官方最新版」这一个动作，市场域的其余逻辑不动。
//
// ⚠️ 不会成环：本模块只依赖 useDshMarket 注入进来的读值函数（当前页列表 / 实装版本 / 消息槽 /
//    services），不反向 require 市场域；市场域在装配时调用本 hook，并把它导出的名字并进返回对象。
import { computed, ref } from 'vue'
import type {
  DshMarketPlugin,
  DshMarketRegistryLatestEntry,
  DshMarketRegistryLatestResult,
  DshMarketUpdateEntry,
} from '../../types/services'
import { type Flash } from '../useFlash'
import { type ServicesDshView } from '../../types/services-domain'
import { cmpVerText } from './useDshUtils'

export function useDshMarketLatest(opts: {
  services: { dsh: ServicesDshView }
  // 消息槽：与本域其它动作共用同一份 dshMarketFlash（由市场域持有）
  flash: Flash
  // 当前分页展示的条目（市场域持有）：查询范围 = 用户眼前这一页
  pageList: () => DshMarketPlugin[]
  // 实装版本（市场域按 spec 查「可更新」结论）
  updateOf: (p: DshMarketPlugin) => DshMarketUpdateEntry | null
}) {
  const { services, flash, pageList, updateOf } = opts

  // 结论按 spec 存（与 dshMarketUpdates / dshMarketCompat 同口径）。
  // ⚠️ 翻页 / 换筛选会换掉整批条目，旧结论就过期了 —— 不清的话顶部汇总会把上一页的结论
  //    当成本页的结论显示出来，故页列表一变就清（见下方 watch）。
  const latest = ref<Map<string, DshMarketRegistryLatestEntry>>(new Map())
  const busy = ref(false)
  // 本轮查询的元信息（按钮旁汇总展示用）。at === 0 = 还没查过
  const at = ref(0)
  const fail = ref(0)

  // 能不能查：只有能剥出**裸 npm 包名**的条目才谈得上（github / tarball 来源在 npm 上没有
  // manifest，查了必然 404 —— 与市场域 dshMarketCompatable 同一口径）
  function latestable(p: DshMarketPlugin): boolean {
    return !!p && String(p.specKind || '').toLowerCase() === 'npm' && !!String(p.npm || '').trim()
  }
  // 能不能「装这一版」：比 latestable 更严 —— 额外要求**宿主剥出的 npm 字段就是裸包名**。
  //
  // ⚠️ 为什么两者要分开（2026-09-25 修）：`dsh-web#packages/dsh-web-all` 这种 subpath 形态
  //    过了 latestable（能查出官方版本），但它的 `npm` 字段并非可直接 add 的 npm 包名，
  //    「装这一版」点下去**必然失败** —— 宿主只对 npm 来源拼 `pkg@版本`，其余一律拒绝，
  //    且 `#` / 路径分隔符不可能出现在合法包名里（`validPkgName` 的正则拒掉）。
  //    故清单里这类条目**只告知、不给按钮**。
  function exactable(p: DshMarketPlugin): boolean {
    const name = String(p?.npm || '').trim()
    // 裸包名（含 scoped）里不该出现 `#` / `\` 这类路径痕迹；`#` 一并拒掉（subpath 的标记）
    return latestable(p) && !!name && !name.includes('#') && !name.includes('\\')
  }
  function of(p: DshMarketPlugin): DshMarketRegistryLatestEntry | null {
    return latest.value.get(String(p.spec || '')) || null
  }

  // 滞后判据的基准版本 = **实装版本优先**，实装读不到才回落目录版本。
  //
  // ⚠️ 为什么基准必须是实装版本（2026-09-25 修）：目录是每日快照，实测会**落后于用户机器上
  //    已装的版本**（实装 1.62.0，目录还写 1.61.0）。此时若拿目录当基准，界面会显示
  //    「目录 v1.61.0 → 官方 v1.65.1」，读起来像「要从 1.61 升到 1.65」，而用户真实路径是
  //    「已装 1.62.0 → 官方 1.65.1」—— 基准错了，结论就不可信
  function baseVer(p: DshMarketPlugin): string {
    const realized = String(updateOf(p)?.installed || '')
    if (realized) return realized
    return String(updateOf(p)?.latest || '')
  }

  // 「快照滞后」判据：查到的 registry 版本 **高于基准版本**（基准见上条）。
  // 取不到基准时不算滞后（宁可漏报也不误报 —— 与宿主 updateState 的保守口径一致）
  function isStale(p: DshMarketPlugin): boolean {
    const v = of(p)
    if (!v || v.error) return false
    const reg = String(v.version || '')
    const base = baseVer(p)
    if (!reg || !base) return false
    return cmpVerText(reg, base) > 0
  }

  // 本轮可查条目（当前分页 ∩ 能查的）。按钮的 disabled 与提示都看它
  const targets = computed(() => pageList().filter((p) => latestable(p)))

  // 查当前分页。重复点会重查（registry 的 latest 会变，这是合理诉求）；
  // 宿主侧 5 分钟缓存保证短时间内连点不出站
  function checkPage() {
    if (busy.value) return
    const list = targets.value
    if (!list.length) {
      flash.err = true
      flash.msg = '当前页没有可查的条目（只有 npm 来源的插件能回源查版本）。'
      return
    }
    // 同一个包被多条条目引用时只查一次（宿主也会去重，这里先减一轮 payload）
    const items: { pkg: string; key: string }[] = []
    const seen = new Set<string>()
    for (const p of list) {
      const spec = String(p.spec || '')
      const pkg = String(p.npm || '').trim()
      if (!spec || !pkg || seen.has(pkg)) continue
      seen.add(pkg)
      items.push({ pkg: pkg, key: spec })
    }
    busy.value = true
    Promise.resolve(services.dsh.marketRegistryLatest?.({ items: items }))
      .then((r: DshMarketRegistryLatestResult | undefined) => {
        // ⚠️ 宿主 API 缺失也要落一条带 error 的结论：否则按钮点了毫无反应，用户会以为坏了
        const results = (r && r.results) || {}
        const next = new Map(latest.value)
        let failed = 0
        for (const p of list) {
          const spec = String(p.spec || '')
          const pkg = String(p.npm || '').trim()
          const v = results[spec]
          // 同包多条目时宿主只回了其中一条（按去重后的 key），把结论补给其余同包条目
          const shared = v || Object.values(results).find((x) => x && x.pkg === pkg)
          const entry = shared || { pkg: pkg, version: '', error: '宿主未返回结果', cached: false }
          if (entry.error || !entry.version) failed++
          next.set(spec, entry)
        }
        latest.value = next
        at.value = Date.now()
        fail.value = failed
        flash.err = false
        const stale = list.filter((p) => isStale(p)).length
        flash.msg = stale
          ? `查到 ${stale} 个插件的官方版本比你机器上的新（目录是每日快照，会滞后）—— 已按行标出。`
          : `当前页 ${list.length} 个插件都查到了，没有发现比你机器上更新的版本。`
      })
      .catch((err: any) => {
        flash.err = true
        flash.msg = '查官方最新版失败：' + String(err?.message || err)
      })
      .then(() => {
        busy.value = false
      })
  }

  // 按钮旁的汇总文案。四种情况必须分清，尤其 ① —— 那正是查这个按钮的意义
  function summary(): string {
    if (!at.value) return ''
    const list = targets.value
    if (!list.length) return ''
    const stale = list.filter((p) => isStale(p)).length
    const parts: string[] = []
    if (stale) parts.push(`${stale} 个有新版本`)
    else parts.push('未发现新版本')
    if (fail.value) parts.push(`${fail.value} 个没查到`)
    return parts.join(' · ')
  }

  // 翻页 / 换筛选会换掉整批条目，「官方最新版」那批结论就过期了（结论是按 spec 存的，
  // 与新条目对不上）。不清的话顶部汇总会把「上一页的滞后结论」当成本页的结论显示出来。
  //
  // ⚠️ 这里**只返回清理函数，不自己 watch**：pageList 背后的分页 computed 由市场域的列表子域持有，
  //    而本 hook 先于列表子域构造（市场域第 149 行 vs 第 273 行）。watch 在构造期就会求值一次 source，
  //    在此处注册等于提前读列表子域里还没初始化的绑定 —— 实测抛
  //    `ReferenceError: Cannot access 'pe' before initialization`，整个设置页 setup 挂掉 = 白屏。
  //    故由市场域在列表子域构造完之后再调 watch，见 useDshMarket 里的 resetLatestIfQueried。
  function resetIfQueried() {
    if (at.value) {
      latest.value = new Map()
      at.value = 0
      fail.value = 0
    }
  }

  // 键名与市场域其余键同构（dshMarket* 前缀），调用方在 useDshMarket 的返回对象里直接平铺
  return {
    dshMarketLatest: latest,
    dshMarketLatestBusy: busy,
    dshMarketLatestable: latestable,
    dshMarketExactable: exactable,
    dshMarketLatestOf: of,
    dshMarketBaseVer: baseVer,
    dshMarketLatestStale: isStale,
    dshMarketLatestTargets: targets,
    dshMarketCheckLatestPage: checkPage,
    dshMarketLatestSummary: summary,
    // 翻页 / 换筛选后清掉过期结论；由市场域在列表子域构造完后 watch 调用（本 hook 不自己 watch，理由见上）
    dshMarketLatestResetIfQueried: resetIfQueried,
  }
}

// dsh 宿主兼容性 B 层（P2 第二刀第六域）。从 ../useDsh.ts 原样搬出，实现逐字未改（仅整体缩进两格）。
// B 层 = 单条懒加载：用户点「检查兼容」才查那一条，结论按 spec 存进 Map。
// ⚠️ 与本域**同名的 C 层（当前页自动标兼容性）没搬走** —— 它还要读市场分页 / 筛选状态，
//    留由 useDsh 持有，并通过这里导出的 dshMarketCompat / dshMarketCompatable / dshMarketHostVersion 消费。
//    「只看 DSH 兼容」开关 dshMarketOnlyCompat 也留在市场段（B 层的返回表里只有下面这些）。
import { onMounted, ref } from 'vue'
import type { DshHostCompatCheckResult, DshHostCompatVerdict, DshMarketPlugin } from '../../types/services'
import { type ServicesDshView } from '../../types/services-domain'

export function useDshHostCompat(opts: { services: { dsh: ServicesDshView } }) {
  const { services } = opts

  // ── DSH 宿主兼容性（B 层：单条懒加载）──
  //
  // ⚠️ 为什么是「点了才查」而不是一进列表就查：兼容性只能从 npm manifest 的
  //    peerDependencies / engines.dsh 读出来，而**目录条目本身不带这些字段**（实测近半数
  //    条目连 npm 都是 null）—— 要标兼容性就必须联网。列表一次在屏上百条，
  //    自动拉等于一开卡片就打上百个请求。所以 B 层只做「用户明确要看那一条」时才拉。
  // ⚠️ 结论按 **spec** 存（与 dshMarketUpdates 同口径：spec 全目录唯一，npm 可能为 null）。
  //    空 Map = 还没查过，此时**不显示任何标记** —— 不能默认画成「兼容」（那是编结论）。
  const dshMarketCompat = ref<Map<string, DshHostCompatVerdict>>(new Map())
  // 正在查的 spec 集合：同一行重复点不叠加请求，模板据此显示「检查中…」
  const dshMarketCompatBusy = ref<Set<string>>(new Set())
  // 拿不到宿主版本就不再逐个试：一条也判不出来，反复点只会反复空跑
  const dshMarketHostVersion = ref('')
  onMounted(() => {
    try {
      dshMarketHostVersion.value = String(services.dsh.hostVersion?.() || '')
    } catch (err) {
      dshMarketHostVersion.value = ''
    }
  })

  // 该条目能不能查兼容性：只有能剥出**裸 npm 包名**的才谈得上（github / tarball 来源
  // 在 npm 上没有 manifest，查了必然 404 → 会渲染成满屏错误的「不兼容」）
  function dshMarketCompatable(p: DshMarketPlugin): boolean {
    return !!p && String(p.specKind || '').toLowerCase() === 'npm'
  }
  function dshMarketCompatOf(p: DshMarketPlugin): DshHostCompatVerdict | null {
    return dshMarketCompat.value.get(p.spec) || null
  }
  // 三态各自的文案与 tooltip。unknown **不渲染成警告色**：它只代表「没查到 / 没声明」，
  // 不是「不兼容」的证据（目录里近半条目没有 DSH 声明，全标红等于把市场变成红海）
  function dshMarketCompatTagText(v: DshHostCompatVerdict): string {
    if (v.status === 'compatible') return 'DSH 兼容'
    if (v.status === 'incompatible') return 'DSH 不兼容'
    return '兼容性未知'
  }
  function dshMarketCompatTip(v: DshHostCompatVerdict): string {
    const req = String(v.requirement || '')
    if (v.status === 'compatible') return '该插件声明的 DSH 范围包含当前宿主' + (req ? '：' + req : '')
    if (v.status === 'incompatible') return '确证与当前 DSH 不兼容：该插件要求 DSH ' + (req || '（范围读不到）') + '，而当前宿主是 ' + (dshMarketHostVersion.value || '未知')
    if (v.reason === 'no-host-version') return '读不到当前宿主 DSH 版本，无法判定兼容性'
    if (v.reason === 'unavailable') return '拉取该包的 manifest 失败（网络 / 镜像问题），无法判定 —— 不代表不兼容'
    // 「拉到了，但包里一条 DSH 声明都没有」——**不是**网络问题，别让用户去修一个不存在的故障。
    // 例：@deepseek-ai/dsh-invariants 只 peer 了 @deepseek-ai/cordis（框架，不是宿主版本）
    return '该包没有声明 DSH 版本要求（manifest 里既没有 engines.dsh，也没有 @deepseek-ai/dsh* peer）'
  }
  function dshMarketCompatClass(v: DshHostCompatVerdict): string {
    if (v.status === 'compatible') return 'tag-compat'
    if (v.status === 'incompatible') return 'tag-incompat'
    return 'tag-unknown'
  }
  function dshMarketCompatChecking(p: DshMarketPlugin): boolean {
    return dshMarketCompatBusy.value.has(p.spec)
  }
  // 单条懒加载：点「检查兼容」才发请求（宿主内部还会去重 + 走 24h 缓存）
  function dshMarketCheckCompat(p: DshMarketPlugin) {
    if (!p || dshMarketCompatChecking(p) || dshMarketCompat.value.has(p.spec)) return
    const pkg = String(p.npm || '').trim()
    if (!pkg) return
    dshMarketCompatBusy.value = new Set(dshMarketCompatBusy.value).add(p.spec)
    Promise.resolve(services.dsh.hostCompatCheck?.({ packages: [pkg] }))
      .then((r: DshHostCompatCheckResult | undefined) => {
        const v = r && r.results ? r.results[pkg] : null
        const next = new Map(dshMarketCompat.value)
        // ⚠️ 宿主 API 缺失 / 返回空也要落一条 unknown：否则按钮点了没反应，用户会以为坏了
        next.set(p.spec, v || { status: 'unknown', reason: 'unavailable', requirement: '', package: pkg })
        dshMarketCompat.value = next
      })
      .catch(() => {
        const next = new Map(dshMarketCompat.value)
        next.set(p.spec, { status: 'unknown', reason: 'unavailable', requirement: '', package: pkg })
        dshMarketCompat.value = next
      })
      .then(() => {
        const s = new Set(dshMarketCompatBusy.value)
        s.delete(p.spec)
        dshMarketCompatBusy.value = s
      })
  }

  // 只导出主文件（C 层 / 返回表）真用得到的 9 个：dshMarketCompatBusy 已被
  // dshMarketCompatChecking 封装，主文件不再直接读它
  return {
    dshMarketCompat,
    dshMarketHostVersion,
    dshMarketCompatable,
    dshMarketCompatOf,
    dshMarketCompatTagText,
    dshMarketCompatTip,
    dshMarketCompatClass,
    dshMarketCompatChecking,
    dshMarketCheckCompat,
  }
}

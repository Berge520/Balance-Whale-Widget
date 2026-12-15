// dsh 本地用量统计（「开发者」Tab 的「dsh 用量统计」卡）—— 从 useDsh.ts 原样搬出（P2 第二刀第一域）。
//
// 抽出的理由：这一域只依赖宿主注入的 services.dsh 与 useFlash，与主控卡 / 市场 / 隔离互不相干，
// 留在 4000 行的 useDsh.ts 里只会跟着一起涨；拆出来后 useDsh.ts 退化为装配层。
//
// 约定（与 useDsh 一致）：依赖一律由调用方注入，本模块不反向引用 useDsh / App.vue；
// 返回名保持原样，useDsh.ts 的扁平返回表据此原样转出，App.vue 的 206 个解构名一个不动。
import { computed, ref } from 'vue'
import type { DshUsageResult } from '../../types/services'
import { type Flash } from '../useFlash'
import { type ServicesDshView } from '../../types/services-domain'
import { barHeightOf, fmtLedgerCost } from '../../utils/format'

export function useDshUsage(opts: {
  services: { dsh: ServicesDshView }
  useFlash: () => Flash
}) {
  const { services, useFlash } = opts

// —— dsh 本地用量统计 ——
// 数据来自 dsh 自己写在 $DSH_HOME（默认 ~/.dsh）下的用量数据：优先 dsh-usage 的按天账本，
// 账本还没落盘时回落到会话投影缓存（storages/session_projcache）。纯本地读取，不需要 API Key。
const dshUsage = ref<DshUsageResult | null>(null)
const dshUsageBusy = ref(false)
const dshUsageFlash: Flash = useFlash()
// 「说明」折叠态已随模板搬进 views/DshUsageCard.vue，本模块不再持有
// 图表档位：宿主一次给 31 天（days31，索引 0 是今天），切档只改前端切片、不重扫
const DSH_USAGE_RANGES = [7, 14, 30] as const
const dshUsageRange = ref(7)
// 取「最近的 N 天」。days31 是**新→旧**（索引 0 是今天，宿主用 dayAdd(today, -i) 递减生成），
// 所以最近 N 天在数组**开头**，必须用 slice(0, N)。
// 早先用 slice(-N) 取的是**尾部**，即 31 天里最旧的 N 天 —— 症状是「7 天档」实际画的是
// 30~24 天前那一周（日期从 9-22 一路排到 8-28，跨了 26 天），今日/近期数据完全不出图。
const dshUsageDays = computed(() => ((dshUsage.value && dshUsage.value.days31) || []).slice(0, dshUsageRange.value))
// 30 天档标签抽稀：每 5 天一个，避免糊成一片
const dshUsageLabelEvery = computed(() => (dshUsageRange.value >= 30 ? 5 : 1))
const dshUsageModels = computed(() => {
  const bm = (dshUsage.value && dshUsage.value.byModel) || {}
  return Object.keys(bm)
    .map((k) => ({
      name: k, ...bm[k],
      // 模型行的花费按各自 status 显示；缺成本显示「未计价」而不是 ¥0.00。
      costDisplay: fmtLedgerCost(bm[k].cost, bm[k].costStatus, dshUsage.value?.costCurrency),
    }))
    .sort((a, b) => (Number(b.tokens) || 0) - (Number(a.tokens) || 0))
})
const dshUsageSourceText = computed(() => {
  const s = dshUsage.value && dshUsage.value.source
  if (s === 'ledger') return 'dsh-usage 按天账本'
  if (s === 'sessions') return '会话缓存聚合'
  return '无用量记录'
})
// 柱高百分比：最大值为满格（100%），最小留 2% 让「有量但极少」也看得见。
// 最大值就地算：这份 days 已经按档位切好，元素最多 31 个，不值得为它单开一个 computed，
// 而且共用组件拿不到这里的 computed，只能靠这个函数（见 UsageChart.vue 的 hasBars）。
// 实现收在 utils/format.ts 的 barHeightOf。
function dshUsageBarHeight(tokens?: number) {
  return barHeightOf(dshUsageDays.value, tokens, 2)
}
// 花费只显示原账目可确认的部分；状态由调用方显式给出（今日/本月/累计各自的 status 不同）。
function fmtDshCost(v?: number | null, status?: string) {
  return fmtLedgerCost(v, status, dshUsage.value?.costCurrency)
}
// dsh-usage 自己抓的余额快照：与挂件轮询的余额互为印证，只作对照展示。
// 金额与抓取时间拆成两个函数 —— 指标格里它们分处价值行与副行，
// 而且金额要能被 nowrap 保住不被折行（原先拼成一句时日期会把金额挤到换行）。
function fmtDshBalanceAmount() {
  const b = dshUsage.value && dshUsage.value.balance
  if (!b) return ''
  const cur = b.currency === 'CNY' ? '¥' : b.currency === 'USD' ? '$' : ''
  return cur + Number(b.amount || 0).toFixed(2)
}
function fmtDshBalanceAt() {
  const b = dshUsage.value && dshUsage.value.balance
  if (!b || !b.at) return ''
  return new Date(b.at).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
}
function dshUsageRefresh() {
  if (dshUsageBusy.value) return
  dshUsageBusy.value = true
  dshUsageFlash.msg = ''
  dshUsageFlash.err = false
  // 宿主侧是同步读文件，直接调会把「读取中…」和这次渲染一起卡住；
  // 先让 Vue 渲染一帧，再在下一轮事件循环里执行
  window.setTimeout(dshUsageRefreshRun, 30)
}
function dshUsageRefreshRun() {
  try {
    const r = services.dsh.usageSummary?.()
    if (!r) {
      dshUsageFlash.err = true
      dshUsageFlash.msg = '宿主 API 不可用'
      return
    }
    dshUsage.value = r
    if (!r.ok) {
      dshUsageFlash.err = true
      dshUsageFlash.msg = r.error || '读取失败'
      return
    }
    const label = dshUsageSourceText.value
    dshUsageFlash.msg = `已扫描 ${r.sessions} 个会话缓存（${r.changed} 个有更新）· 数据来源：${label}`
    dshUsageFlash.err = r.source === 'none'
  } catch (err: any) {
    dshUsageFlash.err = true
    dshUsageFlash.msg = '读取失败：' + String(err?.message || err)
  } finally {
    dshUsageBusy.value = false
  }
}
// 清缓存后重新扫（用于 dsh 正在写入、或怀疑缓存不一致时）
function dshUsageClearCache() {
  try {
    services.dsh.clearUsageCache?.()
    dshUsage.value = null
    dshUsageRefresh()
  } catch (err: any) {
    dshUsageFlash.err = true
    dshUsageFlash.msg = '清除失败：' + String(err?.message || err)
  }
}

  return {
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
  }
}

/*
 * 「用量与账本」的账本明细：展开取数、区间截取、条目级筛选与当天展开态。
 *
 * 为什么单独成文件：UsageView.vue 有行数棘轮（scripts/file-size-allowlist.json，只缩不涨）。
 * 这一域只读宿主账本快照（getUsageDetail），不改用量；区间来自父级（usageRange），
 * 时间 / 金额格式化也由父级注入（跨卡共享同一份口径）。
 *
 * 外部触点全部注入：域内不反向引用 UsageView。
 */
import { computed, ref } from 'vue'
import type { LedgerDetailDay, LedgerDetailEntry, WhaleServices } from '../types/services'

export function useUsageLedgerDetail(opts: {
  getServices: () => Partial<WhaleServices>
  getCfg: () => any
  getUsageRange: () => number
  hhmm: (ts: number) => string
  fmtMoney: (v: number) => string
}) {
  // 数据源是宿主账本：每日用量 + 当天的「未计入用量的余额变动」「手动校准」记录。
  // 展开时才取一次（拉满保留天数），区间跟着上方区间切换在前端截取，筛选也在前端做。
  const detailOpen = ref(false)
  const detailDays = ref<LedgerDetailDay[]>([])
  const detailQuery = ref('')
  // 类型筛选：两类记录字段完全不同（adjust 是金额 + 原因，calibrate 是校准前后），
  // 混在一起时想只看校准只能靠关键词「校准」去猜，这里给个显式开关
  const detailKind = ref<'all' | 'adjust' | 'calibrate'>('all')
  const openDays = ref<string[]>([])
  function refreshDetail() {
    const r = opts.getServices().getUsageDetail?.(opts.getCfg().historyKeepDays)
    detailDays.value = r && Array.isArray(r.days) ? r.days : []
  }
  function toggleDetail() {
    detailOpen.value = !detailOpen.value
    if (detailOpen.value) refreshDetail()
  }
  function toggleDay(date: string) {
    const i = openDays.value.indexOf(date)
    if (i >= 0) openDays.value.splice(i, 1)
    else openDays.value.push(date)
  }
  // 是否处于筛选态（类型不是「全部」或有关键词）。筛选态下按「命中条目」展示，不筛时原样显示区间内所有天。
  const detailFiltered = computed(() => detailKind.value !== 'all' || !!detailQuery.value.trim())
  // 筛选命中做到「条目级」：只保留命中的条目，整天都没有命中条目就整天不显示。
  // 早先只做「整天保留」，某天有一条命中就把当天全部记录都列出来，还得逐天点开找是哪条。
  const detailRows = computed(() => {
    const base = detailDays.value.slice(-opts.getUsageRange())
    const kw = detailQuery.value.trim().toLowerCase()
    const kind = detailKind.value
    if (kind === 'all' && !kw) return base
    const out: LedgerDetailDay[] = []
    for (const d of base) {
      // 关键词命中日期串（如 09-12）时保留当天全部条目 —— 用户就是按日期找那一天
      const dateHit = !!kw && d.date.indexOf(kw) >= 0
      let entries = kind === 'all' ? d.entries : d.entries.filter((e) => e.kind === kind)
      if (kw && !dateHit) entries = entries.filter((e) => entryText(e).toLowerCase().indexOf(kw) >= 0)
      if (!dateHit && !entries.length) continue
      out.push({ date: d.date, usage: d.usage, entries })
    }
    return out
  })
  const detailTotal = computed(() => detailRows.value.reduce((a, d) => a + d.usage, 0))
  // 筛选态下强制展开：否则命中了还要一天天点开才知道是哪条命中
  function dayOpen(date: string) {
    return detailFiltered.value || openDays.value.indexOf(date) >= 0
  }
  // 当天「未计入用量」的变动合计（adjust 条目；calibrate 不是余额变动，不参与）
  function adjustSumOf(d: LedgerDetailDay) {
    return d.entries.reduce((a, e) => a + (e.kind === 'adjust' ? Number(e.amount) || 0 : 0), 0)
  }
  function entryTime(e: LedgerDetailEntry) {
    const t = Date.parse(e.at)
    if (!isFinite(t)) return ''
    return opts.hhmm(t)
  }
  function entryText(e: LedgerDetailEntry) {
    if (e.kind === 'calibrate') return `手动校准：${opts.fmtMoney(e.from || 0)} → ${opts.fmtMoney(e.to || 0)}`
    return `${opts.fmtMoney(e.amount || 0)} 未计入用量${e.why ? '（' + e.why + '）' : ''}`
  }

  return {
    detailOpen, detailDays, detailQuery, detailKind, openDays,
    detailFiltered, detailRows, detailTotal, dayOpen, adjustSumOf, entryTime, entryText,
    refreshDetail, toggleDetail, toggleDay,
  }
}

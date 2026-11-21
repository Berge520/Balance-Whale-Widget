<script lang="ts" setup>
import { computed, ref, watch } from 'vue'
import { msgCls, useFlash, type Flash } from '../composables/useFlash'
import { useFold } from '../composables/useFold'
import { barHeightOf } from '../utils/format'
import UsageChart from '../components/UsageChart.vue'
import { useUsageLedgerDetail } from '../composables/useUsageLedgerDetail'
import { useUsageTodayModels } from '../composables/useUsageTodayModels'
import { useUsageCalibrate } from '../composables/useUsageCalibrate'
// 两块整卡内的小分区下沉（模板 + 专属样式随组件走）：
//   自定义单价（四列价目网格 + 按模型覆盖）/ 今日模型占比（四列对齐的占比条）
import UsagePriceBox from './UsagePriceBox.vue'
import UsageModelShare from './UsageModelShare.vue'
import type { WhaleServices } from '../types/services'

// 「用量与账本」整卡：用量口径 / 趋势图 / 本月汇总 / 账本明细 / 额度 / 今日模型占比 / 校准，
// 从设置页 App.vue 抽出。以下项仍留在父级，按 props 下传或 emit 触发，不能跟着搬：
//   - usageHistory / usageCurrency：父级 onDataCleared 要把 usageHistory 清空（清除账本后刷新回显），
//     额度/校准文案也依赖 usageCurrency，故唯一来源留父级，这里只读结果。
//   - refreshHistory / refreshTodayModels：父级 onWindowActive / onMounted / onDataCleared /
//     onBackupApplied 都要主动调用（窗口重新聚焦、挂载后、恢复备份后刷新趋势），留父级。
//   - fmtMoney：趋势图 / 明细 / 校准消息都要用，且依赖 usageCurrency；父级是唯一来源，props 下传。
//   - isImeComposing：搜索框与 dsh 命名也在用（跨卡共享），留父级，props 下传。
//   - HISTORY_KEEP / PRICE_MODEL_MAX / TOKEN_PRICE_DEFAULT：第三份副本由 scripts/check-shared.mjs
//     比对（指向 App.vue），不搬进来，模板所需数值以 prop 传入。
//   - onUsageModeChange / onTokenPriceChange / onHistoryKeepChange / addPriceModel / removePriceModel：
//     前四个要写回 cfg 并 patchCfg 落盘，addPriceModel / removePriceModel 更是直接 mutate cfg.tokenPrice.models
//     （Proxy 数组，宿主会丢弃空名行，不落存储）；一律留父级，本卡只 emit 触发并把新值带出去
//     —— 本卡不能改写 cfg（vue/no-mutating-props），而 :value 单向绑定不会写回，
//     所以这些 handler 必须从事件参数取值，不能回头读 cfg（那样只会读到旧值）。
// 随卡搬入的：图表 / 明细 / 模型占比 / 额度 / 校准相关的状态与计算，父级不再引用。
const props = defineProps<{
  // 挂件配置整体传入：本卡只读写用量 / 额度相关字段，落盘统一走 emit('patch')
  cfg: any
  services: Partial<WhaleServices>
  // 账本历史（父级 refreshHistory 填充，本卡截尾渲染）
  usageHistory: Array<{ date: string; usage: number }>
  // 记账币种（'CNY' / 'USD'）：额度单位与金额格式都靠它
  usageCurrency: string
  // 金额格式化（跨卡共享，父级唯一来源）
  fmtMoney: (v: number) => string
  // 时间戳 → 'HH:mm'（跨卡共享，父级唯一来源；与宿主 util.hhmm 同口径）
  hhmm: (ts: number) => string
  // 输入法组字守卫（跨卡共享，父级唯一来源）
  isImeComposing: (e: Event | undefined) => boolean
  // 历史保留上下限与默认值（父级 HISTORY_KEEP）
  historyKeep: { DEFAULT: number; MIN: number; MAX: number }
  // 「按模型覆盖」上限（父级 PRICE_MODEL_MAX）
  priceModelMax: number
  // 内置默认单价（父级 TOKEN_PRICE_DEFAULT），加新行时给初值
  tokenPriceDefault: { hit: number; miss: number; out: number }
}>()
const emit = defineEmits<{
  (e: 'patch', p: Record<string, any>): void
  // 值随事件传给父级（父级负责写回 cfg + 落盘）：cfg 是 props，本卡不能改写；
  // 而 :value 是单向绑定、不会写回，父级若只从 cfg 读就会永远拿到旧值 —— 表现就是「选了没反应」
  (e: 'usage-mode-change', v: string): void
  // 全局单价字段：key 是 cfg.tokenPrice 下的字段名（on / cur / rate / hit / miss / out）
  (e: 'token-price-change', p: { key: string; value: any; index?: number }): void
  (e: 'history-keep-change', v: number): void
  // 要求父级重取账本（refreshHistory）：导入 CSV / 校准后趋势与额度都要重新拉一次。
  // 不复用 history-keep-change —— 那个的语义是「校验并落盘保留天数」，借用会串味
  (e: 'refresh'): void
  (e: 'add-price-model'): void
  (e: 'remove-price-model', i: number): void
}>()

// 统一的消息态（Flash）：定义收口在 composables/useFlash.ts，各卡不再各持一份。

// 单价模型行的删除确认与「自定义单价」折叠态都已随该块下沉到 views/UsagePriceBox.vue
// （两者只服务那一块，父级不再持有）。

// —— 用量趋势 ——
// 宿主按「账本历史保留天数」给足（默认 365 天），图表按 usageRange 截尾部显示，「本月汇总」用整段算。
// 账本数据（usageHistory / usageCurrency）由父级 refreshHistory 填，本卡只负责截取与展示。
// 可选区间：上限就是保留天数，超出的天数账本里本来就没有
const USAGE_RANGES = [7, 14, 30, 90, 180] as const
type UsageRange = (typeof USAGE_RANGES)[number]
// 区间是纯前端显示口径，不进宿主配置（没必要为它跑 IPC 与同步），但必须跨启动记住，
// 否则每次重开插件都弹回 7 天。localStorage 在 uTools 的 file:// 下可用且按插件目录隔离
const USAGE_RANGE_KEY = 'whale:usageRange'
function loadUsageRange(): UsageRange {
  try {
    const n = Number(localStorage.getItem(USAGE_RANGE_KEY))
    // 白名单校验：存过旧版本/被手改过的值可能已不在 USAGE_RANGES 里
    if ((USAGE_RANGES as readonly number[]).includes(n)) return n as UsageRange
  } catch (err) {}
  return 7
}
const usageRange = ref<UsageRange>(loadUsageRange())
// 组件 @update:range 给来的是宽泛的 number，这里收窄回本卡的白名单档位
function setUsageRange(r: number) {
  const v = ((USAGE_RANGES as readonly number[]).includes(r) ? r : usageRange.value) as UsageRange
  usageRange.value = v
  try { localStorage.setItem(USAGE_RANGE_KEY, String(v)) } catch (err) {}
}
// 保留天数之外的区间不显示（保留 35 天时点「180 天」只会看到一小段柱子，容易以为数据丢了）
const usageRangeTabs = computed(() => USAGE_RANGES.filter((r) => r <= props.cfg.historyKeepDays))
// 保留天数被调小后，原先选中的区间可能已不在可选范围内（如 365→35 时还停在「180 天」），
// 要收回到最大可选档，否则图表只剩一小段柱子，看着像数据被清了
// （原在父级 onHistoryKeepChange 里，随 usageRangeTabs / usageRange / setUsageRange 一起搬进来）
watch(() => props.cfg.historyKeepDays, () => {
  const tabs = usageRangeTabs.value
  if (tabs.indexOf(usageRange.value) < 0) setUsageRange(tabs[tabs.length - 1])
})
const exportFlash: Flash = useFlash()
const importFlash: Flash = useFlash()
// —— 余额变动回显与手动校准 ——
// 整段已沉到 composables/useUsageCalibrate.ts（UsageView 有行数棘轮）；
// 校准成功后经 onRefresh 让父级重取趋势。
const {
  todayAdjust, cumUsed, lastAdjustWhy, lastAdjustAt, calibrateInput, calibrateFlash,
  adjustTimeText, calibrateInputEmpty, calibrateToday,
} = useUsageCalibrate({
  getServices: () => props.services,
  fmtMoney: (v) => props.fmtMoney(v),
  hhmm: (ts) => props.hhmm(ts),
  onRefresh: () => emit('refresh'),
})
// —— 用量趋势：交给 UsageChart 组件渲染 ——
// 本卡原先手写了一份柱状图（丢纵轴刻度、区间档位只有 5 档且与组件阈值不同），
// 现改用与「会话统计卡」共用的 UsageChart。图表只认 { date, tokens }，
// 本卡的用量字段是 usage，故在适配层做一次映射 —— 组件本身保持字段无关，
// 不为迁就本卡改它的契约（那样两个父卡的差异又会被塞回组件里，等于换处重复）。
const chartDays = computed(() => props.usageHistory.slice(-usageRange.value))
const historyMax = computed(() => {
  let m = 0
  for (const d of chartDays.value) if (d.usage > m) m = d.usage
  return m
})
// 图表数据：字段名 usage → tokens（UsageChart 契约）
const chartData = computed(() => chartDays.value.map((d) => ({ date: d.date, tokens: d.usage })))
// 本月汇总：从 31 天里筛出本月日期。日均按「本月已过天数」摊（含今天），
// 否则月初会被整月的空白天数摊薄成一个没意义的小数
const monthStats = computed(() => {
  const now = new Date()
  const ym = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0')
  const elapsed = now.getDate()
  let total = 0
  let peak = 0
  for (const d of props.usageHistory) {
    if (d.date.slice(0, 7) !== ym) continue
    total += d.usage
    if (d.usage > peak) peak = d.usage
  }
  return { total, peak, avg: elapsed > 0 ? total / elapsed : 0, elapsed }
})
// —— 额度（资源包 / 订阅）——
// 已用按重置周期取口径：不重置 = 归档累计（cumUsed）/ 每月 = 本月累计 / 每日 = 今日
// （usageHistory 按日期升序，最后一条就是今天，来源同「本月汇总」，不再单独请求）
const quotaUsed = computed(() => {
  if (props.cfg.quotaReset === 'never') return cumUsed.value
  if (props.cfg.quotaReset === 'daily') return props.usageHistory.length ? props.usageHistory[props.usageHistory.length - 1].usage : 0
  return monthStats.value.total
})
const quotaPeriodText = computed(() =>
  props.cfg.quotaReset === 'never' ? '累计已用' : props.cfg.quotaReset === 'daily' ? '今日已用' : '本月已用')
const quotaPct = computed(() =>
  props.cfg.quotaTotal > 0 ? Math.min(100, Math.round((quotaUsed.value / props.cfg.quotaTotal) * 100)) : 0)
const quotaLeft = computed(() => Math.max(0, props.cfg.quotaTotal - quotaUsed.value))
// 额度折叠：填一次就不动，默认收起；收起态把「填没填、用到哪」说出来
const quotaFold = useFold('usageQuota', false)
const quotaBrief = computed(() => {
  if (!(props.cfg.quotaTotal > 0)) return '未设置（填总量后显示进度与剩余）'
  const cycle = props.cfg.quotaReset === 'never' ? '不重置' : props.cfg.quotaReset === 'daily' ? '每日重置' : '每月重置'
  return `${props.fmtMoney(props.cfg.quotaTotal)} · ${cycle} · 已用 ${quotaPct.value}%`
})
// 柱子多的时候标签要抽稀（约每 6 个柱子留一个），否则会糊成一片
const labelEvery = computed(() => Math.max(1, Math.round(usageRange.value / 6)))
function dayLabel(date: string) {
  return date.slice(5).replace('-', '/')
}
// 柱高百分比：金额最大值做满格，空数组或全 0 返回 '0%' —— 组件靠返回值判 hasBars
// 决定出图还是显示空态（会话统计卡那边原判据是 >= 1 token，金额常小于 1，
// 故本卡用「> 0」：有量就出图，否则会把有量的小额日子误判成无）。
// 最小值用 3（token 口径的两卡是 2）：金额更小更易被压没，多留一点更稳。
// 实现收在 utils/format.ts 的 barHeightOf，传本卡切好的 chartDays（字段已映射为 tokens）。
function barHeight(u?: number) {
  return barHeightOf(chartData.value, u, 3)
}
// 柱顶数值：本卡是金额口径，走父级 fmtMoney（组件默认是 token 缩写，会显示错）
function valFmt(v?: number) {
  return props.fmtMoney(Number(v) || 0)
}
// 花费格式化：组件 fmtCost 会以可选参数调用（showCost=false 时不会被调），
// 父级 fmtMoney 只收 number，套一层把 undefined 归一成 0
function costFmt(v?: number) {
  return props.fmtMoney(Number(v) || 0)
}
// 导出账本用量为 CSV（宿主弹系统保存框；用户取消时静默）
function exportUsageCsv() {
  exportFlash.msg = ''
  exportFlash.err = false
  try {
    const r = props.services.exportUsageCsv?.(usageRange.value)
    if (!r) {
      exportFlash.err = true
      exportFlash.msg = '导出失败：宿主 API 不可用'
    } else if (r.ok) {
      exportFlash.msg = '已导出到：' + (r.path || '')
    } else if (!r.canceled) {
      exportFlash.err = true
      exportFlash.msg = '导出失败：' + (r.error || '未知错误')
    }
  } catch (err: any) {
    exportFlash.err = true
    exportFlash.msg = '导出失败：' + String(err?.message || err)
  }
}
// 导入账本用量 CSV（宿主弹系统打开框；合并后刷新趋势；用户取消时静默）
function importUsageCsv() {
  importFlash.msg = ''
  importFlash.err = false
  try {
    const r = props.services.importUsageCsv?.()
    if (!r) {
      importFlash.err = true
      importFlash.msg = '导入失败：宿主 API 不可用'
    } else if (r.ok) {
      const ignored = r.invalid ? '，忽略 ' + r.invalid + ' 行非法数据' : ''
      importFlash.msg = `已导入 ${r.imported} 天${ignored}；账本现有 ${r.kept} 天（${r.from} ~ ${r.to}）`
      emit('refresh') // 导入后趋势要重取
    } else if (!r.canceled) {
      importFlash.err = true
      importFlash.msg = '导入失败：' + (r.error || '未知错误')
    }
  } catch (err: any) {
    importFlash.err = true
    importFlash.msg = '导入失败：' + String(err?.message || err)
  }
}

// 自定义单价折叠态已随该块下沉到 views/UsagePriceBox.vue（纯展示态、父级不再持有）。

// —— 账本明细（可折叠） ——
// 整段已沉到 composables/useUsageLedgerDetail.ts（UsageView 有行数棘轮）；
// 区间取父级的 usageRange，时间 / 金额格式化沿用父级同一份口径。
const {
  detailOpen, detailDays, detailQuery, detailKind,
  detailRows, detailTotal, dayOpen, adjustSumOf, entryTime, entryText,
  refreshDetail, toggleDetail, toggleDay,
} = useUsageLedgerDetail({
  getServices: () => props.services,
  getCfg: () => props.cfg,
  getUsageRange: () => usageRange.value,
  hhmm: (ts) => props.hhmm(ts),
  fmtMoney: (v) => props.fmtMoney(v),
})
// —— 今日模型占比（仅令牌模式） ——
// 整段已沉到 composables/useUsageTodayModels.ts；父级窗口聚焦时经 defineExpose 调刷新。
const {
  todayModels, modelsLoading, modelsErr, MODEL_COLORS,
  modelsSum, modelsTimeText, modelLabel, modelPct, refreshTodayModels,
} = useUsageTodayModels({
  getCfg: () => props.cfg,
  getServices: () => props.services,
  hhmm: (ts) => props.hhmm(ts),
})
// 手动校准的输入 / 回执 / 提交整段已沉到 composables/useUsageCalibrate.ts（构造点见上）。

// 暴露给父级：账本相关状态由宿主回填（父级 refreshHistory 拿数据后写回来），
// 模型占比父级也要主动刷新。全项目此前零 defineExpose，这里是唯一例外 —— 抽卡时已尽量
// 保留单向数据流，但「账本回填」这一层仍是父级驱动的同步 IPC 结果，只能由父级写回。
// 宿主 API 可能不存在（旧版 preload），getUsageHistory 返回 undefined，故允许空值
function applyHistory(h?: { days?: any[]; currency?: string; todayAdjust?: number; cumUsed?: number; lastAdjustWhy?: string; lastAdjustAt?: string } | null) {
  if (!h) return
  todayAdjust.value = Number(h.todayAdjust) || 0
  cumUsed.value = Number(h.cumUsed) || 0
  lastAdjustWhy.value = h.lastAdjustWhy || ''
  lastAdjustAt.value = h.lastAdjustAt || ''
  if (detailOpen.value) refreshDetail()
}
// 整卡折叠：本卡是「用量」Tab 的首卡、也最长（口径 + 图表 + 汇总 + 明细 + 额度 + 单价），
// 故给一层卡级折叠（沿 dsh 卡的 .card-toggle 范式），默认展开、可收起。
// 收起态摘要播报「口径 + 保留天数」，图表等本就要展开才渲染的项不预读
const cardFold = useFold('usage', true)
const cardSummary = computed(() => {
  const mode = props.cfg.usageMode === 'token' ? '实时·令牌' : '小鲸鱼记账'
  return `${mode} · 保留 ${props.cfg.historyKeepDays} 天`
})
defineExpose({ applyHistory, refreshTodayModels, refreshDetail })
</script>

<template>
  <section class="card" data-search="usage">
    <div class="card-head">
      <h2 class="card-toggle" @click="cardFold.open = !cardFold.open">
        <span class="caret">{{ cardFold.open ? '▾' : '▸' }}</span>用量与账本
        <span v-if="!cardFold.open" class="card-sum">{{ cardSummary }}</span>
      </h2>
      <div class="head-actions">
        <!-- 区间切换：本卡把它放在卡片头部（挨着导入/导出，就近快捷），
             故下方 UsageChart 传 show-range-tabs=false 关掉组件自带的那份，同卡只有一处切换器。
             样式走 main.css 的 utils 基类。 -->
        <div class="range-tabs">
          <button v-for="r in usageRangeTabs" :key="r" class="range-tab utils-btn"
                  :class="usageRange === r ? 'utils-primary' : 'utils-secondary'" @click="setUsageRange(r)">{{ r }} 天</button>
        </div>
        <button class="export-btn utils-btn utils-outline" @click="importUsageCsv">导入 CSV</button>
        <button class="export-btn utils-btn utils-outline" :disabled="historyMax <= 0" @click="exportUsageCsv">导出 CSV</button>
      </div>
    </div>
    <template v-if="cardFold.open">

    <label class="field row">
      <span class="label">用量</span>
      <!-- 值必须随事件传给父级：cfg 是 props，本卡不能改写（vue/no-mutating-props 是 error 级），
           而 :value 单向绑定不会写回，父级若从 cfg 读就永远拿到旧值 -->
      <select :value="cfg.usageMode"
              @change="emit('usage-mode-change', ($event.target as HTMLSelectElement).value)">
        <option value="ledger">小鲸鱼记账（推荐）</option>
        <option value="token">实时·令牌（需平台 Token）</option>
      </select>
    </label>

    <!-- 历史保留：账本按这个窗口裁剪，趋势图 / 明细 / 导出的可选区间也跟着它 -->
    <label class="field row">
      <span class="label">历史保留</span>
      <input class="num" type="number" :min="historyKeep.MIN" :max="historyKeep.MAX" step="1"
             :value="cfg.historyKeepDays"
             @change="emit('history-keep-change', Number(($event.target as HTMLInputElement).value))" />
      <span class="num-text">天</span>
      <span class="hint">{{ historyKeep.MIN }}–{{ historyKeep.MAX }} 天，默认 {{ historyKeep.DEFAULT }}；保留越久占用越大</span>
    </label>

    <!-- 自定义单价（可选）：官方调价没跟上、或走中转站按自己的价目结算时用。
         填的是谷价，峰价按官方规则（谷价 × 2）自动翻倍；美元单价按汇率折成人民币记账。
         两种覆盖方式可分别使用：全局开关（对所有模型）与「按模型覆盖」的条目（只改列出的）。
         整块收进折叠：多数人用不到，但展开后有四列价格网格 + 按模型覆盖的列表，很长。
         默认展开（与「位置类默认收起」不同——本块只在令牌模式下出现，进来的就是来改价的） -->
    <!-- 自定义单价（令牌模式）：整块下沉到 views/UsagePriceBox.vue（四列价目网格 + 按模型覆盖） -->
    <UsagePriceBox :cfg="cfg"
                   :price-model-max="priceModelMax"
                   @token-price-change="emit('token-price-change', $event)"
                   @add-price-model="emit('add-price-model')"
                   @remove-price-model="emit('remove-price-model', $event)" />

    <!-- 趋势图：与「会话统计卡」共用 UsageChart 组件（区间切换器是它的主入口；
          卡片头部另有一份就近快捷按钮，见 .head-actions）。
          本卡口径：超密档阈值 90（组件默认 30）、柱顶显示金额（valFmt=fmtMoney）、
          空态文案带账本口气、不渲染「各模型用量」折叠（showModels=false —— 模型占比
          是另一套「今日模型占比」块，口径不同，不重复出）。 -->
    <UsageChart
      :range="usageRange"
      :ranges="usageRangeTabs"
      :days="chartData"
      :label-every="labelEvery"
      :bar-height="barHeight"
      :day-label="dayLabel"
      :models="[]"
      turns-label="次"
      :show-cost="false"
      :show-models="false"
      :show-range-tabs="false"
      :fmt-cost="costFmt"
      :ultra-threshold="90"
      :val-fmt="valFmt"
      empty-text="暂无用量记录（挂件运行记账后自动显示）。"
      @update:range="setUsageRange" />
    <!-- 「累计已用」是账本的滚动累计（quotaUsed + 今天），不受历史保留期裁剪影响，故与上方区间无关 -->
    <p v-if="historyMax > 0 || cumUsed > 0" class="hint month-sum">
      本月累计 <strong>{{ fmtMoney(monthStats.total) }}</strong>
      · 日均 {{ fmtMoney(monthStats.avg) }}（按已过 {{ monthStats.elapsed }} 天）
      · 最高单日 {{ fmtMoney(monthStats.peak) }}
      · 累计已用 <strong>{{ fmtMoney(cumUsed) }}</strong>
    </p>
    <!-- 账本明细：按日展开当天的异常变动与校准记录。区间跟随上方区间，筛选在本地做 -->
    <div v-if="historyMax > 0 || detailDays.length" class="detail">
      <div class="detail-head">
        <button class="detail-toggle utils-btn utils-outline" @click="toggleDetail">
          {{ detailOpen ? '收起账本明细' : '展开账本明细' }}
        </button>
        <input v-if="detailOpen" class="detail-search" type="search" v-model="detailQuery"
               placeholder="按日期或原因检索（如 09-12、到期）" />
        <select v-if="detailOpen" class="detail-kind" v-model="detailKind">
          <option value="all">全部记录</option>
          <option value="adjust">只看未计入</option>
          <option value="calibrate">只看校准</option>
        </select>
        <span v-if="detailOpen" class="hint detail-sum">
          近 {{ usageRange }} 天 {{ detailRows.length }} 天 · 合计 {{ fmtMoney(detailTotal) }}
        </span>
      </div>
      <template v-if="detailOpen">
        <div v-for="d in detailRows" :key="d.date" class="detail-day">
          <div class="detail-day-row" @click="toggleDay(d.date)">
            <span class="detail-caret">{{ dayOpen(d.date) ? '▾' : '▸' }}</span>
            <span class="detail-date">{{ d.date }}</span>
            <span class="detail-usage">{{ fmtMoney(d.usage) }}</span>
            <span class="detail-tags">
              <span v-if="adjustSumOf(d) > 0" class="detail-tag">
                另有 {{ fmtMoney(adjustSumOf(d)) }} 未计入
              </span>
              <span v-else-if="d.entries.length" class="detail-tag detail-tag-mute">
                {{ d.entries.length }} 条记录
              </span>
            </span>
          </div>
          <div v-if="dayOpen(d.date)" class="detail-entries">
            <div v-for="(e, i) in d.entries" :key="i" class="detail-entry">
              <span class="detail-time">{{ entryTime(e) }}</span>
              <span>{{ entryText(e) }}</span>
            </div>
            <p v-if="!d.entries.length" class="hint">当天无异常变动或校准记录。</p>
          </div>
        </div>
        <p v-if="!detailRows.length" class="hint">没有匹配的记录。</p>
      </template>
    </div>
    <!-- 额度（资源包 / 订阅）：总量与重置周期存配置，已用按周期从账本取（不新增存储与请求）。
         默认收起：多数人没填额度总量，这块白白占一行控件 + 一行说明；
         收起态直接报当前口径，「没填」与「填了但没进度」一眼能分清 -->
    <h3 class="card-sub card-sub-toggle" role="button" tabindex="0"
        :aria-expanded="quotaFold.open"
        @click="quotaFold.open = !quotaFold.open"
        @keydown.enter.prevent="quotaFold.open = !quotaFold.open"
        @keydown.space.prevent="quotaFold.open = !quotaFold.open">
      额度<span class="fold-caret">{{ quotaFold.open ? '▾' : '▸' }}</span>
      <em v-if="!quotaFold.open">{{ quotaBrief }}</em>
    </h3>
    <div v-if="quotaFold.open" class="quota">
      <label class="field row">
        <span class="label">额度总量</span>
        <input class="num" type="number" min="0" step="1" :value="cfg.quotaTotal"
               @change="emit('patch', { quotaTotal: Number(($event.target as HTMLInputElement).value) })" />
        <span class="num-text">{{ usageCurrency === 'CNY' ? '元' : '美元' }}</span>
        <select class="quota-reset" :value="cfg.quotaReset" @change="emit('patch', { quotaReset: ($event.target as HTMLSelectElement).value })">
          <option value="monthly">每月重置</option>
          <option value="daily">每日重置</option>
          <option value="never">不重置</option>
        </select>
      </label>
      <template v-if="cfg.quotaTotal > 0">
        <div class="quota-line">
          {{ quotaPeriodText }} <strong>{{ fmtMoney(quotaUsed) }}</strong> / {{ fmtMoney(cfg.quotaTotal) }}
          · 剩余 <strong>{{ fmtMoney(quotaLeft) }}</strong>（{{ quotaPct }}%）
        </div>
        <div class="quota-track">
          <div class="quota-fill" :class="{ 'quota-fill-warn': quotaPct >= 90 }" :style="{ width: quotaPct + '%' }"></div>
        </div>
      </template>
      <p v-else class="hint">填「额度总量」后显示进度与剩余（0 = 不显示）；额度仅展示，不影响余额与记账。</p>
    </div>
    <!-- 今日模型占比：模型明细只有平台用量接口会给，因此只在令牌模式显示 -->
    <!-- 今日模型占比（令牌模式）：整块下沉到 views/UsageModelShare.vue -->
    <UsageModelShare v-if="cfg.usageMode === 'token'"
                     :rows="todayModels"
                     :loading="modelsLoading"
                     :err="modelsErr"
                     :sum="modelsSum"
                     :time-text="modelsTimeText"
                     :label-of="modelLabel"
                     :pct-of="modelPct"
                     :colors="MODEL_COLORS"
                     :fmt-money="fmtMoney" />
    <p v-if="cfg.usageMode === 'ledger' && todayAdjust > 0" class="hint adjust-note">
      今日另有 <strong>{{ fmtMoney(todayAdjust) }}</strong> 余额变动未计入用量<template v-if="lastAdjustWhy">（{{ lastAdjustWhy }}<template v-if="adjustTimeText">，{{ adjustTimeText }}</template>）</template>；如确为消费可用下方校准补回。
    </p>
    <div v-if="cfg.usageMode === 'ledger'" class="calibrate-row">
      <span class="calibrate-label">校准今日已用</span>
      <input class="num calibrate-input" type="number" min="0" step="0.01"
             v-model.number="calibrateInput" placeholder="实际金额" @keyup.enter="!isImeComposing($event) && calibrateToday()" />
      <button class="export-btn utils-btn utils-outline" :disabled="calibrateInputEmpty" @click="calibrateToday">校准</button>
    </div>
    <p v-else class="hint">当前为「平台令牌」用量模式，今日已用以平台返回为准，无需校准。</p>
    <p v-if="calibrateFlash.msg" class="msg" :class="msgCls(calibrateFlash)">{{ calibrateFlash.msg }}</p>
    <p v-if="exportFlash.msg" class="msg" :class="msgCls(exportFlash)">{{ exportFlash.msg }}</p>
    <p v-if="importFlash.msg" class="msg" :class="msgCls(importFlash)">{{ importFlash.msg }}</p>
    </template>
  </section>
</template>

<style scoped>
/* 设计令牌来自 main.css 的 :root。通用控件样式已由 main.css 统一提供（全局唯一来源），
   本组件只留自身特有的控件样式。utils 档位配色与 .link-btn
   基类也已在 main.css，此处不再留副本。
   趋势柱状图那套（.chart / .bar-* / .chart-axis / .grid-line / .chart-dense / .chart-ultra）
   也已在 main.css 作**唯一来源** —— 不再各文件各抄一份，超密档阈值差异由
   UsageChart 的 ultraThreshold prop 表达（本卡传 90）。 */

/* 卡头的 .head-actions 与分段标题 .group-title 已上提到 main.css（唯一来源），此处不留副本 */
.range-tabs {
  display: flex;
  gap: 4px;
}
.range-tab {
  flex: 1 1 0;
  text-align: center;
}
.export-btn {
  cursor: pointer;
}
.export-btn:hover:not(:disabled) {
  color: var(--fg);
  border-color: var(--accent);
}

/* 输入框 / 下拉 / 数值框的表单控件基类已上提 main.css（全局唯一来源），
   此处不再留副本。 */

/* 分段标题 .group-title 已上提到 main.css（唯一来源），此处不留副本 */

.month-sum {
  margin-top: 6px;
}
.month-sum strong {
  color: var(--fg);
  font-weight: 600;
}
/* 账本明细：折叠区 + 按日展开的异常变动 / 校准记录 */
.detail {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px solid var(--line);
}
.detail-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.detail-toggle {
  cursor: pointer;
}
.detail-toggle:hover {
  color: var(--fg);
  border-color: var(--accent);
}
.detail-search {
  flex: 1;
  min-width: 160px;
  padding: 4px 9px;
  font-size: 12px;
  border-radius: 8px;
  border: 1px solid var(--line);
  background: var(--input-bg);
  color: var(--fg);
}
/* 类型筛选下拉：全局 select 是 width:100%，这里必须收回成自动宽度，
   否则它会把同一行的检索框挤成一条 */
.detail-kind {
  width: auto;
  flex: 0 0 auto;
  padding: 4px 8px;
  font-size: 12px;
  border-radius: 8px;
}
.detail-sum {
  margin: 0;
}
.detail-day {
  margin-top: 8px;
  border-radius: 8px;
  border: 1px solid var(--line);
  overflow: hidden;
}
.detail-day-row {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 10px;
  font-size: 12px;
  cursor: pointer;
}
.detail-day-row:hover {
  background: var(--input-bg);
}
.detail-caret {
  width: 10px;
  color: var(--fg-faint);
}
.detail-date {
  color: var(--fg-dim);
  font-variant-numeric: tabular-nums;
}
.detail-usage {
  color: var(--fg);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.detail-tags {
  margin-left: auto;
  display: flex;
  gap: 6px;
}
.detail-tag {
  padding: 1px 7px;
  border-radius: 6px;
  font-size: 11px;
  background: rgba(224, 67, 63, 0.12);
  color: var(--err);
}
.detail-tag-mute {
  background: rgba(127, 127, 127, 0.16);
  color: var(--fg-faint);
}
.detail-entries {
  padding: 4px 10px 8px 28px;
  border-top: 1px solid var(--line);
  background: var(--input-bg);
  max-height: 200px;
  overflow: auto;
  scrollbar-gutter: stable;
}
.detail-entry {
  display: flex;
  gap: 8px;
  padding: 3px 0;
  font-size: 12px;
  color: var(--fg-dim);
}
.detail-time {
  color: var(--fg-faint);
  font-variant-numeric: tabular-nums;
}
.adjust-note strong {
  color: var(--err);
  font-weight: 600;
}
.calibrate-row {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 10px;
}
.calibrate-label {
  font-size: 12px;
  color: var(--fg-dim);
  white-space: nowrap;
}
.calibrate-input {
  width: 110px;
}
/* 额度（资源包 / 订阅）：进度条沿用趋势柱的蓝色系，用色阶区分是否接近用尽 */
.quota {
  margin-top: 10px;
  padding-top: 10px;
  border-top: 1px dashed var(--line);
}
.quota-reset {
  margin-left: 8px;
}
.quota-line {
  font-size: 12px;
  color: var(--fg-dim);
}
.quota-track {
  margin-top: 6px;
  height: 10px;
  background: var(--track);
  border-radius: 5px;
  overflow: hidden;
}
.quota-fill {
  height: 100%;
  background: linear-gradient(90deg, #6f8ad6, var(--accent));
  border-radius: 5px;
  transition: width 0.3s ease;
}
.quota-fill-warn {
  background: linear-gradient(90deg, #e0a45c, #d9534f);
}
</style>

<script setup lang="ts">
import { computed, onUnmounted } from 'vue'
import { useFold } from '../composables/useFold'
import { msgCls, useFlashShow } from '../composables/useFlash'
// 上下班时间字段：原生 time 输入框的显示格式跟系统 locale 走、插件没法强制 12 / 24 小时制，
// 故用自定义控件（小时下拉 + 分钟 + 上午/下午），契约仍是 24h 的 'HH:MM'
import TimeField from '../components/TimeField.vue'

// 「下班倒计时」整卡：显示形态由宿主 / 浮动页决定，本卡只写配置（不直接改挂件）。
// 所有取值都走现有 patch 链路（defaultConfig / readConfig / writeConfig / patchConfig 四处同步）。
const props = defineProps<{
  // 挂件配置整体传入：本卡只读写 offwork* 键，落盘统一走 emit('patch')
  cfg: any
}>()
const emit = defineEmits<{
  (e: 'patch', p: Record<string, any>): void
}>()

// 整卡折叠：默认展开，与 FOLD_DEFAULTS.offwork 一致（test/display.test.mjs 会比对）
const cardFold = useFold('offwork', true)

// 顺序按周一到周日；0 = 周日（与 Date.getDay() 一致，配置里也用这个编号）
const WEEK_ITEMS = [
  { v: 1, label: '周一' },
  { v: 2, label: '周二' },
  { v: 3, label: '周三' },
  { v: 4, label: '周四' },
  { v: 5, label: '周五' },
  { v: 6, label: '周六' },
  { v: 0, label: '周日' },
]
const PAY_DAYS = Array.from({ length: 31 }, (_, i) => i + 1)

// 12 / 24 小时制展示（摘要与提示文案用）：口径与宿主 lib/offwork.js#fmtClock 一致 ——
// 设置页拿不到 preload 源码，这里只做同一套格式化，配置里始终存 24h 的 'HH:MM'。
function fmtClock(hm: string, clock12: boolean) {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(hm || ''))
  if (!m) return String(hm || '')
  const h = Number(m[1])
  if (!clock12) return (h < 10 ? '0' : '') + h + ':' + m[2]
  const hh = h % 12 === 0 ? 12 : h % 12
  return (h < 12 ? '上午 ' : '下午 ') + hh + ':' + m[2]
}
const clock12 = computed(() => props.cfg.offworkClock12 === true)
const clockSpan = computed(() => fmtClock(props.cfg.offworkStart, clock12.value) + '–' + fmtClock(props.cfg.offworkEnd, clock12.value))
function onClockChange(e: Event) {
  emit('patch', { offworkClock12: (e.target as HTMLSelectElement).value === '12' })
}

// 时薪校验的回执：沿用设置页统一的 Flash 机制（class="msg" + msgCls），不新造 toast。
// 4 秒自动消失：这一行只在「输入被拒」时出现，正常保存不打扰。
const WAGE_MAX = 100000
const { flash: wageFlash, show: wageFlashShow, stop: wageFlashStop } = useFlashShow(4000)
onUnmounted(() => wageFlashStop())

// 时薪（元/小时）：只接受正数、最多两位小数、≤ WAGE_MAX；非法输入**不落盘**，
// 输入框回退到已保存的值并给出明确提示。空 = 清除配置（挂件不再显示「今日已赚」）。
// 口径与宿主 lib/offwork.js#normWage / store.js#patchConfig 一致。
function onWage(e: Event) {
  const el = e.target as HTMLInputElement
  const raw = el.value.trim()
  if (!raw) {
    wageFlash.msg = ''
    emit('patch', { offworkHourlyWage: 0 })
    return
  }
  const n = Number(raw)
  const valid = /^\d+(\.\d{1,2})?$/.test(raw) && n > 0 && n <= WAGE_MAX
  if (!valid) {
    wageFlashShow(`时薪需为大于 0、不超过 ${WAGE_MAX} 且最多两位小数的数字；本次未保存`, true)
    // 回退到已保存的值：否则输入框里会留着一个没生效的数，用户以为已经改了
    el.value = props.cfg.offworkHourlyWage > 0 ? String(props.cfg.offworkHourlyWage) : ''
    return
  }
  wageFlash.msg = ''
  emit('patch', { offworkHourlyWage: Math.round(n * 100) / 100 })
}

function onCheck(key: string, e: Event) {
  emit('patch', { [key]: (e.target as HTMLInputElement).checked })
}
// TimeField 回传的已是 24h 'HH:MM'，直接落配置（归一仍由宿主 normHm 兜底）
function onTime(key: string, v: string) {
  emit('patch', { [key]: v })
}
function onPaydayDay(e: Event) {
  emit('patch', { offworkPaydayDay: Number((e.target as HTMLSelectElement).value) })
}
function isWorkday(d: number) {
  return Array.isArray(props.cfg.offworkDays) && props.cfg.offworkDays.includes(d)
}
// 至少保留一天：与宿主 patchConfig 的 normDays 兜底同一口径（取消最后一天不生效）
function toggleDay(d: number) {
  const cur: number[] = Array.isArray(props.cfg.offworkDays) ? props.cfg.offworkDays : [1, 2, 3, 4, 5]
  let next = cur.includes(d) ? cur.filter((x) => x !== d) : cur.concat(d)
  next = Array.from(new Set(next)).sort((a, b) => a - b)
  if (!next.length) return
  emit('patch', { offworkDays: next })
}
</script>

<template>
  <!-- [用量] 下班倒计时：可开关的独立展示形态，关闭时挂件完全走原路径 -->
  <section class="card" data-search="offwork">
    <div class="card-head">
      <h2 class="card-toggle" @click="cardFold.open = !cardFold.open">
        <span class="caret">{{ cardFold.open ? '▾' : '▸' }}</span>下班倒计时
        <span v-if="!cardFold.open" class="card-sum">
          {{ cfg.offworkOn ? '已开启 · ' + clockSpan : '未开启' }}
        </span>
      </h2>
    </div>
    <template v-if="cardFold.open">
      <label class="field row check">
        <span class="label">开启下班倒计时</span>
        <input type="checkbox" :checked="cfg.offworkOn" @change="onCheck('offworkOn', $event)" />
      </label>
      <p class="hint">
        开启后气泡队列末尾多一张「倒计时页」：首行如「下班 08:12:34」，说明行显示目标时刻（如「18:00 下班」，下班后改「距上班 明天 09:00」），其余照常；第一张仍是步骤页，不与报时冲突；关闭后与未开启一致。
      </p>

      <div class="field row">
        <span class="label">上班时间</span>
        <TimeField :model-value="cfg.offworkStart" :clock12="clock12" @update:model-value="onTime('offworkStart', $event)" />
      </div>
      <!-- 跨日班说明并进「下班时间」行内：原先独立成段夹在「上下班时间」与「工作日」之间，
           读起来像工作日的一部分；它其实只解释「下班早于上班」这一种填法 -->
      <div class="field row">
        <span class="label">下班时间 <em>（早于上班按跨日班，如 22:00–次日 06:00）</em></span>
        <TimeField :model-value="cfg.offworkEnd" :clock12="clock12" @update:model-value="onTime('offworkEnd', $event)" />
      </div>

      <div class="field row">
        <span class="label">时间格式</span>
        <select :value="clock12 ? '12' : '24'" @change="onClockChange">
          <option value="24">24 小时制（18:00）</option>
          <option value="12">12 小时制（下午 6:00）</option>
        </select>
      </div>
      <p class="hint">
        影响上下班时间输入框的显示（12 小时制为「6:00 下午」）、挂件倒计时页的目标时刻与本卡摘要；配置里始终按 24 小时制保存，切换不会改动已设的时间。
      </p>

      <div class="field">
        <span class="label">工作日</span>
        <div class="day-row">
          <button
            v-for="d in WEEK_ITEMS"
            :key="d.v"
            type="button"
            class="day-chip"
            :class="{ on: isWorkday(d.v) }"
            :aria-pressed="isWorkday(d.v) ? 'true' : 'false'"
            @click="toggleDay(d.v)"
          >{{ d.label }}</button>
        </div>
      </div>
      <p class="hint">默认周一至周五；至少保留一天（取消最后一天不会生效）。</p>

      <div class="field row">
        <span class="label">时薪 <em>（元/小时，用于估算「今日已赚」）</em></span>
        <input
          class="time wage"
          type="number"
          min="0.01"
          :max="WAGE_MAX"
          step="0.01"
          :value="cfg.offworkHourlyWage > 0 ? String(cfg.offworkHourlyWage) : ''"
          placeholder="留空不显示"
          @change="onWage"
        />
      </div>
      <p class="hint">
        按「时薪 × 今日已工作小时」估算「今日已赚」（需开启倒计时），仅工作日上班时段递增、下班后封顶；非真实工资，不含月薪折算与个税社保；留空不显示。
      </p>
      <p v-if="wageFlash.msg" class="msg" :class="msgCls(wageFlash)">{{ wageFlash.msg }}</p>

      <label class="field row check">
        <span class="label">显示秒 <em>（关闭后只显示 hh:mm）</em></span>
        <input type="checkbox" :checked="cfg.offworkShowSec" @change="onCheck('offworkShowSec', $event)" />
      </label>

      <label class="field row check">
        <span class="label">挂件外圈进度圈 <em>（关掉只看倒计时页细条）</em></span>
        <input type="checkbox" :checked="cfg.offworkRing" @change="onCheck('offworkRing', $event)" />
      </label>

      <label class="field row check">
        <span class="label">上班倒计时圈 <em>（需开外圈；仅假期末与上班当天亮；绿色，最后 10 分钟转琥珀）</em></span>
        <input type="checkbox" :checked="cfg.offworkBeforeRing" @change="onCheck('offworkBeforeRing', $event)" />
      </label>

      <label class="field row check">
        <span class="label">附加「距周末」<em>（周六日显示「周末进行中」）</em></span>
        <input type="checkbox" :checked="cfg.offworkWeekendOn" @change="onCheck('offworkWeekendOn', $event)" />
      </label>
      <label class="field row check">
        <span class="label">附加「距发薪日」</span>
        <input type="checkbox" :checked="cfg.offworkPaydayOn" @change="onCheck('offworkPaydayOn', $event)" />
      </label>
      <label v-if="cfg.offworkPaydayOn" class="field row">
        <span class="label">每月发薪日</span>
        <select :value="String(cfg.offworkPaydayDay)" @change="onPaydayDay($event)">
          <option v-for="d in PAY_DAYS" :key="d" :value="String(d)">第 {{ d }} 天</option>
        </select>
      </label>

      <p class="hint">
        附加项接在「今日已用 ¥x」后以「·」分隔；只占两行，放不下按「距周末 → 距发薪 → 今日已赚」整项丢弃。临近下班（最后 30 / 10 分钟）标题行轻变色，不弹窗、不响铃。
      </p>
    </template>
  </section>
</template>

<style scoped>
/* 时薪输入框沿用 .time 的宽度 / 边框口径（上下班时间已改用 TimeField 自定义控件） */
.time {
  width: 96px;
  padding: 5px 6px;
  font-size: 13px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: transparent;
  color: inherit;
}
/* 时薪要容纳 100000.00 这类上限值，比时间输入宽一点 */
.wage {
  width: 118px;
}
.day-row {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
  margin-top: 6px;
}
.day-chip {
  padding: 3px 10px;
  font-size: 12px;
  line-height: 1.6;
  color: inherit;
  background: transparent;
  border: 1px solid var(--line);
  border-radius: 999px;
  cursor: pointer;
}
.day-chip.on {
  color: var(--accent);
  border-color: var(--accent);
  background: var(--accent-weak);
}
</style>

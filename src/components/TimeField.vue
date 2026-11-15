<script setup lang="ts">
import { computed } from 'vue'

// 时间字段（HH:MM）：24 小时制用 0–23 小时；12 小时制拆成「1–12 小时 + 上午/下午」。
//
// 为什么不用原生 <input type="time">：它的显示格式由系统 / 浏览器 locale 决定，插件没法强制
// 12 / 24 小时制 —— 用户在系统里设了 12 小时制时，即使插件选了 24 小时制，原生控件照样显示
// AM/PM。这里用「小时下拉 + 分钟输入（+ 上午/下午下拉）」把显示口径握在自己手里。
//
// 对外契约：modelValue 始终是 24 小时制的 'HH:MM'（与宿主配置一致），本组件只做显示层换算。
const props = defineProps<{
  // 24 小时制 'HH:MM'
  modelValue: string
  // true = 12 小时制显示
  clock12: boolean
}>()
const emit = defineEmits<{
  (e: 'update:modelValue', v: string): void
}>()

const HOURS_24 = Array.from({ length: 24 }, (_, i) => i)
const HOURS_12 = Array.from({ length: 12 }, (_, i) => i + 1)
const HOURS = computed(() => (props.clock12 ? HOURS_12 : HOURS_24))

function pad2(n: number) {
  return (n < 10 ? '0' : '') + n
}

// 解析失败按 09:00 兜底（与宿主 normHm 的默认上下班时间一致，不会把用户输入清成 0 点）
const parsed = computed(() => {
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(props.modelValue || ''))
  const h = m ? Math.min(23, Math.max(0, Number(m[1]))) : 9
  const min = m ? Math.min(59, Math.max(0, Number(m[2]))) : 0
  return { h, min }
})
// 12 小时制的「钟面小时」：0 点与 12 点都显示 12
const hourShown = computed(() => (props.clock12 ? (parsed.value.h % 12 === 0 ? 12 : parsed.value.h % 12) : parsed.value.h))
const ampm = computed(() => (parsed.value.h < 12 ? 'am' : 'pm'))

function commit(h: number, min: number) {
  const hh = Math.min(23, Math.max(0, Math.round(h)))
  const mm = Math.min(59, Math.max(0, Math.round(min)))
  emit('update:modelValue', pad2(hh) + ':' + pad2(mm))
}
function onHour(e: Event) {
  const v = Number((e.target as HTMLSelectElement).value)
  if (!props.clock12) { commit(v, parsed.value.min); return }
  const base = v % 12
  commit(ampm.value === 'pm' ? base + 12 : base, parsed.value.min)
}
function onMin(e: Event) {
  const el = e.target as HTMLInputElement
  const n = Number(el.value)
  // 清空 / 非法：回落到当前分钟（输入途中不该被强行改成 0）；超界由 commit 夹住
  const min = el.value === '' || !isFinite(n) ? parsed.value.min : n
  const mm = Math.min(59, Math.max(0, Math.round(min)))
  // 手动回写：值被夹到原值时 props 不变，Vue 不会重写 DOM，输入框会留着 "65" 这种非法显示
  el.value = String(mm)
  commit(parsed.value.h, mm)
}
function onAmpm(e: Event) {
  const pm = (e.target as HTMLSelectElement).value === 'pm'
  commit((parsed.value.h % 12) + (pm ? 12 : 0), parsed.value.min)
}
</script>

<template>
  <span class="time-field">
    <select class="tf-sel" :value="String(hourShown)" aria-label="小时" @change="onHour">
      <option v-for="h in HOURS" :key="h" :value="String(h)">{{ clock12 ? h : pad2(h) }}</option>
    </select>
    <span class="tf-colon">:</span>
    <input
      class="tf-min"
      type="number"
      min="0"
      max="59"
      step="1"
      :value="parsed.min"
      aria-label="分钟"
      @change="onMin"
    />
    <select v-if="clock12" class="tf-sel tf-ampm" :value="ampm" aria-label="上午或下午" @change="onAmpm">
      <option value="am">上午</option>
      <option value="pm">下午</option>
    </select>
  </span>
</template>

<style scoped>
/* 表单控件基类（边框 / 圆角 / 底色 / 字号）由 main.css 统一提供，这里只定尺寸与排版 */
.time-field {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.tf-sel {
  width: 62px;
  padding: 5px 4px;
  font-size: 13px;
}
.tf-ampm {
  width: 70px;
}
.tf-colon {
  font-size: 13px;
  color: var(--fg-dim);
}
.tf-min {
  width: 56px;
  padding: 5px 6px;
  font-size: 13px;
  text-align: center;
}
/* 分钟框的上下箭头在这么窄的框里只会挤字，直接收掉（键盘上下键仍可用） */
.tf-min::-webkit-inner-spin-button,
.tf-min::-webkit-outer-spin-button {
  -webkit-appearance: none;
  margin: 0;
}
</style>

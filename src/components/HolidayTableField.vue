<script lang="ts" setup>
import { computed, ref } from 'vue'
import { msgCls, type Flash } from '../composables/useFlash'
import type { HolidayStatus, WhaleServices } from '../types/services'

// 「挂件外观 → 气泡配色与文案」里的法定节假日表（峰谷判定的依据）：内置表 + 可选的联网覆盖层。
// 默认零网络，只有点「更新」才拉当年 + 次年（数据源 chinese-days）。原先整块内联在 LookView.vue，
// 拆出来是因为那张卡已顶到体积棘轮基线，而这块自成闭环（状态 + 两个动作 + 一句状态行），搬走不动别处。
const props = defineProps<{
  // 宿主 API（父级注入）：本块只用 holidayStatus / holidayUpdate / holidayClear
  services: Partial<WhaleServices>
}>()

const holiday = ref<HolidayStatus | null>(null)
const holidayBusy = ref(false)
const holidayFlash = ref<Flash | null>(null)
function refreshHoliday() {
  try {
    holiday.value = props.services.holidayStatus?.() || null
  } catch { holiday.value = null }
}
refreshHoliday()
async function onHolidayUpdate() {
  if (holidayBusy.value) return
  holidayBusy.value = true
  holidayFlash.value = null
  try {
    const r = await props.services.holidayUpdate?.()
    if (r && r.ok) {
      const years = (r.years || []).join('、')
      const extra = (r.failed && r.failed.length) ? `；${r.failed.join('、')} 年暂未发布（可稍后再更新）` : ''
      holidayFlash.value = { msg: `已更新：${years} 年全年 ${r.total || 0} 天${extra}`, err: !!(r.failed && r.failed.length) }
    } else {
      holidayFlash.value = { msg: (r && r.error) || '更新失败，请检查网络后重试', err: true }
    }
  } catch (err: any) {
    holidayFlash.value = { msg: '更新失败：' + String((err && err.message) || err || '未知错误'), err: true }
  } finally {
    holidayBusy.value = false
    refreshHoliday()
  }
}
function onHolidayClear() {
  try { props.services.holidayClear?.() } catch (err) {}
  holidayFlash.value = { msg: '已回到内置节假日表', err: false }
  refreshHoliday()
}
// 状态行：已更新显示覆盖年份 + 整表天数 + 拉取时间；未更新提示当前只有内置年份。
// 「N 天」说的是该年整张节假日表的天数（7 个假期加起来），与今天是否是节假日无关：
// 原先写成「覆盖 2026 年，共 33 天」时，用户会把它读成「针对今天更新了 33 天」，
// 进而怀疑「今天凭什么算节假日」（2026-10-08 实际是节后上班日）。用「全年」点明范围即可。
// 内置表 vs 联网覆盖层。联网那条必须写明「会向谁发请求」：隐私页有总述，但用户在按钮旁最需要当场知道，否则会以为点一下纯本地计算。源清单唯一副本在 preload/lib/holidays.js#SOURCES（jsDelivr ×2 + gh-proxy），这里只写域名。
const holidayNote = computed(() => {
  const h = holiday.value
  if (!h) return ''
  if (!h.updated) return `当前使用内置表（${h.builtinYears.join('、')} 年）；点「更新」会联网向 jsDelivr 与 GitHub 代理取当年放假日`
  const at = h.fetchedAt ? new Date(h.fetchedAt * 1000).toLocaleString() : ''
  return `已更新：${h.years.join('、')} 年全年 ${h.total} 天${at ? '（' + at + '）' : ''}`
})
</script>

<template>
  <div class="field">
    <div class="holiday-head">
      <span class="label">法定节假日表</span>
      <button class="link-btn utils-btn utils-secondary" :disabled="holidayBusy"
              @click="onHolidayUpdate">{{ holidayBusy ? '更新中…' : '更新节假日表' }}</button>
      <button v-if="holiday && holiday.updated" class="link-btn utils-btn utils-secondary"
              @click="onHolidayClear">恢复内置表</button>
    </div>
    <p class="hint holiday-note">{{ holidayNote }}（表内日期全天谷价）</p>
    <p v-if="holidayFlash" class="hint" :class="msgCls(holidayFlash)">{{ holidayFlash.msg }}</p>
  </div>
</template>

<style scoped>
/* 设计令牌（--fg / --accent / --line 等）来自 main.css 的 :root；.hint / .label / utils 档位按钮的
   样式也都在那里。本块只留自己的布局：标题行左侧文字 + 右侧操作按钮，状态说明行留小间距。 */
.holiday-head {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
}
.holiday-head .label {
  margin-right: auto;
}
.holiday-note {
  margin: 6px 0 0;
}
</style>

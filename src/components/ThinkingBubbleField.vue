<script lang="ts" setup>
import { computed, onBeforeUnmount, ref } from 'vue'
import { msgCls, type Flash } from '../composables/useFlash'
import type { WhaleServices } from '../types/services'

// 「思考气泡」总开关（cfg.bubbleOn）的唯一渲染件 —— 只挂「挂件外观」卡。
//
// 它曾经有两个入口：外观卡面 + 「按压气泡（自定义泡泡）」卡（2026-10-06 拆卡时复制的一份，
// 用意是让「试播到挂件」被总闸挡住时能当场解闸）。2026-11-29 撤掉次入口，理由是总闸被顶开的
// 机制（见下）让它在按压气泡开着时只能置灰，而它还能用的场景（按压气泡也关着）里，
// 主入口就在同一 Tab 上一屏内 —— 留一个灰掉的副本只会持续引出「为什么两个」的疑问。
// 本组件因此只服务一个调用点：参数保持最少，不再有 mirror / preview 这类「按入口分叉」的开关。
//
// 说明分四态。判据是「按压气泡」是否启用（cfg.bubble.on）—— 它会把总闸顶开，见下。
//   · 按压气泡开：总闸**恒为真**。挂件页 onConfig 的顺序是先按 cfg.bubbleOn 赋值（floating-page
//     `if (typeof cfg.bubbleOn === 'boolean')`），再由 bubble 块执行 `if (bubbleModelOn) bubbleOn = true`。
//     后者在每次配置推送时都跑，所以这里拨下去会落盘、但挂件立刻无视 —— 用户看到的就是「没反应」。
//     2026-11-29 起不再让用户拨一个无效开关：modelOn 时复选框置灰，说明里给「先关按压气泡」这条出路。
//     （这条顶开是刻意的：只开按压气泡却没总闸时，点鲸鱼什么都不弹，像开关坏了。）
//   · 总闸关：所有气泡类反馈一起停 —— 与挂件页 showNormalBubble 开头的 `if (!bubbleOn) return`
//     同口径，提醒 / 峰谷 / 计时气泡与到点旁的动作条都跟着消失，只剩系统通知。
//   · 总闸开 + 按压气泡关：走常规三行（首行报时或模型名 / 主行金额 / 底行今日已用）。
const props = defineProps<{
  // 当前值（cfg.bubbleOn）
  value: boolean
  // 「按压气泡」是否启用（cfg.bubble.on === true）：为真时总闸被顶开，本开关置灰
  modelOn?: boolean
  // 当前气泡配色 id：预览会按它弹，缺省由挂件回落到默认主题
  theme?: string
  // 宿主 API：只用「在挂件上弹一次」这一条通道（themePreview）
  services: Partial<WhaleServices>
}>()
const emit = defineEmits<{ (e: 'change', v: boolean): void }>()

const flash = ref<Flash | null>(null)
function onToggle(e: Event) {
  flash.value = null
  emit('change', (e.target as HTMLInputElement).checked)
}

// 「在挂件上弹一次」复用宿主的气泡配色预览通道（whale:cmd → theme-preview）：它本来就是
// 「临时换主题并把气泡真弹出来，3.2s 后收回、不写配置」，拿来看「开着会是什么样」正好够用。
// 不新开 IPC：预览链路（窗口可见性判断、页面侧 force 绕过总闸、到点回落）已经齐了，
// 再复制一份只会多一条没人维护的分支。
const busy = ref(false)
let busyTimer: number | undefined
onBeforeUnmount(() => { if (busyTimer !== undefined) window.clearTimeout(busyTimer) })
function onPreview() {
  flash.value = null
  // 用方法调用形式（不要先解构出 fn）：宿主门面上这些方法是按 `this` 转发的
  const svc = props.services
  if (typeof svc?.themePreview !== 'function') {
    flash.value = { msg: '当前环境没有挂件预览通道，改完直接看挂件即可', err: true }
    return
  }
  try {
    const r = svc.themePreview({ theme: props.theme || '', ms: 3200 })
    // ok:false 只有一因：挂件窗口不可见（宿主探不到可见性时按可见处理），原因原样带回给用户
    if (r && r.ok === false) {
      flash.value = { msg: r.error || '发不出去，挂件可能没显示', err: true }
      return
    }
    busy.value = true
    if (busyTimer !== undefined) window.clearTimeout(busyTimer)
    busyTimer = window.setTimeout(() => { busy.value = false }, 1500)
  } catch (err: any) {
    flash.value = { msg: '预览失败：' + String((err && err.message) || err), err: true }
  }
}

const note = computed(() => {
  // 按压气泡开着时总闸被它顶开：这个开关拨下去不生效，如实说出来并给出路，别让人以为开关坏了
  if (props.modelOn) {
    return props.value
      ? '「按压气泡」开着时气泡总闸恒为开，气泡内容由它的队列决定，这里改不了；想单独控制这个闸，先关掉「按压气泡」。'
      : '暂不生效：只要「按压气泡」开着，挂件每次收到配置都会把气泡总闸顶开。要让它真正管用，先关掉「按压气泡」。'
  }
  if (!props.value) {
    return '已关闭：挂件不再弹气泡 —— 峰谷 / 预算 / 低余额提醒、计时气泡，以及到点后气泡旁的「休息 / 再来一轮」都不出现，只剩系统通知（若开着）。'
  }
  return '开着时随余额刷新弹一次：首行报时或模型名、主行金额、底行今日已用。'
})
</script>

<template>
  <div class="think-bubble">
    <label class="field row check">
      <span class="label">思考气泡 <em>（挂件上随余额刷新弹出的那排气泡）</em></span>
      <input type="checkbox" :checked="value" :disabled="modelOn" @change="onToggle" />
    </label>
    <!-- 说明行与预览按钮同一行：按钮靠右，窄卡片里自动换到下一行，不挤压说明文字 -->
    <div class="think-note">
      <p class="hint">{{ note }}</p>
      <button class="link-btn utils-btn utils-secondary" type="button" :disabled="busy"
              :title="busy ? '已把预览发给挂件' : '在挂件上真弹一次，约 3 秒后自己收起，不改设置'"
              @click="onPreview">{{ busy ? '已弹' : '在挂件上弹一次' }}</button>
    </div>
    <p v-if="flash" class="msg" :class="msgCls(flash)">{{ flash.msg }}</p>
  </div>
</template>

<style scoped>
/* 设计令牌（--fg / --accent / --line 等）与 .field / .label / .hint / .msg / utils 档位按钮的样式
   都在全局（main.css → styles/main/**）。本组件只留自己的两处布局。 */

/* .field 自带 margin: 10px 0，说明行紧贴它右侧会给出一致的段间距 */
.think-note {
  display: flex;
  align-items: flex-start;
  gap: 8px 10px;
  flex-wrap: wrap;
}
/* 说明占满剩余宽度、按钮不被说明挤变形；两者都允许换行换位（窄卡片里按钮落下一行） */
.think-note .hint {
  flex: 1 1 200px;
  min-width: 0;
  margin: 0;
}
.think-note .utils-btn {
  flex: 0 0 auto;
  margin: 0;
  white-space: nowrap;
}
</style>

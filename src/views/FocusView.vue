<script lang="ts" setup>
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { msgCls, useFlashShow } from '../composables/useFlash'
import { useFold } from '../composables/useFold'
import { useHotkey } from '../composables/useHotkey'
// 指令名唯一副本：全局快捷键绑的是 plugin.json 的 cmds 文本，构建期交叉校验
import { CMD_TODO } from '../constants/commands'
import { useTodoRemind } from '../composables/useTodoRemind'
import { useTodoUndo } from '../composables/useTodoUndo'
// 待办清单（未完成 / 已完成两张表 + 行内高级设置）整段下沉
import TodoList from './TodoList.vue'
import type {
  TodoItem,
  TodoLimits,
  TodoMutateResult,
  TodoState,
  WhaleServices,
} from '../types/services'

// 「待办与计时」整卡：总开关 + 待办清单（编辑面）。
// 从 App.vue 抽出，沿用各 view 的范式：cfg 只读、落盘一律 emit('patch')；
// 待办是宿主持有的数据，写操作走 services.todo*，读快照走 services.todoGet。
//
// v1.16 起本卡的「统计 / 记录」层（今日几轮、连续天数、专注明细、每日目标）全部下线：
// 那一层要在计时之外额外维护「设目标 → 对齐 → 看进度」的习惯，对绝大多数用户没有决策价值，
// 而「一轮」的判定又严格（只有倒计时走完且非休息、非放弃才算），
// 做了正计时却显示 0 轮反而像没记上。计时与番茄循环不依赖它，关掉照常工作。
// 宿主侧的 focus.js / whale:focus 这一轮先保留不动（数据不丢，可逆），但设置页与挂件不再读。
//
// 挂件里的待办块可直接开始 / 勾选 / 快速添加；改名 / 删除 / 提醒 / 计时方式仍在这里。
const props = defineProps<{
  // 挂件配置整体传入：本卡只读写 todoOn（待办与计时的总开关）
  cfg: any
  // 主窗 preload 注入的宿主 API：按依赖注入传入，避免子组件去读全局
  services: Partial<WhaleServices>
  // 输入法组字守卫（父级统一实现）：组字期间的回车是确认候选词，不能当成提交
  isImeComposing: (e: Event | undefined) => boolean
  // 搜索态：命中时强制展开分区（否则「搜到了统计却看不见统计」，与 TimerView 同口径）
  searchActive: boolean
}>()
const emit = defineEmits<{
  (e: 'patch', p: Record<string, any>): void
}>()

const { flash, show, stop } = useFlashShow(4000)

// 「添加待办」的全局快捷键：绑的是 plugin.json 的指令名（CMD_TODO）。
// 回执走本卡自己的 flash —— 与「挂件窗口」卡共用的那个消息槽在本卡看不见
const { hotkey: todoHotkey } = useHotkey(props.services, CMD_TODO)
function copyTodoCmd() {
  const ok = props.services.copyText?.(CMD_TODO)
  show(ok
    ? `已复制「${CMD_TODO}」，粘贴到 uTools「全局功能」的指令框即可。`
    : `复制失败，请手动输入指令名：${CMD_TODO}`, !ok)
}
function addTodoHotkey() {
  const ok = props.services.redirectHotKeySetting?.(CMD_TODO)
  show(ok
    ? `已跳转 uTools「全局功能」并新增一条待绑定项（指令：${CMD_TODO}），按下组合键即可完成绑定。`
    : '跳转失败，请手动打开 uTools 设置 → 全局功能 添加。', !ok)
}

function onCheckChange(key: string, e: Event) {
  emit('patch', { [key]: (e.target as HTMLInputElement).checked })
}

// —— 分区折叠：只有「今日」与「已完成」两个 ——
// 已完成的待办是「留着对账」的尾巴：勾掉不等于删掉，长期累积会把今天要做的顶到一屏以外，
// 故整体收进一个折叠组，标题上直接报条数。
// 与「计时」卡同一套范式（h3.card-sub-toggle：整行可点 + 三角 + 收起态摘要），
// 折叠态持久化，展开过一次下次还是展开。
// 搜索态另有一套开关（searchFoldClosed）：搜索命中时强制展开，用户仍可在搜索态下自己收起
type FoldKey = 'today' | 'done'
const folds: Record<FoldKey, { open: boolean }> = {
  today: useFold('focusToday', false),
  done: useFold('focusDone', false),
}
const searchFoldClosed = ref<Record<FoldKey, boolean>>({ today: false, done: false })
function foldOpen(key: FoldKey) {
  return props.searchActive ? !searchFoldClosed.value[key] : folds[key].open
}
function toggleFold(key: FoldKey) {
  if (props.searchActive) {
    searchFoldClosed.value = { ...searchFoldClosed.value, [key]: !searchFoldClosed.value[key] }
    return
  }
  folds[key].open = !folds[key].open
}
// 每次进入搜索态都重置：上一轮搜索里手动收起的，不该让这一轮也看不见
watch(() => props.searchActive, (on) => {
  if (on) searchFoldClosed.value = { today: false, done: false }
})

// —— 待办清单 ——
// limits 拿不到（老宿主）时按 null 处理：输入框不加 maxlength，上限交给宿主报错兜底，
// 这里不复制一份 60 / 200 的常量副本（单一来源是宿主 constants.js）
const todo = ref<TodoState>(props.services.todoGet?.() ?? { items: [], focusId: '' })
const limits = ref<TodoLimits | null>(props.services.todoLimits?.() ?? null)

// 所有写操作的统一回填：成功只回填清单（不弹提示，避免每次勾选都闪一行），
// 失败把宿主给的原因原样展示 —— 文案（内容为空 / 条数已达上限 / 条目不存在…）只在宿主维护一份
function applyResult(r?: TodoMutateResult) {
  if (!r) {
    show('当前宿主不支持待办操作', true)
    return
  }
  todo.value = r.todo
  if (!r.ok) show(r.error || '操作失败', true)
}

const newText = ref('')
function onNewInput(e: Event) {
  newText.value = (e.target as HTMLInputElement).value
}
function onAddEnter(e: KeyboardEvent) {
  if (props.isImeComposing(e)) return
  addTodo()
}
function addTodo() {
  const t = newText.value.trim()
  if (!t) return
  const r = props.services.todoAdd?.(t)
  if (!r) {
    show('当前宿主不支持待办操作', true)
    return
  }
  applyResult(r)
  // 失败时保留原文：用户改一改（比如超长被截断）就能再提交，不用重打
  if (r.ok) newText.value = ''
}

// 行内改名：Enter 提交、Esc 取消、失焦提交。
// commitEdit 先清 editingId 再写：Enter 提交后输入框被卸载，若浏览器再补一个 blur，
// 第二次进到这里会因 editingId 为空直接返回，不会重复提交（也不会把 Esc 的取消又提交回去）
const editingId = ref('')
const editingText = ref('')
// 改名输入框的聚焦随「待办清单」一起下沉到 views/TodoList.vue（输入框在那边，ref 也归那边）
function startEdit(it: TodoItem) {
  editingId.value = it.id
  editingText.value = it.text
  openTodo.value[it.id] = false // 改名输入框占整行，高级设置块先收起免得换行错位
}
function onEditInput(e: Event) {
  editingText.value = (e.target as HTMLInputElement).value
}
function onEditEnter(e: KeyboardEvent) {
  if (props.isImeComposing(e)) return
  commitEdit()
}
function commitEdit() {
  const id = editingId.value
  if (!id) return
  editingId.value = ''
  const t = editingText.value.trim()
  const it = todo.value.items.find((x) => x.id === id)
  // 没改或改成空串都不落库：空串在宿主那也会被拒（「内容为空」），这里直接当取消处理
  if (!it || !t || t === it.text) return
  applyResult(props.services.todoRename?.(id, t))
}
function cancelEdit() {
  editingId.value = ''
}

function toggleDone(it: TodoItem, e: Event) {
  applyResult(props.services.todoSetDone?.(it.id, (e.target as HTMLInputElement).checked))
}
// 「开始」按钮文案：这条配了计时方式就叫「开始」，选「不计时」的那条点下去只会挂上专注标记，
// 所以如实叫「专注」—— 按钮文案必须能预告点了会发生什么，不能让人以为会跑一个计时。
function startLabel(it: TodoItem) {
  return it.tm === 'down' || it.tm === 'up' ? '开始' : '专注'
}
// 点「开始」：一次调用就把「设为当前专注 + 让挂件按这条自己的参数启动计时（tm / mins）」做完
// （宿主 todoFocus 的第二个参数 start，见 settings.js）。计时本体在挂件页，
// 设置页不复制一套计时状态。取消专注仍走挂件菜单里「专注中」按钮，或换一条点「开始」。
// ⚠️ 打完卡 / 计时结束不用清 focusId：focusId 只是「这条是当前任务」，到点后挂着是正常的
// （取消专注走挂件菜单）。所以拿它当「专注进行中」的指示灯会一直亮着 —— 那才是 v1.16 之前的毛病。
function startTodo(it: TodoItem) {
  const r = props.services.todoFocus?.(it.id, true)
  if (!r) { show('当前宿主不支持待办操作', true); return }
  applyResult(r)
  if (!r.ok) return
  // 不计时的条目点下去只会挂上专注标记，如实提示一声，别让人以为在跑计时
  if (it.tm !== 'down' && it.tm !== 'up') show('已标记为当前专注（这条设为不计时）')
}

// —— 每条待办自己的计时方式（学番茄 todo）——
// 方式用下拉（倒计时 / 正计时 / 不计时），倒计时再配一个分钟输入框（1–600，默认 25）。
// 不做固定档位：番茄钟的时长本来就因人而异（25 是默认，不是唯一），档位下拉会逼用户
// 为了 30 分钟去挂件菜单里改全局目标
const TIMER_MODES: Array<{ v: 'down' | 'up' | ''; label: string }> = [
  { v: 'down', label: '倒计时' },
  { v: 'up', label: '正计时' },
  { v: '', label: '不计时' },
]
function setTodoTimerMode(it: TodoItem, e: Event) {
  const tm = (e.target as HTMLSelectElement).value as 'down' | 'up' | ''
  applyResult(props.services.todoSetTimer?.(it.id, tm, Number(it.mins) || 25))
}
function setTodoTimerMins(it: TodoItem, e: Event) {
  const n = Math.max(1, Math.min(600, Math.round(Number((e.target as HTMLInputElement).value) || 25)))
  applyResult(props.services.todoSetTimer?.(it.id, it.tm === 'up' || it.tm === '' ? it.tm : 'down', n))
}

// —— 到点提醒 ——
// 整段（频次 / 周几 / 时刻换算 / 收起态摘要）已沉到 composables/useTodoRemind.ts；
// 写回仍走宿主 todoSetDue，回填交给 applyResult。
const {
  REMIND_KINDS, WEEK_DAYS, remindOpen,
  onRemindToggle, onRemindKind, onRemindDow, onRemindTime, remindShown, remindBrief, toggleRemind,
} = useTodoRemind({
  getServices: () => props.services,
  mutate: (r) => applyResult(r),
})

// —— 行内折叠：高级设置默认收起，折叠态用一行摘要兜住非默认值 ——
const openTodo = ref<Record<string, boolean>>({})
function toggleTodoMore(it: TodoItem) {
  openTodo.value[it.id] = !openTodo.value[it.id]
}
// 折叠态摘要：提醒部分由 useTodoRemind 的 remindBrief 提供，这里只拼计时方式
function todoBrief(it: TodoItem): string {
  const parts: string[] = []
  if (it.tm === 'down') parts.push(`倒计时 ${it.mins} 分`)
  else if (it.tm === 'up') parts.push('正计时')
  // 提醒的摘要归提醒那一行自己（remindBrief），这里不重复，否则收起态会出现两次「提醒 …」
  return parts.join(' · ')
}

// 「今日」区折叠：总开关配一次就不动，日常进这张卡是为了写待办；
// 收起态直接说出开没开 —— 早先这块常驻在卡头，把单条待办推到一屏以外
const todayBrief = computed(() => {
  return props.cfg.todoOn ? '已开启 · 挂件里显示待办与计时入口' : '未开启 · 挂件里不显示待办'
})
function removeTodo(it: TodoItem) {
  if (editingId.value === it.id) editingId.value = ''
  const r = props.services.todoRemove?.(it.id)
  applyResult(r)
  // 只有真删掉才给撤回入口；宿主失败（条目已不存在 / 写盘失败）时不再提「已删除」
  if (r && r.ok) showUndo(it)
}

// —— 删除撤回 ——
// 整段（8 秒倒计时 / 悬停暂停 / 撤回调用 / 卸载清理）已沉到 composables/useTodoUndo.ts；
// 删除仍由宿主立即执行，这里只负责撤回条的生命周期。
const { undo, dismissUndo, showUndo, pauseUndo, resumeUndo, undoRemove } = useTodoUndo({
  getServices: () => props.services,
  show: (msg, err) => show(msg, err),
  mutate: (r) => applyResult(r),
})
function clearDone() {
  applyResult(props.services.todoClearDone?.())
}

// 未完成与已完成分开渲染。已完成项长期累积（勾掉不等于删掉），混在同一张列表里
// 会把今天要做的事一路顶下去 —— 所以已完成整体收进一个折叠组，标题上直接报条数
const openTodoList = computed(() => todo.value.items.filter((x) => !x.done))
const doneList = computed(() => todo.value.items.filter((x) => x.done))
const doneCount = computed(() => doneList.value.length)

// 高级设置里的「提醒」折叠态已随 useTodoRemind 搬走（remindOpen / toggleRemind）。

// 订阅宿主推送：挂件里勾选 / 设为专注，都会让本页立刻跟上。
// v1.16 起不再订阅 onFocusChange —— 本页已不显示轮次与明细，计时结束无需刷新这里
let unsubTodo: (() => void) | undefined
onMounted(() => {
  unsubTodo = props.services.onTodoChange?.((t) => { todo.value = t })
})
onUnmounted(() => {
  unsubTodo?.()
  stop()
})
</script>

<template>
  <!-- [用量] 待办与计时：总开关 + 待办清单（编辑面）。
       待办在挂件「待办」组里可直接开始 / 勾选完成；改名 / 删除 / 清除已完成的入口在本卡 -->
  <section class="card-embedded" data-search="focus">

    <!-- 今日：先回答「开没开」，再往下才是清单。
         只有一个总开关（v1.15 把「专注记录」与「挂件里显示待办」并成一个）：
         两个开关各关一半时，用户说不清「我到底开了什么」，也常出现「关了记录却在奇怪为什么没统计」 -->
    <!-- 今日区默认收起（配一次就不动），收起态直接播报开没开；
         搜索命中时强制展开（同下方其它低频分区口径） -->
    <h3 class="card-sub card-sub-toggle" role="button" tabindex="0"
        :aria-expanded="foldOpen('today')"
        @click="toggleFold('today')"
        @keydown.enter.prevent="toggleFold('today')"
        @keydown.space.prevent="toggleFold('today')">
      今日<span class="fold-caret">{{ foldOpen('today') ? '▾' : '▸' }}</span>
      <em v-if="!foldOpen('today')">{{ todayBrief }}</em>
    </h3>
    <template v-if="foldOpen('today')">
    <label class="field row check">
      <span class="label">待办与计时 <em>（挂件里显示待办与计时入口）</em></span>
      <input type="checkbox" :checked="cfg.todoOn" @change="onCheckChange('todoOn', $event)" />
    </label>
    <p class="hint">
      只管挂件是否显示待办与计时；到点提示与休息时长见下方「计时设置」。
    </p>
    </template>

    <h3 class="card-sub">待办清单</h3>
    <!-- 开始 / 设为专注只依赖待办本身；总开关只管「挂件里显不显示、记不记账」 -->
    <div class="todo-add">
      <input type="text" :value="newText" :maxlength="limits?.textMax"
             placeholder="添加一条待办，回车保存" @input="onNewInput" @keydown.enter="onAddEnter" />
      <button class="utils-btn utils-primary" @click="addTodo">添加</button>
    </div>

    <!-- 快速添加：在 uTools 搜索框直接敲「待办 买牛奶」即可记下（不弹窗）；
         也可给指令绑全局快捷键，按下即唤出挂件输入框。两个入口都不需要先打开设置页 -->
    <p class="hint">
      随手记：uTools 搜索框输入「待办 买牛奶」直接记下；也可给「{{ CMD_TODO }}」绑全局快捷键，按下后直接在挂件里输入。
    </p>
    <div class="btn-row">
      <button class="secondary utils-btn utils-secondary" @click="copyTodoCmd">复制「待办」指令名</button>
      <button class="secondary utils-btn utils-secondary" @click="addTodoHotkey">新增「待办」快捷键</button>
    </div>
    <p class="hint">
      当前绑定：<strong>{{ todoHotkey || '未检测到' }}</strong>
      <span v-if="!todoHotkey">（点「新增快捷键」后按组合键）</span>
    </p>

    <!-- 空态顺手把三个隐藏操作说出来：改名 / 计时与提醒都藏在「更多」里，
         第一次来的人不会自己想到去双击文字 -->
    <p v-if="!todo.items.length" class="hint">
      还没有待办。上方输入框写一条回车即添加；双击文字改名，「更多」里设计时与提醒。
    </p>

    <!-- 两张清单（未完成 / 已完成）与行内高级设置：整段下沉到 views/TodoList.vue，
         行内改名的聚焦也随输入框搬过去（父级拿不到子组件的 ref） -->
    <TodoList :open-items="openTodoList"
              :done-items="doneList"
              :focus-id="todo.focusId"
              :total-count="todo.items.length"
              :done-count="doneCount"
              :limits="limits"
              :editing-id="editingId"
              :editing-text="editingText"
              :open-todo="openTodo"
              :remind-open="remindOpen"
              :done-open="foldOpen('done')"
              :timer-modes="TIMER_MODES"
              :remind-kinds="REMIND_KINDS"
              :week-days="WEEK_DAYS"
              :start-label="startLabel"
              :todo-brief="todoBrief"
              :remind-brief="remindBrief"
              :remind-shown="remindShown"
              @toggle-done="toggleDone"
              @start-edit="startEdit"
              @edit-input="onEditInput"
              @edit-enter="onEditEnter"
              @cancel-edit="cancelEdit"
              @commit-edit="commitEdit"
              @start-todo="startTodo"
              @toggle-more="toggleTodoMore"
              @remove="removeTodo"
              @set-timer-mode="setTodoTimerMode"
              @set-timer-mins="setTodoTimerMins"
              @toggle-remind="toggleRemind"
              @remind-toggle="onRemindToggle"
              @remind-kind="onRemindKind"
              @remind-dow="onRemindDow"
              @remind-time="onRemindTime"
              @toggle-done-fold="toggleFold('done')"
              @clear-done="clearDone" />

    <!-- 删除撤回：固定视口底部，长列表也不会把提示滚出视野；
         Teleport 到 body，避免被卡片 / 吸顶条裁掉；悬停暂停自动消失 -->
    <Teleport to="body">
      <div v-if="undo" class="todo-undo" role="status" aria-live="polite"
           @mouseenter="pauseUndo" @mouseleave="resumeUndo">
        <span class="todo-undo-text" :title="undo.text">已删除「{{ undo.text }}」</span>
        <button class="todo-undo-btn" type="button" @click="undoRemove">撤回</button>
        <button class="todo-undo-close" type="button" aria-label="关闭撤回提示" @click="dismissUndo">×</button>
      </div>
    </Teleport>

    <p v-if="flash.msg" class="msg" :class="msgCls(flash)">{{ flash.msg }}</p>
  </section>
</template>

<style scoped>
/* 设计令牌（--fg / --accent / --line / --track / --input-bg 等）全部来自 main.css 的 :root；
   .field / .hint / .msg / .btn-row / .link-btn / utils 按钮档位 / 分区标题 .card-sub
   也由 main.css 统一提供，这里只留本卡特有的待办列表样式。 */

/* v1.16 随「统计 / 记录」层下线的样式：7 天柱图（.focus-stat / .focus-bars）、
   90 天热力图、今日摘要（.focus-sum）、每日目标（.focus-goal*）、
   专注明细（.focus-log* 与 .badge-*）。宿主侧 focus.js 与 whale:focus 暂留未删，
   若哪天要把统计接回来，样式需一并恢复 —— 故这里不逐个注释回溯 */

/* 待办列表 */
.todo-add {
  display: flex;
  gap: 8px;
  margin: 12px 0 0;
}
.todo-add input[type='text'] {
  flex: 1;
  min-width: 0;
}
/* 删除撤回条：固定底部居中。底色走 --bar-bg（与吸顶 Tab 条同一份不透明底），
   不用 --card-bg / --input-bg 的半透明玻璃 —— 压在两页内容上会透出下面的字，读不清。
   左侧强调色条 + 悬停暂停自动消失，兼顾「一眼看到」与「手慢也能撤回」。 */
.todo-undo {
  position: fixed;
  left: 50%;
  bottom: 22px;
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 10px;
  max-width: min(520px, calc(100vw - 32px));
  padding: 9px 12px;
  border: 1px solid var(--line);
  border-left: 3px solid var(--accent);
  border-radius: 10px;
  background: var(--bar-bg);
  box-shadow: 0 8px 24px rgba(0, 0, 0, 0.18);
  font-size: 12px;
  color: var(--fg);
  transform: translateX(-50%);
  animation: todo-undo-in 0.18s ease-out;
}
.todo-undo-text {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.todo-undo-btn {
  flex: none;
  height: 24px;
  padding: 0 10px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: var(--accent);
  color: #fff;
  font-size: 12px;
  line-height: 1;
  cursor: pointer;
  transition: filter 0.15s;
}
.todo-undo-btn:hover { filter: brightness(1.08); }
.todo-undo-btn:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 2px;
}
.todo-undo-close {
  flex: none;
  width: 22px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
  color: var(--fg-faint);
  font-size: 14px;
  line-height: 1;
  cursor: pointer;
}
.todo-undo-close:hover {
  color: var(--fg);
  background: var(--line);
}
@keyframes todo-undo-in {
  from { opacity: 0; transform: translate(-50%, 8px); }
  to { opacity: 1; transform: translate(-50%, 0); }
}
@media (prefers-reduced-motion: reduce) {
  .todo-undo { animation: none; }
}
</style>

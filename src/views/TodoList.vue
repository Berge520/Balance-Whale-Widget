<script lang="ts" setup>
// ============================================================================
// 「待办与计时」卡里的两张清单：未完成（常显）+ 已完成（折叠），含行内「更多」高级设置。
// 从 FocusView.vue 抽出：模板一百余行、样式两百余行，而它只读待办快照 + 一组动作回调，
// 与卡内「今日总开关」「计时设置」不共享状态。
//
// 划界：本组件不碰 services、不写存储 —— 勾选 / 开始 / 改名 / 计时 / 提醒 / 删除
// 一律经 props 里的回调交回父级（父级再调宿主并回填快照）。
// 行内改名输入框的聚焦归本组件（输入框在这里，父级拿不到它的 ref）。
// ============================================================================
import { nextTick, ref, watch } from 'vue'
import type { TodoItem } from '../types/services'

const props = defineProps<{
  // 未完成 / 已完成两张清单（父级从快照筛出）
  openItems: TodoItem[]
  doneItems: TodoItem[]
  // 当前专注的那条（整行描边强调）
  focusId: string
  totalCount: number
  doneCount: number
  // 宿主给的上限（老宿主拿不到时为 null）：文本长度与条数上限
  limits: { textMax: number; max: number } | null
  // 行内改名态（同一时刻只有一行在改名）
  editingId: string
  editingText: string
  // 行内折叠态：哪条的「更多」/「提醒」是展开的
  openTodo: Record<string, boolean>
  remindOpen: Record<string, boolean>
  // 「已完成」分区的折叠态
  doneOpen: boolean
  // 选项表与文案（REMIND_KINDS 是 readonly 常量、WEEK_DAYS 的 v 是数字，故按只读 + 宽松类型接）
  timerModes: ReadonlyArray<{ v: string; label: string }>
  remindKinds: ReadonlyArray<{ v: string; label: string }>
  weekDays: ReadonlyArray<{ v: number | string; label: string }>
  startLabel: (it: TodoItem) => string
  todoBrief: (it: TodoItem) => string
  remindBrief: (it: TodoItem) => string
  remindShown: (it: TodoItem) => string
}>()

const emit = defineEmits<{
  (e: 'toggle-done', it: TodoItem, ev: Event): void
  (e: 'start-edit', it: TodoItem): void
  (e: 'edit-input', ev: Event): void
  (e: 'edit-enter', ev: KeyboardEvent): void
  (e: 'cancel-edit'): void
  (e: 'commit-edit'): void
  (e: 'start-todo', it: TodoItem): void
  (e: 'toggle-more', it: TodoItem): void
  (e: 'remove', it: TodoItem): void
  (e: 'set-timer-mode', it: TodoItem, ev: Event): void
  (e: 'set-timer-mins', it: TodoItem, ev: Event): void
  (e: 'toggle-remind', it: TodoItem): void
  (e: 'remind-toggle', it: TodoItem, ev: Event): void
  (e: 'remind-kind', it: TodoItem, ev: Event): void
  (e: 'remind-dow', it: TodoItem, ev: Event): void
  (e: 'remind-time', it: TodoItem, ev: Event): void
  (e: 'toggle-done-fold'): void
  (e: 'clear-done'): void
}>()

// 改名输入框：进入改名态后聚焦并全选。原在父级 watch 里（那时输入框还在父级模板），
// 随行一起搬来 —— 父级已拿不到这个 ref。
const editInput = ref<HTMLInputElement | HTMLInputElement[] | null>(null)
watch(() => props.editingId, (v) => {
  if (!v) return
  nextTick(() => {
    const el = editInput.value
    const node = Array.isArray(el) ? el[0] : el
    node?.focus()
    node?.select()
  })
})
</script>

<template>
  <!-- 未完成：常显。行内只放「最常按得到」的动作，其余收进「更多」 -->
  <ul v-if="openItems.length" class="todo-list">
    <li v-for="it in openItems" :key="it.id" class="todo-item"
        :class="{ focus: focusId === it.id }">
      <input type="checkbox" :checked="it.done" aria-label="标记为已完成"
             @change="emit('toggle-done', it, $event)" />
      <input v-if="editingId === it.id" ref="editInput" class="todo-edit" type="text"
             :value="editingText" :maxlength="limits?.textMax"
             @input="emit('edit-input', $event)" @keydown.enter="emit('edit-enter', $event)"
             @keydown.esc="emit('cancel-edit')" @blur="emit('commit-edit')" />
      <span v-else class="todo-text" :title="it.text + '（双击修改）'" @dblclick="emit('start-edit', it)">{{ it.text }}</span>
      <!-- 累计轮数：宿主 syncTodoRounds 从会话明细回填的派生值，只在有过记录时出现。
           口径与挂件「最近」一致 —— 倒计时走完才算一轮，休息与中途放弃不计 -->
      <em v-if="it.rounds > 0" class="todo-rounds"
          :title="'累计完成 ' + it.rounds + ' 轮'">{{ it.rounds }} 轮</em>
      <!-- v1.16 起不再挂「当前任务 / 专注中」标签：focusId 到点、暂停、打完卡都不清，
           拿它当指示灯会一直亮着骗人。状态只由行底色 + 按钮淡化暗示，
           真正的「还在计时吗」由挂件里的计时窗口回答 -->
      <!-- 行内操作区：固定在主行右侧（窄窗整组换行）。只放动作，
           折叠摘要 / 高级设置另行整行，避免把按钮挤到下一行、每行看着三层高 -->
      <span class="todo-ops">
        <!-- 「开始」= 设为当前专注 + 让挂件按这条自己的计时方式启动（v1.16 起）。
             原来这里是「设为专注 / 取消专注」独立按钮，与「开始」并列 —— 做一件事却要按两下，
             且挂件里同一个位置叫「开始」，两处心智对不上。现在：
             · 未专注 → 点它一次性完成「专注 + 开始」，不计时的那条只标专注（文案随之为「专注」）
             · 已专注 → 不重复发 focus（宿主是开关语义，再发会取消），只把计时拉起来 -->
        <button class="todo-act todo-start" type="button"
                :title="focusId === it.id ? '在挂件里开始这条的计时' : startLabel(it)"
                @click="emit('start-todo', it)">{{ focusId === it.id ? '开始' : startLabel(it) }}</button>
        <button class="todo-act todo-more" type="button"
                :aria-expanded="!!openTodo[it.id]" @click="emit('toggle-more', it)">
          {{ openTodo[it.id] ? '收起' : '更多' }}<span class="todo-caret" aria-hidden="true">{{ openTodo[it.id] ? '▴' : '▾' }}</span>
        </button>
        <button class="todo-act todo-del" type="button" @click="emit('remove', it)">删除</button>
      </span>
      <!-- 折叠态摘要：非默认设置用一行灰字兜住，收起来也不丢信息 -->
      <span v-if="!openTodo[it.id] && todoBrief(it)" class="todo-sum">{{ todoBrief(it) }}</span>
      <!-- 高级设置：计时 / 时长 / 提醒 / 改名。默认收起，避免每行常显五六个控件 -->
      <div v-if="openTodo[it.id]" class="todo-adv">
        <label class="todo-timer" title="挂件里点这条的「开始」时，按这个方式计时">
          <span class="todo-est-label">计时</span>
          <select class="todo-timer-select" :value="it.tm" @change="emit('set-timer-mode', it, $event)">
            <option v-for="m in timerModes" :key="m.v" :value="m.v">{{ m.label }}</option>
          </select>
          <template v-if="it.tm === 'down'">
            <input class="todo-est-input" type="number" min="1" max="600" step="1"
                   title="倒计时分钟数（1–600）" :value="it.mins" @change="emit('set-timer-mins', it, $event)" />
            <span class="todo-est-label">分</span>
          </template>
          <!-- 指向：这里的分钟数只管这一条待办；全局默认时长与四档快捷按钮在下方「计时设置」里认 -->
          <span class="todo-hint">默认时长与档位见下方「计时设置」</span>
        </label>
        <button class="todo-act" type="button" @click="emit('start-edit', it)">改名</button>
        <!-- 提醒单独一层折叠：四种频次 + 周几 + 时刻一起展开就是一大片，
             而绝大多数待办并不需要提醒；收起态摘要直接播报「每天 09:00」 -->
        <span class="todo-remind-row">
          <button class="todo-act todo-remind-toggle" type="button"
                  :aria-expanded="!!remindOpen[it.id]" @click="emit('toggle-remind', it)">
            提醒<span class="todo-caret" aria-hidden="true">{{ remindOpen[it.id] ? '▴' : '▾' }}</span>
          </button>
          <em v-if="!remindOpen[it.id]" class="todo-remind-brief">{{ remindBrief(it) || '未设置' }}</em>
        </span>
        <label v-if="remindOpen[it.id]" class="todo-remind" title="到点只提醒，不自动开始计时">
          <input type="checkbox" :checked="it.remindOn" @change="emit('remind-toggle', it, $event)" />
          <template v-if="it.remindOn">
            <select class="todo-timer-select" :value="it.remindKind" @change="emit('remind-kind', it, $event)">
              <option v-for="k in remindKinds" :key="k.v" :value="k.v">{{ k.label }}</option>
            </select>
            <select v-if="it.remindKind === 'weekly'" class="todo-timer-select" :value="it.remindDow" @change="emit('remind-dow', it, $event)">
              <option v-for="w in weekDays" :key="w.v" :value="w.v">周{{ w.label }}</option>
            </select>
            <input :type="it.remindKind === 'once' ? 'datetime-local' : 'time'"
                   class="todo-est-input" :value="remindShown(it)" @change="emit('remind-time', it, $event)" />
          </template>
        </label>
      </div>
    </li>
  </ul>

  <!-- 已完成：整体折叠，标题直接报条数。勾掉只是「留着对账」，
       不该继续占着今天的视线；展开后条目与未完成同一套行结构 -->
  <template v-if="doneItems.length">
    <h3 class="card-sub card-sub-toggle" role="button" tabindex="0"
        :aria-expanded="doneOpen"
        @click="emit('toggle-done-fold')"
        @keydown.enter.prevent="emit('toggle-done-fold')"
        @keydown.space.prevent="emit('toggle-done-fold')">
      已完成<span class="fold-caret">{{ doneOpen ? '▾' : '▸' }}</span>
      <em>共 {{ doneCount }} 条</em>
    </h3>
    <ul v-if="doneOpen" class="todo-list">
      <li v-for="it in doneItems" :key="it.id" class="todo-item done">
        <input type="checkbox" :checked="it.done" aria-label="标记为未完成"
               @change="emit('toggle-done', it, $event)" />
        <!-- 已完成条目只是被一条实线划掉（.todo-item.done .todo-text），不删除、不挪走：
             留在「已完成」折叠组里对账，勾选框随时能点回来 -->
        <input v-if="editingId === it.id" ref="editInput" class="todo-edit" type="text"
               :value="editingText" :maxlength="limits?.textMax"
               @input="emit('edit-input', $event)" @keydown.enter="emit('edit-enter', $event)"
               @keydown.esc="emit('cancel-edit')" @blur="emit('commit-edit')" />
        <span v-else class="todo-text" :title="it.text + '（双击修改）'" @dblclick="emit('start-edit', it)">{{ it.text }}</span>
        <!-- 已完成条目也留着累计轮数：勾掉只是对账，轮数是「这条到底做了多少」的记录 -->
        <em v-if="it.rounds > 0" class="todo-rounds"
            :title="'累计完成 ' + it.rounds + ' 轮'">{{ it.rounds }} 轮</em>
        <span class="todo-ops">
          <button class="todo-act todo-del" type="button" @click="emit('remove', it)">删除</button>
        </span>
      </li>
    </ul>
  </template>

  <!-- 上限只在快满时才说：平时「上限 200 条」对用户没有意义，
       快满时它才是「该清一清了」的提醒 -->
  <p v-if="totalCount" class="todo-count">
    已完成 {{ doneCount }} / 共 {{ totalCount }} 条<template v-if="limits && totalCount >= limits.max - 5">（上限 {{ limits.max }} 条，可清除已完成腾位置）</template>
  </p>
  <div v-if="doneCount > 0" class="btn-row">
    <button class="secondary utils-btn utils-secondary" @click="emit('clear-done')">清除已完成（{{ doneCount }}）</button>
  </div>
</template>

<style scoped>
.todo-list {
  list-style: none;
  margin: 10px 0 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}
.todo-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 6px 8px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--input-bg);
  flex-wrap: wrap;
}
/* 专注中的条目整行描边强调：挂件里显示的「当前任务」就是它 */
.todo-item.focus {
  border-color: var(--accent);
  background: var(--accent-weak);
}
.todo-text {
  flex: 1;
  min-width: 0;
  font-size: 13px;
  color: var(--fg);
  word-break: break-all;
  cursor: text;
}
/* 已完成：一条实线划掉、但不删条目 —— 留着对账，也随时能点回来。
   用 1px solid（不是默认的 line-through 细单线，也不必双线）：和正文同一档虚实，
   读起来是「划掉了」而不是「看不清的灰字」 */
.todo-item.done .todo-text {
  text-decoration: line-through;
  text-decoration-thickness: 1px;
  text-decoration-color: var(--fg);
  color: var(--fg-faint);
}
/* 累计轮数：正文之外的一枚弱提示，不抢「开始 / 更多 / 删除」的视线；
   没有轮数时模板不渲染，行高与间距不受影响 */
.todo-rounds {
  flex: none;
  font-size: 11px;
  font-style: normal;
  color: var(--fg-faint);
  white-space: nowrap;
}
/* v1.16 起待办行不挂任何常驻文字标签：focusId 到点 / 暂停 / 打完卡都不清，
   拿它当指示灯会一直亮着骗人。真正的「还在计时吗」由挂件里的计时窗口回答 */
.todo-edit {
  flex: 1;
  min-width: 0;
}
/* 折叠态摘要：非默认设置收成一行灰字，控件收起来也不丢信息 */
.todo-sum {
  flex-basis: 100%;
  font-size: 12px;
  color: var(--fg-faint);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
/* 高级设置块：独占一整行，与主行用虚线分隔 */
.todo-adv {
  flex-basis: 100%;
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
  padding-top: 6px;
  border-top: 1px dashed var(--line);
}
.todo-est-label {
  font-size: 11px;
}
.todo-est-input {
  width: 48px;
  padding: 2px 4px;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: var(--input-bg);
  font-size: 12px;
  text-align: center;
}
.todo-est-input::-webkit-inner-spin-button {
  opacity: 0.5;
}
/* 指向「计时设置」的一句：只在高级设置里出现，弱色小字，跟在计时下拉后面 */
.todo-hint {
  margin-left: 4px;
  color: var(--muted);
  font-size: 11px;
}
/* 行内小标签（计时 / 分 / 提醒）：同档字号与弱色，宽度吃内容 */
.todo-timer {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 12px;
  color: var(--fg-dim);
  white-space: nowrap;
}
.todo-timer-select {
  padding: 2px 4px;
  font-size: 12px;
}
/* 到点提醒：与「计时」同一档字号与弱色，时刻输入框放宽到能放下 datetime-local 的日期 */
.todo-remind {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 4px;
  font-size: 12px;
  color: var(--fg-dim);
  white-space: nowrap;
}
.todo-remind .todo-est-input { width: 130px; }
/* 提醒开关行：默认收起只露「提醒 ▸ 每天 09:00」这一条，展开后才出现频次 / 周几 / 时刻 */
.todo-remind-row {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  margin-left: 4px;
}
.todo-remind-brief {
  font-size: 11px;
  font-style: normal;
  color: var(--fg-faint);
  white-space: nowrap;
}
/* 行内操作区：固定在主行右侧；窄窗时整组换行而不是把三个按钮拆散 */
.todo-ops {
  display: flex;
  align-items: center;
  gap: 2px;
  flex: 0 0 auto;
  margin-left: auto;
  flex-wrap: wrap;
}
/* 行内动作：去掉「每个按钮一圈边框 + 下划线」的重观感，收成紧凑胶囊。
   主操作（设为专注）用主题色底，更多是中性弱色，删除平时弱色、悬停才警示 ——
   一行三四个按钮不再互相抢注意力 */
.todo-act {
  height: 24px;
  padding: 0 8px;
  border: 1px solid transparent;
  border-radius: 999px;
  background: transparent;
  color: var(--fg-dim);
  font-size: 12px;
  line-height: 1;
  white-space: nowrap;
  cursor: pointer;
  transition: background 0.15s, color 0.15s, border-color 0.15s;
}
.todo-act:hover {
  background: var(--line);
  color: var(--fg);
}
.todo-act:focus-visible {
  outline: 2px solid var(--accent);
  outline-offset: 1px;
}
.todo-start {
  color: var(--accent);
  background: var(--accent-weak);
  border-color: color-mix(in srgb, var(--accent) 32%, transparent);
}
.todo-start:hover {
  color: var(--accent);
  background: var(--accent-weak);
  border-color: var(--accent);
}
/* 已在专注中：整行已有强调底色，按钮改成描边即可，避免和行底色糊在一起。
   「不用再点」也靠这一点暗示：灰下去的不是重点，重点在行本身 */
.todo-item.focus .todo-start {
  background: transparent;
  color: var(--fg-dim);
  border-color: color-mix(in srgb, var(--accent) 32%, transparent);
}
.todo-more,
.todo-remind-toggle {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.todo-caret {
  font-size: 9px;
  opacity: 0.7;
}
.todo-del {
  color: var(--fg-faint);
}
.todo-del:hover {
  color: var(--err);
  background: color-mix(in srgb, var(--err) 12%, transparent);
}
.todo-count {
  margin: 10px 0 0;
  font-size: 12px;
  color: var(--fg-faint);
}
</style>

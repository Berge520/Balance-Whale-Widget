<script lang="ts" setup>
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { msgCls, useFlash } from '../composables/useFlash'
import { useFold } from '../composables/useFold'
import { cloneBubbleItems, isChoiceStep, setStepModules, stepLabel, stepModules } from '../composables/useBubble'
import BubbleQueueEditor from '../components/BubbleQueueEditor.vue'
import BubbleModPanel from '../components/BubbleModPanel.vue'

// 「按压气泡（自定义泡泡）」整卡：点击队列 → 每步一个泡 → 泡里按行摆模块。
// 这是上游「自定义泡泡」编辑器的适配移植版（数据层 / 渲染层本项目早已齐备，缺的就是这套编辑 UI）。
//
// 落在本卡而不是塞进「挂件外观」的理由：编辑器自身有队列 + 泡 + 行 + 模块四层结构与
// 十几种模块类型的属性面板，体量远超外观卡；且上游本来就是独立面板，独立成卡才能被搜索直接命中
// （挂件菜单「气泡设置」→ openSettings('bubble') → App.vue 的 onNavigate 会切到本卡）。
//
// 数据入口是 props.cfg.bubble（宿主 store.js 的 normBubble 出口，形态恒定）：
//   { v:1, on, items, lib, tapAdvance, dwell, dragLines, system }
// 落盘一律 emit('patch', { bubble: {...} }) 整份覆盖 —— normBubble 是按键合并的，
// 只传 items 不会洗掉 on / dwell / dragLines / system（阶段 2 只动 items 与 on）。

const props = defineProps<{
  // 挂件配置整体传入：本卡只读写 cfg.bubble 与 cfg.bubbleOn（思考气泡）
  cfg: any
  // 挂件是否已显示：未显示时试播发不出去，按钮置灰并说明原因（宿主 bubblePreview 同口径）
  widgetVisible: boolean
  // 挂件页计时运行态（落库态 ∪ 页面回推）：挂件页 showBubblePreviewBubble 开头 timerActive() 会静默丢弃
  widgetTimer: { running: boolean; paused: boolean; finished: boolean }
}>()
// 挂件菜单「气泡设置」的导航（宿主 emitNavigate → 切外观 Tab + 滚到本卡）由 App.vue 的 onMounted
// 统一订阅：卡片是 v-if 渲染的，订阅放组件里会「未激活 Tab 时收不到导航」，故本组件不碰它。

const emit = defineEmits<{
  (e: 'patch', p: Record<string, any>): void
}>()

// 统一的消息态（Flash）：定义收口在 composables/useFlash.ts，各卡不再各持一份。
const flash = useFlash()

// —— 显示用派生值 ——
// items 恒为数组（宿主归一化保证），这里再兜一层，避免旧配置 / 手工改库导致渲染期 undefined
const items = computed<any[]>(() => (props.cfg?.bubble && Array.isArray(props.cfg.bubble.items) ? props.cfg.bubble.items : []))
// 气泡总开关：本卡不搬气泡的外层开关，只做「按压气泡」自己的 on（与「思考气泡」并列，互不影响）
const bubbleOn = computed(() => props.cfg?.bubble?.on === true)
// 试播可不可点：挂件页 showBubblePreviewBubble 开头就是 `if (!bubbleOn || ...) return`，
// 而页面的 bubbleOn = 顶层「思考气泡」总闸；按压气泡（bubble.on）开启时页面会顺手把总闸也置真
// （见 floating-page.js 的 onConfig）。所以两个开关都关时挂件根本不会弹泡，宿主却仍回「已发送」，
// 提前在这里挡住并说明原因
const canPreview = computed(() => props.cfg?.bubbleOn === true || bubbleOn.value)
// 计时闸门：与宿主 bubblePreview 同口径。计时中 / 已到点未处理时试播会被挂件页静默丢弃，
// 「到点未处理」不能硬顶掉（hideBubble 会 clearTimerDone，丢掉到点结论与休息动作条）
const timerBlock = computed(() => {
  const t: any = props.widgetTimer || {}
  if (t.finished) return '计时刚到点还没处理，先关掉到点气泡再试播'
  if (t.running || t.paused) return '正在计时，先停掉计时再试播'
  return ''
})

// —— 撤销 / 重做 ——
// 只覆盖本卡的三个编辑入口（队列 / 泡内容 / 模块库），不 watch props.cfg：宿主推送的回填
// （挂件菜单改动、备份恢复）不是用户在编辑器里的操作，记进去会「没动过也能撤销出别的状态」。
// 快照用 cloneBubbleItems 深拷贝（试播载荷同款），与 props 引用脱钩 —— 回填会整份换掉 cfg.bubble，
// 浅引用入栈等于存了个「未来的状态」。
type UndoState = { items: any[]; lib: any[] }
const undoStack = ref<UndoState[]>([])
const redoStack = ref<UndoState[]>([])
// 泡内容面板是逐键回抛（textPatch 走 @input），不合并的话打一句「你好」就压进七八个快照。
// 用合并窗口聚成一步：窗口内连续改动只更新栈顶，超过 600ms 或换了编辑对象才算新一步
const MERGE_MS = 600
let lastPushAt = 0
let lastEditKey = ''
let mergeTimer: number | undefined

function snapshot(): UndoState {
  return {
    items: cloneBubbleItems(props.cfg?.bubble?.items),
    lib: cloneBubbleItems(props.cfg?.bubble?.lib),
  }
}
// 记一步可撤销的编辑：把改动前的状态压栈、清空重做栈。各 emit 入口在改 payload 前调用
function pushUndo(editKey: string) {
  const now = Date.now()
  // 同一编辑对象且在合并窗口内 → 只把栈顶更新为「改动前」的最新近邻（第一次已压过，不重复压）
  if (editKey === lastEditKey && now - lastPushAt < MERGE_MS && undoStack.value.length) {
    lastPushAt = now
    if (mergeTimer !== undefined) window.clearTimeout(mergeTimer)
    mergeTimer = window.setTimeout(() => { lastEditKey = '' }, MERGE_MS)
    return
  }
  undoStack.value.push(snapshot())
  if (undoStack.value.length > 50) undoStack.value.shift()
  redoStack.value = []
  lastPushAt = now
  lastEditKey = editKey
  if (mergeTimer !== undefined) window.clearTimeout(mergeTimer)
  mergeTimer = window.setTimeout(() => { lastEditKey = '' }, MERGE_MS)
}
function undo() {
  // 先把待落盘的模块改动落地（它自带 pushUndo），再弹撤销栈，否则撤销会把未落盘的编辑一起吞掉
  flushMods()
  const prev = undoStack.value.pop()
  if (!prev) return
  resetConfirm.value = false
  redoStack.value.push(snapshot())
  lastEditKey = ''
  emit('patch', { bubble: { items: prev.items, lib: prev.lib } })
  editing.value = null
}
function redo() {
  // 同 undo：先落地待落盘改动，免得重做把还没写库的编辑覆盖掉
  flushMods()
  const next = redoStack.value.pop()
  if (!next) return
  resetConfirm.value = false
  undoStack.value.push(snapshot())
  lastEditKey = ''
  emit('patch', { bubble: { items: next.items, lib: next.lib } })
  editing.value = null
}
const canUndo = computed(() => undoStack.value.length > 0)
const canRedo = computed(() => redoStack.value.length > 0)
// 快捷键 Ctrl+Z / Ctrl+Y（含 Ctrl+Shift+Z 反向）：输入框聚焦时不拦，让正常打字退格不受干扰
function onUndoKey(e: KeyboardEvent) {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return
  const k = e.key.toLowerCase()
  if (k !== 'z' && k !== 'y') return
  const t = e.target as HTMLElement | null
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
  e.preventDefault()
  if (k === 'z' && !e.shiftKey) undo()
  else redo()
}
onMounted(() => window.addEventListener('keydown', onUndoKey))
// 挂件页放不出气泡时会把原因回推（whale:bubble-preview-reject → 宿主 emitBubblePreviewReject）：
// 宿主只能回「已发送」，真正的拒绝发生在页面里，不回执就成了「点了没反应」
const offReject = ref<null | (() => void)>(null)
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onUndoKey)
  offReject.value?.()
  if (mergeTimer !== undefined) window.clearTimeout(mergeTimer)
  // 切 Tab 会卸载本卡：待落盘的模块改动必须在这里补写，否则最后一次输入直接丢失
  flushMods()
})

// —— 试播：把当前队列整份发给挂件真弹一次（宿主 bubblePreview → whale:bubble-preview）——
// 载荷必须与配置脱钩（挂件那边会存引用），故走 cloneBubbleItems 深拷贝
const previewing = ref(false)
// 订阅放这里而非紧邻 offReject 声明：回调要用的 previewing / flash 已就绪，读代码不用往回翻
onMounted(() => {
  offReject.value = window.services?.onBubblePreviewReject?.((msg: string) => {
    previewing.value = false
    flash.err = true
    flash.msg = msg || '挂件没能显示气泡'
  }) || null
})
// 编辑器折叠态（队列 + 模块库两层长列表）：纯展示态、不给父级，故留组件内部。
// 默认折叠 —— 编辑器很长，进来先看到开关与说明，要用再点「展开编辑器」
const editorCollapsed = ref(true)
// 整卡折叠：本卡与「挂件外观」同属外观 Tab，且编辑器折起来后仍占一整屏，
// 故再给一层卡级折叠（沿 dsh 卡的 .card-toggle 范式），默认展开、可收起。
// 收起态摘要播报「开关 + 步骤数」，不让人以为折起来就把配置藏没了
const cardFold = useFold('bubble', false)
const cardSummary = computed(() => {
  const steps = Array.isArray(items.value) ? items.value.length : 0
  return (bubbleOn.value ? '已开启' : '已关闭') + ` · ${steps} 个步骤`
})
async function doPreview() {
  // 先把待落盘的泡内容写回 items：面板输入有 250ms 合并窗口，直接试播会漏掉刚敲的字
  flushMods()
  flash.msg = ''
  flash.err = false
  if (!props.widgetVisible) {
    flash.err = true
    flash.msg = '挂件未显示，先在「窗口」页显示挂件再试播'
    return
  }
  if (timerBlock.value) {
    flash.err = true
    flash.msg = timerBlock.value
    return
  }
  try {
    // 宿主可能不挂 bubblePreview（老版本设置页），显式判空给出人话
    const r = window.services?.bubblePreview?.({ items: cloneBubbleItems(items.value) })
    if (r && r.ok) {
      previewing.value = true
      window.setTimeout(() => { previewing.value = false }, 1500)
      flash.msg = '已把当前队列发给挂件试播，点小鲸鱼看效果'
      return
    }
    flash.err = true
    flash.msg = (r && r.error) || '试播失败，宿主未返回结果'
  } catch (err: any) {
    flash.err = true
    flash.msg = '试播失败：' + String(err?.message || err)
  }
}

// —— 总开关：与「思考气泡」两回事，各写各的键 ——
// 「思考气泡」是 cfg 顶层的 bubbleOn（挂件上那些随余额刷新的定点气泡），入口只在「挂件外观」卡；
// 本卡是 cfg.bubble.on —— 点小鲸鱼时弹的自定义泡泡队列。两个都开着不会互相覆盖
function onToggleOn(e: Event) {
  flash.msg = ''
  flash.err = false
  resetConfirm.value = false
  const on = (e.target as HTMLInputElement).checked
  emit('patch', { bubble: { on } })
}

// —— 队列编辑（W1）回抛 ——
// 编辑器只产新数组，落盘由本卡统一 emit('patch')：normBubble 按键合并，只传 items 不会洗掉
// on / dwell / dragLines / system（lib 也原地保留）。
function onQueueChange(next: any[]) {
  flash.msg = ''
  flash.err = false
  resetConfirm.value = false
  pushUndo('queue')
  emit('patch', { bubble: { items: next } })
}

// —— 恢复出厂默认队列 ——
// 队列删空 → 保存 → 宿主 normBubbleItems(null) 回填出厂默认，但那是隐式路径且要「保存」才生效；
// 这里给一个显式入口。传 { items: null } 而非 { bubble: null }：后者会连 lib（用户攒的模块库）
// 一起清空（store.js normBubble 的 `if (!src) out.lib = []`），只重置队列不动模块库才是本意。
// 出厂默认由宿主 bubbleDefaultItems() 生成，前端不重复实现一份，避免两处漂移。
const resetConfirm = ref(false)
function onResetQueue() {
  if (!resetConfirm.value) {
    resetConfirm.value = true
    flash.msg = ''
    flash.err = false
    return
  }
  resetConfirm.value = false
  pushUndo('reset')
  emit('patch', { bubble: { items: null } })
  flash.err = false
  flash.msg = '已恢复出厂默认队列（模块库保留）'
}
// 打开某一步某侧的内容编辑（W2）：记录「正在编辑哪一步的哪一侧」。
// 面板本身是居中弹层（见 BubbleModPanel 文件头）：队列上同一个索引再点一次即收起，
// 关掉遮罩（点空白）或面板里的「关闭」都走 closeEditor。并列泡的两侧切换在**面板内部**的
// A / B chip 上，不走这里 —— onQueueEdit 对「同 idx + 同 side」是 toggle-close，
// 若把 chip 直接绑到这里，点当前侧会把面板关掉，所以另开一个 setEditSide。
// 只存索引不存副本：泡内容仍以 props.cfg.bubble.items 为唯一真源，编辑器每次改动都整体回抛，
// 避免「父级草稿 + 子级草稿」两份状态互相打架。
const editing = ref<{ idx: number; side: number } | null>(null)
function onQueueEdit(payload: { idx: number; side: number }) {
  // 换编辑对象前先落地上一个泡的待落盘改动，否则合并窗口到点时会按新 editing 写到这个泡上
  flushMods()
  flash.msg = ''
  flash.err = false
  resetConfirm.value = false
  const cur = editing.value
  if (cur && cur.idx === payload.idx && cur.side === payload.side) {
    editing.value = null
    return
  }
  editing.value = { idx: payload.idx, side: payload.side }
}
// 面板内切侧：只换 side，永远不关面板（点当前侧是无操作，不是收起）
function setEditSide(side: number) {
  const cur = editing.value
  if (!cur) return
  if (cur.side === side) return
  // 切侧同样要落地：目标从 (idx, 旧 side) 变成 (idx, 新 side)，迟到回抛会写到另一侧
  flushMods()
  editing.value = { idx: cur.idx, side }
  flash.msg = ''
  flash.err = false
}
function closeEditor() {
  flushMods()
  editing.value = null
}

// 编辑器标题：'第 N 次点击'。并列泡的 A / B 由面板内的 chip 指示，标题不再缀后缀（避免重复）
const editingTitle = computed(() => {
  const e = editing.value
  if (!e) return ''
  const step = items.value[e.idx]
  if (step === undefined) return ''
  return stepLabel(e.idx)
})
// 当前编辑的泡的模块（扁平 modules[]）；未在编辑 / 索引越界时为空数组
const editingModules = computed<any[]>(() => {
  const e = editing.value
  if (!e) return []
  return stepModules(items.value[e.idx], e.side)
})
// 面板要的当前侧 / 总侧数：并列泡 2 侧、单选泡 1 侧（1 侧时面板不渲染 A / B chip）
const editingSide = computed(() => editing.value?.side ?? 0)
const editingSides = computed(() => {
  const e = editing.value
  if (!e) return 1
  return isChoiceStep(items.value[e.idx]) ? 2 : 1
})
// 模块库：宿主归一化后恒为数组，这里再兜一层
const bubbleLib = computed<any[]>(() => (props.cfg?.bubble && Array.isArray(props.cfg.bubble.lib) ? props.cfg.bubble.lib : []))

// 泡内容回抛：用 setStepModules 把新 modules 写回该步该侧，再整份 items 落盘。
// 面板里的内容字段走 @input（逐键回抛），每敲一个字就整份 items 落盘一次太重（宿主要归一化
// 整个 bubble 再写 dbStorage）。这里把 250ms 内的连续回抛合成一次，只落最后一份。
// 合并期间 props.cfg.bubble.items 不变 → 面板的 rows 不会被回填打断，打字不会丢字符。
// 所有会「换编辑对象 / 读 items / 卸载本卡」的入口都先 flushMods()，否则迟到的回抛会写到
// 切过去的新泡上（下面用的是**当前** editing）。
const MOD_MERGE_MS = 250
let modPending: any[] | null = null
let modTarget: { idx: number; side: number } | null = null
let modTimer: number | undefined

function flushMods() {
  if (modTimer !== undefined) { window.clearTimeout(modTimer); modTimer = undefined }
  const mods = modPending
  const t = modTarget
  modPending = null
  modTarget = null
  if (!mods || !t) return
  const cur = items.value[t.idx]
  if (cur === undefined) return
  pushUndo('mod:' + t.idx + ':' + t.side)
  const next = items.value.map((s: any, k: number) => (k === t.idx ? setStepModules(s, t.side, mods) : s))
  emit('patch', { bubble: { items: next } })
}
function onModChange(mods: any[]) {
  const e = editing.value
  if (!e) return
  modPending = mods
  modTarget = { idx: e.idx, side: e.side }
  if (modTimer !== undefined) window.clearTimeout(modTimer)
  modTimer = window.setTimeout(() => { flushMods() }, MOD_MERGE_MS)
}
// 模块库回抛：lib 是 cfg.bubble 上独立的一份，与 items 并列，直接整份覆盖
function onLibChange(lib: any[]) {
  pushUndo('lib')
  emit('patch', { bubble: { lib } })
}

// —— 已导入的气泡图（image 模块的「用哪张图」下拉需要）——
// 挂载时拉一次即可：本卡不提供导入入口（导入在「资源」页），用户切回本卡时会重新挂载再拉。
// services 可能不挂 listBubbles（老宿主），失败就给空数组，下拉退化成只有「每次随机一张」
const bubbles = ref<any[]>([])
onMounted(() => {
  try {
    const r = window.services?.listBubbles?.()
    bubbles.value = Array.isArray(r?.items) ? r.items : []
  } catch {
    bubbles.value = []
  }
})
</script>

<template>
  <!-- [外观] 按压气泡（自定义泡泡）：点小鲸鱼时按顺序弹的泡泡队列，每个泡可以摆多行模块。
       本卡不改运行链路（queue / 渲染 / 试播 IPC / 挂件消费侧都已齐备），只补编辑入口。 -->
  <section class="card" data-search="bubbleCustom">
    <div class="card-head">
      <h2 class="card-toggle" @click="cardFold.open = !cardFold.open">
        <span class="caret">{{ cardFold.open ? '▾' : '▸' }}</span>按压气泡（自定义泡泡）
        <span v-if="!cardFold.open" class="card-sum">{{ cardSummary }}</span>
      </h2>
    </div>
    <template v-if="cardFold.open">

    <p class="hint">
      点小鲸鱼按顺序弹泡：每个「步骤」是一次点击，泡内可按行放多个模块
      （文本 / 报时 / 余额 / 随机语句 / 图片 / 峰谷 / 超链接…）。与随余额刷新的「思考气泡」不同，两者可同时开。
    </p>

    <label class="field row check">
      <span class="label">按压气泡开关</span>
      <input type="checkbox" :checked="bubbleOn" @change="onToggleOn" />
    </label>
    <!-- 这里曾放第二个「思考气泡」开关（2026-10-06 拆卡时复制的一份），2026-11-29 撤掉：
         按压气泡开着时它被挂件页强制顶开、只能置灰（见 ThinkingBubbleField 文件头），
         还能用的只剩「按压气泡也关着」这一种，那时主入口就在同一 Tab 上一屏内，没必要留副本。
         本卡仍要让人知道试播受总闸管着 —— 这条信息交给下面两句提示与试播按钮的 title 承载，
         不再常驻一个「总闸状态」行（两者都关时才出现，正好是要解释的时候） -->

    <p v-if="!bubbleOn" class="hint">
      按压气泡已关闭：挂件按出厂默认队列显示，点气泡逐页翻、末页再点收起；开启后改为播放下面编辑的队列。
      先打开上方开关再试播。
    </p>

    <!-- 点击队列编辑器（W1）：增删步骤 / 上移下移 / 单泡↔并列 / A·B 权重 / 进泡编辑。
         点「编辑内容」开的是泡内容面板（W2）—— 面板本身是居中弹层（见 BubbleModPanel 文件头），
         位置与这个插槽无关；保留具名插槽只是为了把面板挂在队列编辑器之下（组件树清晰、状态同居）。
         可折叠：编辑器带队列 + 模块库两层长列表，看开关 / 文案的人不必每次都滚过它。
         折叠按钮用 .fold + .link-btn 的既有范式；默认折叠，点「展开编辑器」才铺开 -->
    <div class="fold">
      <button class="link-btn utils-btn utils-secondary fold-toggle" type="button" :aria-expanded="!editorCollapsed" @click="editorCollapsed = !editorCollapsed">
        {{ editorCollapsed ? '展开编辑器（队列与模块）' : '收起编辑器' }}
      </button>
      <template v-if="!editorCollapsed">
        <BubbleQueueEditor :items="items" :editing="editing" @change="onQueueChange" @edit="onQueueEdit">
          <template #editor>
            <BubbleModPanel v-if="editingTitle"
                            :title="editingTitle" :modules="editingModules" :lib="bubbleLib" :bubbles="bubbles"
                            :theme="cfg.theme" :side="editingSide" :sides="editingSides"
                            @change="onModChange" @lib="onLibChange" @edit="setEditSide" @close="closeEditor" />
          </template>
        </BubbleQueueEditor>

        <div class="btn-row">
          <!-- 撤销 / 重做：覆盖队列 + 泡内容 + 模块库三类编辑；宿主推送的回填（挂件菜单 / 备份恢复）
               不入栈，故「撤销」永远只回退用户在编辑器里做过的操作。快捷键 Ctrl+Z / Ctrl+Y 同款 -->
          <button class="utils-btn utils-secondary" type="button" :disabled="!canUndo"
                  title="撤销上一次编辑（Ctrl+Z）" @click="undo">撤销</button>
          <button class="utils-btn utils-secondary" type="button" :disabled="!canRedo"
                  title="重做被撤销的编辑（Ctrl+Y）" @click="redo">重做</button>
          <button class="utils-btn utils-secondary" type="button" :disabled="previewing || !widgetVisible || !canPreview || !!timerBlock"
                  :title="timerBlock || (!canPreview ? '先把「挂件外观」卡的「思考气泡」或本卡的「按压气泡」开关打开，否则挂件不会弹泡' : widgetVisible ? '把当前队列发给挂件真弹一次' : '挂件未显示，先在「窗口」页显示挂件')"
                  @click="doPreview">{{ previewing ? '已试播' : '试播到挂件' }}</button>
          <!-- 恢复默认：两段式确认（首点变「确认恢复默认？」+ 危险色，再点执行；旁边给「取消」），
               范式照 NotifyView 的提醒文案恢复默认。执行前先 pushUndo，仍可 Ctrl+Z 撤回这一次重置 -->
          <button class="utils-btn" :class="resetConfirm ? 'utils-danger' : 'utils-secondary'" type="button"
                  title="把点击队列恢复成出厂默认（不动模块库）"
                  @click="onResetQueue">{{ resetConfirm ? '确认恢复默认？' : '恢复默认' }}</button>
          <button v-if="resetConfirm" class="utils-btn utils-secondary" type="button"
                  @click="resetConfirm = false">取消</button>
        </div>
      </template>
    </div>
    <p v-if="!widgetVisible" class="hint">
      挂件未显示，试播发不出去；先去「窗口」页显示挂件。
    </p>
    <p v-if="!canPreview" class="hint">
      「思考气泡」与「按压气泡」都关着时挂件不弹任何气泡，试播看不到效果；先打开本卡的「按压气泡」，
      或去「挂件外观」卡打开「思考气泡」。
    </p>
    <p v-if="timerBlock" class="hint">
      {{ timerBlock }}（挂件页在计时 / 到点气泡期间不接试播）
    </p>
    <p v-if="flash.msg" class="msg" :class="msgCls(flash)">{{ flash.msg }}</p>
    </template>
  </section>
</template>

<style scoped>
/* 设计令牌来自 main.css 的 :root；.card / .field / .label / .hint / .msg / .btn-row / utils 档位
   是设置页跨卡共用的基类；通用复选框尺寸与配色也已上提 main.css（全局唯一来源）。 */

/* 队列编辑器（BubbleQueueEditor）自带样式；本卡只留外壳与开关类 */
</style>

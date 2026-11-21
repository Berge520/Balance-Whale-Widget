<script lang="ts" setup>
import { reactive, watch } from 'vue'
import {
  BUBBLE_LIB_MAX, BUBBLE_MOD_TYPES, BUBBLE_QUICK_MODS, BUBBLE_ROW_MAX,
  isImgMod,
} from '../composables/useBubble'
import { useBubbleDragSort } from '../composables/useBubbleDragSort'
import { useBubbleLib } from '../composables/useBubbleLib'
import { useBubbleModuleFields } from '../composables/useBubbleModuleFields'
import { useBubblePreviewModel } from '../composables/useBubblePreviewModel'
import { useBubbleDisplay } from '../composables/useBubbleDisplay'
import { useBubbleRows } from '../composables/useBubbleRows'
// 展开模块的内容 + 样式编辑区（原 .bmp-mod-body）整块下沉
import BubbleModEditor from './BubbleModEditor.vue'
import BubblePreview from './BubblePreview.vue'

// 单泡模块面板（W2）：把一个泡摆成「行 × 模块」，并逐个模块编辑样式与内容。
// 形态是**居中弹层**（.whale-overlay 底上并排两张卡：左 .bmp-left 预览、右 .bmp 编辑）：
// 与 SkinCropper / SoundTrimmer 同一套全屏遮罩。为什么不内联在卡片里 —— 左卡要常驻一块
// 330px 级的真实气泡预览，塞进卡片只剩两三百像素宽，编辑区会被挤成一条缝；弹层能一次给足
// 宽度（左预览右编辑）且右卡自滚，编辑长列表时预览不跟着滚走。遮罩底层的队列仍可见（半透明），
// 关掉就回到原处。
//
// 数据流（遵守 vue/no-mutating-props）：本组件只吃 rows（二维行）的深拷贝草稿，
// 每次改动 emit('change', flatModules) 把**压平后的 modules[]** 交回父级；父级负责写回
// cfg.bubble.items 并落盘。rows ↔ flat 的互转在父级与这里都只走 bubble-edit.js 的同一对函数。

const props = defineProps<{
  // 当前正在编辑的泡名（'第 N 次点击'），仅用于标题
  title: string
  // 该泡的模块（扁平 modules[]，来自 stepModules）
  modules: any[]
  // 模块库（cfg.bubble.lib），供「从库里取」面板用
  lib: any[]
  // 已导入的自定义气泡图（services.listBubbles().items），供 image 模块的下标下拉用。
  // 下标语义同浮动页 bubbleImgSrc：'' / '0' = 随机抽一张，1..N = 指定第 N 张
  bubbles: any[]
  // 设置页主题（cfg.theme）：预览要跟着主题走，否则深色主题下面板里亮着一块浅色气泡
  theme?: string
  // 当前编辑的是并列泡的哪一侧（0 = A / 1 = B）；单选泡恒 0
  side?: number
  // 该步有几侧（并列泡 2、单选泡 1）—— 只有 > 1 时面板里才显示 A/B 切换
  sides?: number
}>()

const emit = defineEmits<{
  (e: 'change', modules: any[]): void
  (e: 'lib', lib: any[]): void
  // 切到另一侧继续编辑（父级改 editing.side，面板原地换成那一侧的模块）
  (e: 'edit', side: number): void
  (e: 'close'): void
}>()

const flash = reactive({ msg: '', err: false })
function say(msg?: string, err = false) { flash.msg = msg || ''; flash.err = err }

// —— 行草稿与行操作 ——
// 整段（rows ↔ flat 互转 / push 落盘 / 模块展开态 / 行增删移动）已沉到
// composables/useBubbleRows.ts（BubbleModPanel 有行数棘轮）。
const {
  rows, push, openKey, modKey, toggleMod,
  onAddModule, onAddToRow, onRemoveModule, onMoveRow, onRemoveRow, onMoveModuleTo,
} = useBubbleRows({
  getModules: () => props.modules,
  onChange: (mods) => emit('change', mods),
  say: (msg, err) => say(msg, err),
  clearMsg: () => { flash.msg = '' },
})

// —— 拖拽排序 ——
// 整段已沉到 composables/useBubbleDragSort.ts（BubbleModPanel 有行数棘轮）；
// 落点换算完把新行数组交给 push 统一落盘。
const {
  dragKind, dropRi, dropZone, dropEnd, dragReset,
  onModDragStart, onRowDragStart, onRowDragOver, onRowDragLeave, onRowDrop, onEndDragOver, onEndDrop,
  dropStyle,
} = useBubbleDragSort({
  getRows: () => rows.value,
  push: (next) => push(next),
  say: (msg, err) => say(msg, err),
  clearMsg: () => { flash.msg = '' },
})

// —— 模块字段编辑 ——
// 整段（样式 / 数值 / 文本 / 勾选 / 内容字段防抖 / 句池 / 取图）已沉到
// composables/useBubbleModuleFields.ts（BubbleModPanel 有行数棘轮）。
const {
  patchMod, numPatch, textPatch, boolPatch, contentPatch,
  linesText, onLinesInput,
  imgIdOptions, onImgId, imgIdCurrent, imgsText, onImgsInput,
} = useBubbleModuleFields({
  getRows: () => rows.value,
  getBubbles: () => props.bubbles,
  push: (next) => push(next),
  say: (msg, err) => say(msg, err),
  clearMsg: () => { flash.msg = '' },
})

// —— 模块库 ——
// 整段已沉到 composables/useBubbleLib.ts（BubbleModPanel 有行数棘轮）；
// lib 数组仍由父级持有，经 emit('lib') 回抛。
const { libOpen, onSaveToLib, onFromLib, onDelLib } = useBubbleLib({
  getRows: () => rows.value,
  getLib: () => props.lib,
  push: (next) => push(next),
  say: (msg, err) => say(msg, err),
  clearMsg: () => { flash.msg = '' },
  // 惰性取：modLabel 由展示域在下面构造，直接按值传会踩 TDZ
  labelOf: (type) => modLabel(type),
  onLib: (lib) => emit('lib', lib),
})

// —— 展示辅助 ——
// 整段（模块名 / 行内摘要 / 选项表 / 行计数）已沉到 composables/useBubbleDisplay.ts。
const {
  modLabel, modSummary, peakStyleLabel, planWinLabel, fontOptions, rgbOptions,
  rowCount, emptyHint, hasImg, sideCount, curSide, help, toggleHelp,
} = useBubbleDisplay({
  getRows: () => rows.value,
  imgIdCurrent: (m) => imgIdCurrent(m),
  getSides: () => props.sides,
  getSide: () => props.side,
})

// —— 真气泡形预览 ——
// 整段（示例值 / 模板替换 / 图片与随机句 / 峰谷样式）已沉到 composables/useBubblePreviewModel.ts。
const { previewLines, previewModText, previewModImageSrc, previewModPick, previewModStyle } = useBubblePreviewModel({
  getRows: () => rows.value,
  getBubbles: () => props.bubbles,
})

// A/B 侧切换与问号说明已随展示域搬走（sideCount / curSide / help / toggleHelp 由解构接回）。

// 展开的模块与问号都按 key 记（'行:列'）；换泡 / 换侧后 key 会撞上前一个泡的状态，故整体收起。
// 只认 title / side 这两个「身份」信号 —— 不能顺手 watch props.modules：本组件每次改动都会回抛，
// 父级落盘后 props.modules 必然是新引用，把它算进来就会「打一个字，展开的模块自己收起来」
watch(() => [props.side, props.title], () => { openKey.value = ''; help.value = '' })
const HELP: Record<string, string> = {
  add: '一个泡可摆多行，一行最多 6 个模块（超出自动另起一行）；图片独占一行，一个泡只能放一张。点模块标题展开内容与样式；并列泡用上方 A / B 换侧。',
  tpl: '正文由运行时数据决定（余额、峰谷状态等），模板里的 {balance_ds} / {status} / {countdown} 会被自动替换；留空用默认正文。',
  bg: '底色跑马灯优先于纯色底色：两者都设时只跑马灯生效。',
  img: '还没导入气泡图：去「资源」页导入后才能指定用哪张；选「随机」每次点开换一张。',
  randimg: '从「资源」页下载的共享角色里随机抽一张。留空 = 每次整池随机；想限范围就一行填一个下标（1 = 池里第 1 张）。池里无图时不显示。',
}
</script>

<template>
  <!-- 居中弹层（.whale-overlay 遮罩 + 两张并排卡）：见文件头「为什么弹层」。
       左卡 .bmp-left 常驻真实气泡预览、右卡 .bmp 是编辑区 —— 两块是兄弟，编辑区不必再套右栏；
       滚动条只开在 .bmp 上（左卡内容不高，不需要滚），所以编辑长列表时预览不跟着卷走，
       改一个颜色当场就能看见效果，这正是把上游「真实泡泡预览」补回来的意义 -->
  <div class="whale-overlay bmp-overlay" @click.self="emit('close')">
    <!-- 预览单独成卡，与右边编辑卡平级并排 —— 两块是兄弟，编辑区就不必再套一层右栏容器；
         左卡常驻预览（改一个色号当场看见），右卡长到 88vh 自滚，滚列表时预览不跟着卷走 -->
    <div class="bmp-left">
      <div class="bmp-pv-head">
        <span>泡泡内容预览</span>
        <button class="bmp-ask" type="button" :class="{ 'bmp-ask-on': help === 'add' }"
                title="怎么摆行 / 加模块" @click="toggleHelp('add')">?</button>
      </div>
      <BubblePreview :lines="previewLines" :theme="theme" :scale="0.7"
                     :mod-text="previewModText" :mod-image-src="previewModImageSrc"
                     :mod-pick="previewModPick" :mod-style="previewModStyle" />
      <p v-if="help === 'add'" class="bmp-help">{{ HELP.add }}</p>
    </div>

    <div class="bmp">
      <div class="bmp-head">
        <span class="bmp-title">{{ title }} · 泡内容（{{ rowCount }} / {{ BUBBLE_ROW_MAX }} 行）</span>
        <button class="utils-btn utils-outline utils-xs" type="button" @click="emit('close')">关闭</button>
      </div>

      <!-- 并列泡才有第二侧：切换即换编辑对象（改动是实时回抛的，切侧不会丢） -->
      <div v-if="sideCount > 1" class="bmp-sides">
        <button v-for="si in sideCount" :key="si" class="bmp-chip"
                :class="{ 'bmp-chip-cur': curSide === si - 1 }" type="button"
                @click="emit('edit', si - 1)">{{ si === 1 ? 'A 泡' : 'B 泡' }}</button>
      </div>

      <!-- 行列表：每行都是拖拽落点容器（模块块 / 整行 都往这里落）。
           落点高亮口径见 dropStyle（并入 = 左右内阴影，另起一行 = 上下外阴影） -->
      <div v-for="(row, ri) in rows" :key="ri" class="bmp-row"
           :class="{ 'bmp-row-drop': dropRi === ri && !!dropZone }" :style="dropStyle(ri)"
           @dragover="onRowDragOver(ri, $event)"
           @dragleave="onRowDragLeave(ri, $event)"
           @drop="onRowDrop(ri, $event)">
        <div class="bmp-row-head">
          <!-- 整行拖拽手柄：⠿ 是行排序的唯一抓手（模块块只管自己那一格） -->
          <span class="bmp-grip" draggable="true" title="拖动整行排序"
                @dragstart="onRowDragStart(ri, $event)" @dragend="dragReset()">⠿</span>
          <span class="bmp-row-idx">第 {{ ri + 1 }} 行</span>
          <span class="bmp-row-ops">
            <button class="utils-btn utils-outline utils-xs" type="button" :disabled="ri === 0"
                    title="上移一行" @click="onMoveRow(ri, -1)">↑</button>
            <button class="utils-btn utils-outline utils-xs" type="button" :disabled="ri === rowCount - 1"
                    title="下移一行" @click="onMoveRow(ri, 1)">↓</button>
            <button class="utils-btn utils-danger utils-xs" type="button" title="删掉这一行"
                    @click="onRemoveRow(ri)">删行</button>
          </span>
        </div>

        <!-- 行内模块：每个模块一个可展开的小卡。拖拽抓手只给标题栏（.bmp-mod-head）——
             整卡 draggable 会让展开后的输入框跟着能被拖走，抢掉选中文本的手感 -->
        <div class="bmp-mods">
          <div v-for="(m, mi) in row" :key="mi" class="bmp-mod">
            <div class="bmp-mod-head" draggable="true" title="拖动这个模块（拖到另一行左右边缘 = 并入该行）"
                 @click="toggleMod(ri, mi)"
                 @dragstart="onModDragStart(ri, mi, $event)" @dragend="dragReset()">
              <span class="bmp-mod-type">{{ modLabel(m.type) }}</span>
              <span class="bmp-mod-sum">{{ modSummary(m) }}</span>
              <span class="bmp-mod-caret">{{ openKey === modKey(ri, mi) ? '▾' : '▸' }}</span>
            </div>

              <BubbleModEditor v-if="openKey === modKey(ri, mi)"
                               :m="m" :ri="ri" :mi="mi" :row-count="rowCount"
                               :help="help" :help-text="HELP"
                               :peak-style-label="peakStyleLabel" :plan-win-label="planWinLabel"
                               :rgb-options="rgbOptions" :font-options="fontOptions"
                               :patch-mod="patchMod" :text-patch="textPatch" :num-patch="numPatch"
                               :bool-patch="boolPatch" :content-patch="contentPatch"
                               :lines-text="linesText" :on-lines-input="onLinesInput"
                               :img-id-options="imgIdOptions" :img-id-current="imgIdCurrent" :on-img-id="onImgId"
                               :imgs-text="imgsText" :on-imgs-input="onImgsInput"
                               :toggle-help="toggleHelp"
                               :on-move-module-to="onMoveModuleTo" :on-save-to-lib="onSaveToLib"
                               :on-remove-module="onRemoveModule" />
          </div><!-- /.bmp-mod -->
        </div><!-- /.bmp-mods -->

        <span v-if="!row.length" class="bmp-row-empty">这一行空了</span>

        <!-- 给这一行加模块（放在行循环内，「本行加」才拿得到 ri） -->
        <div class="bmp-row-add">
          <span class="bmp-add-label">本行加：</span>
          <button v-for="q in BUBBLE_QUICK_MODS" :key="q.type" class="utils-btn utils-outline utils-xs"
                  type="button" :disabled="isImgMod(q.type)" @click="onAddToRow(ri, q.type)">{{ q.label }}</button>
        </div>
      </div><!-- /.bmp-row -->

      <!-- 行列表下方空白区：拖到这里的落点是「挪到末尾」（整行排序 / 模块独立成最后一行）。
           只在拖拽进行中才显形（平时不占版面），并给出「放到末尾」的落点提示 -->
      <div v-if="dragKind" class="bmp-end" :class="{ 'bmp-end-on': dropEnd }"
           @dragover="onEndDragOver($event)" @drop="onEndDrop($event)">放到末尾</div>

      <p v-if="emptyHint" class="bmp-empty">
        这个泡是空的，存下去会被丢掉，请至少加一个模块。
      </p>

      <!-- 新起一行加模块 -->
      <div class="bmp-add">
        <div class="bmp-add-head">
          <span class="bmp-add-label">新起一行加模块：</span>
          <button class="utils-btn utils-outline utils-xs" type="button"
                  :aria-expanded="libOpen" @click="libOpen = !libOpen">模块库（{{ lib.length }} / {{ BUBBLE_LIB_MAX }}）</button>
        </div>
        <div class="bmp-quick">
          <button v-for="q in BUBBLE_QUICK_MODS" :key="q.type" class="utils-btn utils-secondary utils-xs"
                  type="button" :disabled="isImgMod(q.type) && hasImg"
                  :title="isImgMod(q.type) && hasImg ? '一个泡里只能放一张图片' : ''"
                  @click="onAddModule(q.type)">{{ q.label }}</button>
          <button v-for="t in BUBBLE_MOD_TYPES" v-show="!BUBBLE_QUICK_MODS.some((q) => q.type === t.type)"
                  :key="t.type" class="utils-btn utils-outline utils-xs" type="button"
                  :title="t.hint" :disabled="isImgMod(t.type) && hasImg"
                  @click="onAddModule(t.type)">{{ t.label }}</button>
        </div>

        <!-- 模块库面板 -->
        <div v-if="libOpen" class="bmp-lib">
          <p v-if="!lib.length" class="bmp-note">模块库为空：展开任意模块，点「存入模块库」即可保存。</p>
          <div v-for="it in lib" :key="it.id" class="bmp-lib-item">
            <span class="bmp-lib-name">{{ it.name }}</span>
            <span class="bmp-lib-type">{{ modLabel(it.module?.type || '') }}</span>
            <button class="utils-btn utils-secondary utils-xs" type="button"
                    @click="onFromLib(it.id)">放进新行</button>
            <button class="utils-btn utils-danger utils-xs" type="button"
                    @click="onDelLib(it.id)">删</button>
          </div>
        </div>
      </div><!-- /.bmp-add -->

      <p v-if="flash.msg" class="bmp-msg" :class="flash.err ? 'err' : 'ok'">{{ flash.msg }}</p>
    </div><!-- /.bmp -->
  </div>
</template>

<style scoped>
/* 单泡模块面板：居中弹层里并排的两张卡（左预览 / 右编辑）。设计令牌来自 main.css 的 :root —— 
   var(--input-bg) / var(--fg) 这类主题变量是各 .page 定义的局部变量，故样式必须留在本组件 scoped，
   写进 main.css 会静默 fallback（见 main.css 的注释） */
.bmp-overlay {
  gap: 14px;
  align-items: stretch;
}
/* 左卡：常驻预览。内容高度固定（预览 + 一段问号说明），不参与滚动 */
.bmp-left {
  flex: 0 0 auto;
  align-self: center;
  padding: 10px 12px;
  border-radius: 12px;
  background: var(--input-bg);
  color: var(--fg);
}
.bmp-pv-head {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
  font-size: 12px;
  color: var(--fg-dim);
  font-weight: 600;
}
/* 右卡：编辑区。长到 88vh 后自己滚，滚列表时左边的预览不跟着卷走 */
.bmp {
  flex: 0 1 440px;
  max-height: 88vh;
  overflow-y: auto;
  overflow-x: hidden;
  scrollbar-gutter: stable;
  padding: 14px 16px;
  border-radius: 12px;
  background: var(--input-bg);
  color: var(--fg);
}
.bmp-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.bmp-title {
  font-size: 12px;
  color: var(--fg-dim);
  font-weight: 600;
}
/* A/B 侧切换：一排 chip，当前侧高亮（对齐上游 .dshwv-bubchip-btn / .dshwv-bubchip-cur） */
.bmp-sides {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 10px 0 0;
}
.bmp-chip {
  flex: 0 0 auto;
  padding: 4px 10px;
  font-size: 12px;
  color: var(--fg);
  background: rgba(83, 107, 169, 0.08);
  border: 1px dashed var(--line);
  border-radius: 6px;
  cursor: pointer;
  user-select: none;
}
.bmp-chip:hover {
  background: rgba(83, 107, 169, 0.18);
}
.bmp-chip-cur {
  outline: 2px solid var(--accent);
  outline-offset: -1px;
}
.bmp-ask {
  flex: 0 0 auto;
  width: 18px;
  height: 18px;
  padding: 0;
  border: 1px solid var(--accent);
  border-radius: 50%;
  background: none;
  color: var(--fg-dim);
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  cursor: pointer;
}
.bmp-ask-on {
  background: var(--accent-weak);
}
.bmp-help {
  margin: 6px 0;
  font-size: 11px;
  color: var(--fg-faint);
  line-height: 1.6;
}
.bmp-row {
  margin-top: 10px;
  padding: 8px 10px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
  /* 落点高亮是内联 boxShadow（见 dropStyle），过渡让它不硬闪 */
  transition: box-shadow 0.12s ease;
}
.bmp-row-drop {
  border-color: var(--accent);
}
/* 整行拖拽手柄：平时低调，悬停才显形，免得抢视线 */
.bmp-grip {
  flex: 0 0 auto;
  padding: 0 2px;
  font-size: 12px;
  line-height: 1;
  color: var(--fg-faint);
  cursor: grab;
  user-select: none;
}
.bmp-grip:hover {
  color: var(--accent);
}
.bmp-grip:active {
  cursor: grabbing;
}
.bmp-row-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.bmp-row-idx {
  font-size: 11px;
  color: var(--fg-dim);
}
.bmp-row-ops {
  display: flex;
  gap: 4px;
}
.bmp-mods {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: 6px;
}
.bmp-row-empty {
  font-size: 11px;
  color: var(--fg-faint);
}
.bmp-mod {
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--card-bg);
}
.bmp-mod-head {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 8px;
  cursor: pointer;
}
.bmp-mod-type {
  flex: 0 0 auto;
  font-size: 12px;
  color: var(--fg);
}
.bmp-mod-sum {
  flex: 1 1 auto;
  min-width: 0;
  font-size: 11px;
  color: var(--fg-faint);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.bmp-mod-caret {
  flex: 0 0 auto;
  font-size: 11px;
  color: var(--fg-faint);
}
.bmp-note {
  margin: 6px 0;
  font-size: 11px;
  color: var(--fg-faint);
  line-height: 1.6;
}
.bmp-row-add {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  margin-top: 8px;
}
.bmp-add-label {
  font-size: 11px;
  color: var(--fg-faint);
}
.bmp-add {
  margin-top: 10px;
}
.bmp-add-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.bmp-quick {
  display: flex;
  gap: 4px;
  flex-wrap: wrap;
  margin-top: 6px;
}
.bmp-lib {
  margin-top: 8px;
  padding: 8px;
  border: 1px solid var(--line);
  border-radius: 8px;
  background: var(--card-bg);
}
.bmp-lib-item {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
}
.bmp-lib-item + .bmp-lib-item {
  border-top: 1px dashed var(--line);
}
.bmp-lib-name {
  font-size: 12px;
  color: var(--fg);
}
.bmp-lib-type {
  font-size: 11px;
  color: var(--fg-faint);
  margin-right: auto;
}
.bmp-empty {
  margin: 10px 0 0;
  font-size: 12px;
  color: var(--warn);
}
/* 列表下方空白落点：只在拖拽进行中显形（v-if="dragKind"），提示「拖到这里 = 挪到末尾」 */
.bmp-end {
  margin-top: 8px;
  padding: 8px;
  border: 1px dashed var(--line);
  border-radius: 8px;
  text-align: center;
  font-size: 11px;
  color: var(--fg-faint);
}
.bmp-end-on {
  border-color: var(--accent);
  color: var(--accent);
  background: var(--accent-weak);
}
.bmp-msg {
  margin: 8px 0 0;
  font-size: 12px;
}
.bmp-msg.ok {
  color: var(--ok);
}
.bmp-msg.err {
  color: var(--err);
}
</style>

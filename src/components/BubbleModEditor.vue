<script lang="ts" setup>
// ============================================================================
// 「单泡模块面板」里展开的那个模块的内容 + 样式编辑区（原 .bmp-mod-body）。
// 从 BubbleModPanel.vue 抽出：这一块模板两百余行、样式一百余行，而它只编辑**一个模块**，
// 与行列表 / 拖拽 / 模块库都不共享状态。
//
// 划界：本组件只吃模块对象与父级的字段编辑函数，所有改动都经这些函数回抛父级
// （父级再 push 落盘）—— 自己不改 rows、不写存储。展开与否由父级 v-if 控制。
// ============================================================================
import {
  BUBBLE_IMG_SCALE_MAX, BUBBLE_PRESET_COLORS, BUBBLE_SESSION_LEN_MAX,
  BUBBLE_SIZE_MAX, BUBBLE_SIZE_MIN, BUBBLE_TEXT_MAX,
  isImgMod, modNeedsTpl,
} from '../composables/useBubble'

defineProps<{
  // 正在编辑的模块（行内第 mi 个）
  m: any
  ri: number
  mi: number
  // 行数（「挪到第 N 行」的下拉与「删除模块」的显示条件）
  rowCount: number
  // 当前展开的是哪个问号说明（'' = 都没展开），以及说明正文
  help: string
  helpText: Record<string, string>
  // 选项表（峰谷样式 / 计划窗口 / 跑马灯 / 字体）
  peakStyleLabel: Record<string, string>
  planWinLabel: Record<string, string>
  rgbOptions: string[]
  fontOptions: Array<{ v: string; label: string }>
  // 字段编辑（父级 useBubbleModuleFields）
  patchMod: (ri: number, mi: number, patch: Record<string, unknown>) => void
  textPatch: (ri: number, mi: number, key: string, ev: Event, trim?: boolean) => void
  numPatch: (ri: number, mi: number, key: string, ev: Event, min: number, max: number, def?: number) => void
  boolPatch: (ri: number, mi: number, key: string, ev: Event) => void
  contentPatch: (ri: number, mi: number, key: string, ev: Event, allowEmpty?: boolean) => void
  // 句池 / 图池
  linesText: (m: any) => string
  onLinesInput: (ri: number, mi: number, ev: Event) => void
  imgsText: (m: any) => string
  onImgsInput: (ri: number, mi: number, ev: Event) => void
  // 取图
  imgIdOptions: () => Array<{ v: string; label: string }>
  imgIdCurrent: (m: any) => string
  onImgId: (ri: number, mi: number, ev: Event) => void
  // 问号说明开合
  toggleHelp: (kind: string) => void
  // 模块级动作（父级 useBubbleRows / useBubbleLib）
  onMoveModuleTo: (ri: number, mi: number, ev: Event) => void
  onSaveToLib: (ri: number, mi: number) => void
  onRemoveModule: (ri: number, mi: number) => void
}>()
</script>

<template>
  <div class="bmp-mod-body">
    <!-- 内容区（按类型分支） -->
    <label v-if="m.type === 'text'" class="bmp-f">
      <span>文本</span>
      <input type="text" :value="m.text" :maxlength="BUBBLE_TEXT_MAX"
             @input="contentPatch(ri, mi, 'text', $event)" />
    </label>

    <label v-else-if="m.type === 'link'" class="bmp-f">
      <span>链接地址</span>
      <input type="text" :value="m.url" placeholder="https://…"
             @input="contentPatch(ri, mi, 'url', $event)" />
    </label>
    <label v-if="m.type === 'link'" class="bmp-f">
      <span>显示文字</span>
      <input type="text" :value="m.text" placeholder="留空则显示链接本身"
             @input="contentPatch(ri, mi, 'text', $event, true)" />
    </label>

    <label v-else-if="m.type === 'random'" class="bmp-f bmp-f-col">
      <span>随机句池（一行一句，共 {{ Array.isArray(m.lines) ? m.lines.length : 0 }} 句）</span>
      <textarea rows="5" :value="linesText(m)" @change="onLinesInput(ri, mi, $event)"></textarea>
    </label>

    <label v-else-if="m.type === 'image'" class="bmp-f">
      <span>用哪张图</span>
      <select :value="imgIdCurrent(m)" @change="onImgId(ri, mi, $event)">
        <option v-for="o in imgIdOptions()" :key="o.v" :value="o.v">{{ o.label }}</option>
      </select>
      <span class="bmp-ask" :class="{ 'bmp-ask-on': help === 'img' }"
            title="说明" @click.stop.prevent="toggleHelp('img')">?</span>
    </label>
    <p v-if="help === 'img'" class="bmp-help">{{ helpText.img }}</p>

    <label v-else-if="m.type === 'randimg'" class="bmp-f bmp-f-col">
      <span>随机图池（留空 = 整池随机；一行一个下标，1 = 池里第 1 张{{ Array.isArray(m.imgs) && m.imgs.length ? `，已限定 ${m.imgs.length} 张` : '' }}）
        <span class="bmp-ask" :class="{ 'bmp-ask-on': help === 'randimg' }"
              title="说明" @click.stop.prevent="toggleHelp('randimg')">?</span>
      </span>
      <textarea rows="4" :value="imgsText(m)" @change="onImgsInput(ri, mi, $event)"></textarea>
    </label>
    <p v-if="help === 'randimg'" class="bmp-help">{{ helpText.randimg }}</p>

    <template v-else-if="m.type === 'peak'">
      <label class="bmp-f">
        <span>显示样式</span>
        <select :value="m.peakStyle || 'text'"
                @change="patchMod(ri, mi, { peakStyle: ($event.target as HTMLSelectElement).value })">
          <option v-for="(lb, k) in peakStyleLabel" :key="k" :value="k">{{ lb }}</option>
        </select>
      </label>
    </template>

    <template v-else-if="m.type === 'session'">
      <label class="bmp-f">
        <span>保留字数</span>
        <input type="number" min="0" :max="BUBBLE_SESSION_LEN_MAX" :value="m.len"
               @change="numPatch(ri, mi, 'len', $event, 0, BUBBLE_SESSION_LEN_MAX, 0)" />
      </label>
    </template>

    <template v-else-if="m.type === 'plan'">
      <label class="bmp-f">
        <span>时间窗口</span>
        <select :value="m.planWin || 'all'"
                @change="patchMod(ri, mi, { planWin: ($event.target as HTMLSelectElement).value })">
          <option v-for="(lb, k) in planWinLabel" :key="k" :value="k">{{ lb }}</option>
        </select>
      </label>
    </template>

    <!-- 模板（内容锁定型 / 峰谷 / 对话名才给）：占位符口径收进问号，不再平铺一行小字 -->
    <label v-if="modNeedsTpl(m.type)" class="bmp-f">
      <span>模板</span>
      <input type="text" :value="m.tpl" placeholder="可用 {balance_ds} / {expense_ds} / {status} / {countdown}"
             @input="textPatch(ri, mi, 'tpl', $event, true)" />
      <span class="bmp-ask" :class="{ 'bmp-ask-on': help === 'tpl' }"
            title="说明" @click.stop.prevent="toggleHelp('tpl')">?</span>
    </label>
    <p v-if="modNeedsTpl(m.type) && help === 'tpl'" class="bmp-help">{{ helpText.tpl }}</p>

    <!-- 公共样式 -->
    <div class="bmp-sub">样式</div>
    <div class="bmp-grid">
      <label class="bmp-f bmp-f-sm">
        <span>字号</span>
        <input type="number" :min="BUBBLE_SIZE_MIN" :max="BUBBLE_SIZE_MAX" :value="m.size"
               @change="numPatch(ri, mi, 'size', $event, BUBBLE_SIZE_MIN, BUBBLE_SIZE_MAX)" />
      </label>
      <label v-if="m.type !== 'peak'" class="bmp-f bmp-f-sm">
        <span>文字颜色</span>
        <span class="bmp-color">
          <input type="color" :value="m.color || '#3b4d8f'"
                 @input="textPatch(ri, mi, 'color', $event)" />
          <input type="text" class="bmp-color-hex" :value="m.color" placeholder="默认"
                 @input="textPatch(ri, mi, 'color', $event)" />
        </span>
      </label>
    </div>
    <!-- 预设色：一排 chip，与并列泡的 A/B 切换同款外观（对齐上游 .dshwv-palchip） -->
    <div v-if="m.type !== 'peak'" class="bmp-palette">
      <button v-for="c in BUBBLE_PRESET_COLORS" :key="c" class="bmp-chip bmp-chip-color"
              type="button" :style="{ background: c }" :title="c"
              @click="patchMod(ri, mi, { color: c })"></button>
      <button class="bmp-chip" type="button" title="用默认色"
              @click="patchMod(ri, mi, { color: undefined })">无</button>
    </div>

    <div class="bmp-grid">
      <label class="bmp-f bmp-f-sm">
        <span>跑马灯</span>
        <select :value="m.rgb || ''"
                @change="patchMod(ri, mi, { rgb: ($event.target as HTMLSelectElement).value || undefined })">
          <option v-for="s in rgbOptions" :key="s" :value="s">{{ s || '无' }}</option>
        </select>
      </label>
      <label class="bmp-f bmp-f-sm">
        <span>字体</span>
        <select :value="m.fontFamily || ''"
                @change="patchMod(ri, mi, { fontFamily: ($event.target as HTMLSelectElement).value || undefined })">
          <option v-for="f in fontOptions" :key="f.v" :value="f.v">{{ f.label }}</option>
        </select>
      </label>
    </div>

    <!-- 模块底色 / 底色跑马灯（渲染侧 needBg：bg 与 bgRgb 二选一，都空则不画底）。
         峰谷模块有自己那套 peakBg / offBg（在下面「峰谷配色」里），这里不重复给 -->
    <div v-if="m.type !== 'peak'" class="bmp-grid">
      <label class="bmp-f bmp-f-sm">
        <span>底色</span>
        <span class="bmp-color">
          <input type="color" :value="m.bg || '#1f2937'"
                 @input="textPatch(ri, mi, 'bg', $event)" />
          <input type="text" class="bmp-color-hex" :value="m.bg" placeholder="无"
                 @input="textPatch(ri, mi, 'bg', $event)" />
        </span>
      </label>
      <label class="bmp-f bmp-f-sm">
        <span>底色跑马灯
          <span class="bmp-ask" :class="{ 'bmp-ask-on': help === 'bg' }"
                title="说明" @click.stop.prevent="toggleHelp('bg')">?</span>
        </span>
        <select :value="m.bgRgb || ''"
                @change="patchMod(ri, mi, { bgRgb: ($event.target as HTMLSelectElement).value || undefined })">
          <option v-for="s in rgbOptions" :key="s" :value="s">{{ s || '无' }}</option>
        </select>
      </label>
    </div>
    <p v-if="help === 'bg'" class="bmp-help">{{ helpText.bg }}</p>

    <div class="bmp-checks">
      <label><input type="checkbox" :checked="m.bold === true"
                    @change="boolPatch(ri, mi, 'bold', $event)" /> 加粗</label>
      <label><input type="checkbox" :checked="m.italic === true"
                    @change="boolPatch(ri, mi, 'italic', $event)" /> 斜体</label>
      <label><input type="checkbox" :checked="m.ul === true"
                    @change="boolPatch(ri, mi, 'ul', $event)" /> 下划线</label>
    </div>

    <!-- 图片缩放 -->
    <label v-if="isImgMod(m.type)" class="bmp-f bmp-f-sm">
      <span>图片缩放（{{ Number(m.imgScale ?? 1).toFixed(2) }}）</span>
      <input type="range" min="0.1" :max="BUBBLE_IMG_SCALE_MAX" step="0.05"
             :value="Number(m.imgScale ?? 1)"
             @input="patchMod(ri, mi, { imgScale: Math.round(Number(($event.target as HTMLInputElement).value) * 100) / 100 })" />
    </label>

    <!-- 峰谷两态配色：文字色 / 底色 / 各自的跑马灯（peak 态与 off 态各一套） -->
    <template v-if="m.type === 'peak'">
      <div class="bmp-grid">
        <label class="bmp-f bmp-f-sm">
          <span>峰色</span>
          <input type="color" :value="m.peakColor || '#b91c1c'"
                 @input="textPatch(ri, mi, 'peakColor', $event)" />
        </label>
        <label class="bmp-f bmp-f-sm">
          <span>谷色</span>
          <input type="color" :value="m.offColor || '#15803d'"
                 @input="textPatch(ri, mi, 'offColor', $event)" />
        </label>
      </div>
      <div class="bmp-grid">
        <label class="bmp-f bmp-f-sm">
          <span>峰跑马灯</span>
          <select :value="m.peakRgb || ''"
                  @change="patchMod(ri, mi, { peakRgb: ($event.target as HTMLSelectElement).value || undefined })">
            <option v-for="s in rgbOptions" :key="s" :value="s">{{ s || '无' }}</option>
          </select>
        </label>
        <label class="bmp-f bmp-f-sm">
          <span>谷跑马灯</span>
          <select :value="m.offRgb || ''"
                  @change="patchMod(ri, mi, { offRgb: ($event.target as HTMLSelectElement).value || undefined })">
            <option v-for="s in rgbOptions" :key="s" :value="s">{{ s || '无' }}</option>
          </select>
        </label>
      </div>
      <div class="bmp-grid">
        <label class="bmp-f bmp-f-sm">
          <span>峰底色</span>
          <span class="bmp-color">
            <input type="color" :value="m.peakBg || '#fee2e2'"
                   @input="textPatch(ri, mi, 'peakBg', $event)" />
            <input type="text" class="bmp-color-hex" :value="m.peakBg" placeholder="无"
                   @input="textPatch(ri, mi, 'peakBg', $event)" />
          </span>
        </label>
        <label class="bmp-f bmp-f-sm">
          <span>谷底色</span>
          <span class="bmp-color">
            <input type="color" :value="m.offBg || '#dcfce7'"
                   @input="textPatch(ri, mi, 'offBg', $event)" />
            <input type="text" class="bmp-color-hex" :value="m.offBg" placeholder="无"
                   @input="textPatch(ri, mi, 'offBg', $event)" />
          </span>
        </label>
      </div>
      <div class="bmp-grid">
        <label class="bmp-f bmp-f-sm">
          <span>峰底色跑马灯</span>
          <select :value="m.peakBgRgb || ''"
                  @change="patchMod(ri, mi, { peakBgRgb: ($event.target as HTMLSelectElement).value || undefined })">
            <option v-for="s in rgbOptions" :key="s" :value="s">{{ s || '无' }}</option>
          </select>
        </label>
        <label class="bmp-f bmp-f-sm">
          <span>谷底色跑马灯</span>
          <select :value="m.offBgRgb || ''"
                  @change="patchMod(ri, mi, { offBgRgb: ($event.target as HTMLSelectElement).value || undefined })">
            <option v-for="s in rgbOptions" :key="s" :value="s">{{ s || '无' }}</option>
          </select>
        </label>
      </div>
    </template>

    <!-- 本模块操作 -->
    <div class="bmp-mod-ops">
      <label v-if="rowCount > 1" class="bmp-move">
        挪到
        <select :value="ri" @change="onMoveModuleTo(ri, mi, $event)">
          <option v-for="ti in rowCount" :key="ti - 1" :value="ti - 1">第 {{ ti }} 行</option>
        </select>
      </label>
      <button class="utils-btn utils-outline utils-xs" type="button"
              title="把这个模块存进模块库，别的泡也能用" @click="onSaveToLib(ri, mi)">存入模块库</button>
      <button class="utils-btn utils-danger utils-xs" type="button"
              @click="onRemoveModule(ri, mi)">删除模块</button>
    </div>
  </div>
</template>

<style scoped>
/* 展开的模块体：与上一行标题之间用虚线分隔（原 .bmp-mod-body 随内容一起搬来） */
.bmp-mod-body {
  padding: 8px;
  border-top: 1px dashed var(--line);
}
.bmp-f {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 6px 0;
  font-size: 12px;
  color: var(--fg-dim);
}
.bmp-f > span:first-child {
  flex: 0 0 76px;
}
.bmp-f input[type='text'],
.bmp-f input[type='number'],
.bmp-f select,
.bmp-f textarea {
  flex: 1 1 auto;
  min-width: 0;
  padding: 3px 6px;
  font-size: 12px;
  color: var(--fg);
  background: var(--input-bg);
  border: 1px solid var(--line);
  border-radius: 6px;
}
.bmp-f textarea {
  font-family: inherit;
  resize: vertical;
}
.bmp-f-col {
  align-items: flex-start;
  flex-direction: column;
}
.bmp-f-col > span:first-child {
  flex: 0 0 auto;
}
.bmp-f-col textarea {
  width: 100%;
}
.bmp-sub {
  margin: 10px 0 2px;
  font-size: 11px;
  color: var(--fg-faint);
}
.bmp-grid {
  display: flex;
  gap: 10px;
  flex-wrap: wrap;
}
.bmp-f-sm > span:first-child {
  flex: 0 0 auto;
}
.bmp-color {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}
.bmp-color input[type='color'] {
  width: 28px;
  height: 22px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 4px;
  background: none;
}
.bmp-color-hex {
  width: 84px;
}
.bmp-palette {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px;
  margin: 6px 0;
}
.bmp-checks {
  display: flex;
  gap: 14px;
  margin: 6px 0;
  font-size: 12px;
  color: var(--fg-dim);
}
.bmp-checks label {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
.bmp-mod-ops {
  display: flex;
  align-items: center;
  gap: 8px;
  flex-wrap: wrap;
  margin-top: 8px;
}
.bmp-move {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--fg-faint);
}
.bmp-move select {
  padding: 2px 4px;
  font-size: 11px;
  color: var(--fg);
  background: var(--input-bg);
  border: 1px solid var(--line);
  border-radius: 6px;
}

/* ⚠️ 下面三组与 BubbleModPanel.vue 的同名规则逐字相同：它们同时被面板外层用到
   （A/B 切换的 .bmp-chip、预览卡头的 .bmp-ask），而 scoped 样式跨不了组件，
   两边各留一份是唯一办法（与 AssetsSkinsCard 的 .skin-* 副本同理）。改值必须两处同改。 */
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
.bmp-chip-color {
  width: 20px;
  height: 20px;
  padding: 0;
  border: 1px solid var(--line);
  border-radius: 4px;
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
</style>

<script lang="ts" setup>
// ============================================================================
// 「GitHub 加速」卡里的「获取方式（高级）」折叠区：来源勾选 + 行序优先级 + 自定义源。
// 从 AccelView.vue 抽出：模板八十余行、样式一百四十行，只读一份派生行清单
// （useGhAccelSources.ghAccelSrcRows），与卡内其它区不共享状态。
//
// 划界：展开态由父级持有（:open / @toggle）；勾选 / 排序 / 增删一律上抛，
// 由父级的 useGhAccelSources 落盘（本组件不直接改 cfg）。
// ============================================================================
interface SrcRow {
  kind: 'src' | 'source'
  code: string
  label: string
  desc: string
  on: boolean
  up: boolean
  down: boolean
  custom: boolean
  enabled: boolean
  depth: 0 | 1
}

defineProps<{
  open: boolean
  // 一维渲染行：DoH → 三个来源行（社区源表下辖自己的源表列表）→ 手填
  rows: SrcRow[]
  // 三个来源全关（此时没有可用候选，界面要明说无法开启）
  allOff: boolean
  // 自定义源输入框的草稿
  newSrc: string
  msg: string
  // 增删进行中：非空时按钮显示这段文案并禁用连点
  pending: string
  // 自定义源上限（宿主侧同值）
  max: number
  // 来源开关：key 是来源键（doh / community / manual）。父级那边是窄联合类型，
  // 这里按渲染行的通用字符串接（行数据本身来自父级派生，键一定是那三个之一）
  setSrc: (key: any, on: boolean) => void
  // 社区源表内的某个源是否参与（code 已去掉 'community:' 前缀）
  toggleSource: (code: string, on: boolean) => void
}>()

const emit = defineEmits<{
  (e: 'toggle'): void
  (e: 'update:new-src', value: string): void
  (e: 'add-source'): void
  (e: 'remove-source', code: string): void
  (e: 'move', index: number, dir: -1 | 1): void
}>()
</script>

<template>
  <div class="fold">
    <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="open" @click="emit('toggle')">
      {{ open ? '收起获取方式' : '获取方式（高级）' }}
    </button>
    <div v-if="open" class="guide">
      <p class="hint">
        勾选决定参与候选链的来源，<strong>行序即优先级</strong>（靠前的作首选，探测通过后写入 hosts 第一行，其余只作回退）。三者默认全开；<strong>全关则无法开启</strong>。
      </p>
      <ul class="gh-order">
        <li v-for="(r, i) in rows" :key="r.code" :class="{ 'gh-order-child': r.depth === 1 }">
          <span class="gh-order-label">
            <input
              v-if="r.kind === 'src'"
              type="checkbox"
              :checked="r.on"
              @change="setSrc(r.code, ($event.target as HTMLInputElement).checked)"
            />
            <!--
              源表行：内置源恒参与（不给勾选框，避免用户以为关了它还能靠别处兜底）；
              自定义源必须给勾选框 —— 「默认不参与」的语义全靠它，勾上才写进 sources
            -->
            <input
              v-else-if="r.custom"
              type="checkbox"
              :checked="r.enabled"
              @change="toggleSource(r.code.slice('community:'.length), ($event.target as HTMLInputElement).checked)"
            />
            <span class="gh-order-idx">{{ i + 1 }}</span>
            <span class="gh-order-name">
              <strong>{{ r.label }}</strong>
              <span class="hint">{{ r.kind === 'src' ? r.desc : (r.custom ? r.desc : '同一域名被多个源覆盖时，取排最前那个源给的 IP') }}</span>
            </span>
          </span>
          <span class="gh-move">
            <button
              v-if="r.custom"
              class="link-btn utils-btn utils-secondary"
              type="button"
              title="删除这个自定义源"
              :disabled="!!pending"
              @click="emit('remove-source', r.code.slice('community:'.length))"
            >删除</button>
            <button
              class="gh-move-btn"
              type="button"
              title="上移：提高优先级"
              aria-label="上移"
              :disabled="!r.up"
              @click="emit('move', i, -1)"
            >▲</button>
            <button
              class="gh-move-btn"
              type="button"
              title="下移：降低优先级"
              aria-label="下移"
              :disabled="!r.down"
              @click="emit('move', i, 1)"
            >▼</button>
          </span>
        </li>
      </ul>
      <p v-if="allOff" class="msg err">三个来源都已关闭，没有可用候选，无法开启加速。</p>
      <div class="gh-src-add">
        <input
          class="gh-src-input"
          :value="newSrc"
          placeholder="粘贴社区源表链接，如 https://example.com/hosts.txt"
          spellcheck="false"
          :disabled="!!pending"
          @input="emit('update:new-src', ($event.target as HTMLInputElement).value)"
          @keydown.enter="emit('add-source')"
        />
        <button
          class="secondary utils-btn utils-secondary"
          :class="{ 'btn-busy': pending }"
          :disabled="!newSrc.trim() || !!pending"
          @click="emit('add-source')"
        >{{ pending || '添加' }}</button>
      </div>
      <p class="hint">
        可添加自建 hosts 源表（上限 {{ max }} 个），需为 http(s) 链接；
        新加的源<strong>默认不参与</strong>，需在上方列表勾选。只采纳本插件关心的域名，其余忽略。
      </p>
      <p v-if="msg" class="hint">{{ msg }}</p>
    </div>
  </div>
</template>

<style scoped>
/* 说明容器：与全局 .guide 只差这两条 —— 源表说明里有长 URL，
   窄卡片里要能收缩并按需断长串（原先是 AccelView 的 .gh-accel .guide 覆写，值未改） */
.guide {
  min-width: 0;
  overflow-wrap: anywhere;
}
/* 获取方式（高级）一个列表同时管「勾选」与「优先级」：
   复选框 + 序号 + 名称说明 + 上移/下移。不做拖拽 —— 项数少，按钮更直接也更好点 */
.gh-order {
  list-style: none;
  margin: 6px 0 0;
  padding: 0;
}
.gh-order li {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-top: 6px;
}
/* 社区源表的属于「社区源表」这一来源，缩进 + 去掉圆底序号，避免与来源行平级混淆 */
.gh-order li.gh-order-child {
  padding-left: 22px;
}
.gh-order li.gh-order-child .gh-order-idx {
  background: none;
  /* 原先写 var(--fg2)，全项目没有 --fg2 定义且无 fallback → color 整条失效，
     实际是回退到继承色。子级序号想要「比父级更淡」，用语义最接近的 --fg-faint。 */
  color: var(--fg-faint);
}
/* 复选框 + 序号 + 名称整行布局，占满剩余宽度把上移/下移推到右侧。
   这里用 span 而不是 label：label 会把点击转发给内部的 input，而 input 的 change
   已经自己 emit 过一次配置，转发会造成「一次点击两次切换」—— 净效果是 checkbox 弹回原位，
   表现就是「点了没变化」。所以点击范围只留给 input 本体 */
.gh-order-label {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  gap: 8px;
  align-items: flex-start;
}
.gh-order-label input {
  margin-top: 3px;
  flex: none;
  cursor: pointer;
}
/* 源表行没有复选框，用同宽的占位保持序号与来源行对齐 */
.gh-order li.gh-order-child .gh-order-label::before {
  content: '';
  flex: none;
  width: 13px;
}
/* 序号固定宽度，名称才能左对齐成列；名称占满剩余宽度并把说明换行显示 */
.gh-order-idx {
  flex: none;
  width: 18px;
  height: 18px;
  margin-top: 1px;
  border-radius: 50%;
  /* 原先写 var(--bd)，全项目没有 --bd 定义且无 fallback → background 整条失效，
     序号圆底实际是透明的。想要「跟件底色」的淡底，用 --track。 */
  background: var(--track);
  color: var(--fg);
  font-size: 11px;
  line-height: 18px;
  text-align: center;
}
.gh-order-name {
  flex: 1 1 auto;
  min-width: 0;
}
.gh-order-name .hint {
  display: block;
  margin: 2px 0 0;
}
/* 上移 / 下移按钮组：一对紧凑的三角图标按钮。
   用图标而非「上移 / 下移」文字 —— 文字按钮宽度大，每行右侧会挤掉名称的可用宽度；
   默认半透明，鼠标移到该行才完全显形，静态时列表更干净 */
.gh-move {
  flex: none;
  display: flex;
  gap: 2px;
  opacity: 0.45;
  transition: opacity 0.15s ease;
}
.gh-order li:hover .gh-move,
.gh-move:focus-within {
  opacity: 1;
}
.gh-move-btn {
  width: 22px;
  height: 22px;
  padding: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--input-bg);
  color: var(--fg-dim);
  font-size: 9px;
  line-height: 1;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
}
.gh-move-btn:hover:not([disabled]) {
  color: var(--fg);
  border-color: var(--accent);
  background: var(--card-bg);
}
.gh-move-btn:active:not([disabled]) {
  transform: translateY(1px);
}
/* 到头的按钮置灰但仍占位，避免点击时按钮左右跳动 */
.gh-move-btn[disabled] {
  opacity: 0.3;
  cursor: default;
}
/* 自定义源输入行：输入框吃掉剩余宽度，按钮固定不压缩 */
.gh-src-add {
  display: flex;
  gap: 8px;
  align-items: center;
  margin-top: 10px;
}
.gh-src-input {
  flex: 1 1 auto;
  min-width: 0;
  padding: 6px 8px;
  border: 1px solid var(--line);
  border-radius: 6px;
  background: var(--input-bg);
  color: var(--fg);
  font-size: 12px;
}
.gh-src-input:focus {
  outline: none;
  border-color: var(--accent);
}
.gh-src-add button {
  flex: none;
}
</style>

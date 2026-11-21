<script lang="ts" setup>
// ============================================================================
// 「外观」卡里的「音效」折叠组：开关 / 音色 / 内置音色试听 / 音量 / 状态提示 / 下载源。
//
// 为什么单独成组件：它是「挂件外观」卡里最长的一段（六项设置 + 三档状态提示 + 一段说明），
// 自带折叠态、音量草稿与下载源开关三样局部状态，与卡内其余项（大小 / 形象 / 深浅色 / 气泡配色）
// 只共享 cfg 与消息槽。整段搬走把 LookView 的体积往下压，界面结构不变：它渲染在
// 「挂件外观」卡内部的 .fold 里，不是独立卡片，所以根节点不是 <section class="card">、
// 也没有 data-search 锚点。
//
// 划分口径：cfg 只读、改动一律 emit('patch')；试听交给父级的同一条音频通道
// （emit('preview-builtin-sound')）；素材状态（soundsMeta / soundUnused / soundLabel）
// 与「资源」页共用同一套，唯一来源在 App.vue，这里只收结果展示。
// ============================================================================
import { ref, watch } from 'vue'
import type { SoundMeta, SoundRole } from '../types/services'

const props = defineProps<{
  cfg: any
  // 六槽位音效元信息（父级 refreshSounds 填充，与「资源」页共用）
  soundsMeta: Record<SoundRole, SoundMeta[]>
  // 已导入音效但当前没在用（开关关 / 音色不是自定义）
  soundUnused: boolean
  // 槽位音效摘要文案（跨卡共享，父级唯一来源）
  soundLabel: (role: SoundRole) => string
  // 内置音色两组（按压 / 释放）的显示名与文件路径：路径那份与挂件页 SOUND_FILES 同值、
  // 由父级 BUILTIN_SOUND_FILES + check-shared 统一把关，这里只负责渲染与 emit 试听
  builtinSoundSets: Array<{ key: string; label: string; press: string; release: string }>
  // 折叠态归父级：卡内两个折叠组（气泡与文案 / 音效）的开关集中在一处，父级持有 lookFolds
  open: boolean
}>()

const emit = defineEmits<{
  (e: 'patch', p: Record<string, unknown>): void
  // 切换本组的展开态（父级写 lookFolds.sound）
  (e: 'toggle'): void
  // 试听内置音色（小黄鸭 / 音效 1 的按压 / 释放）：音频通道与消息槽都在父级（soundFlash），
  // 这里只把要播的 ./whale/*.mp3 路径递上去
  (e: 'preview-builtin-sound', url: string): void
}>()

// —— 音量：父级 cfg.vol 还供挂件预览，故这里持本地草稿 ——
// 显示值走草稿而不是 cfg，避免依赖父级回推的时序（拖滑块时 cfg 还没回填就会跳回旧值）
function clampVol(v: number) {
  const n = Number(v)
  return Math.round(Math.max(0, Math.min(1, Number.isFinite(n) ? n : 0.9)) * 100) / 100
}
const volDraft = ref(clampVol(props.cfg.vol))
watch(() => props.cfg.vol, (v) => { volDraft.value = clampVol(v) })
function onVolInput(e: Event) {
  volDraft.value = clampVol(Number((e.target as HTMLInputElement).value))
  emit('patch', { vol: volDraft.value })
}
</script>

<template>
  <div class="fold">
    <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="open" @click="emit('toggle')">{{ open ? '收起音效' : '音效（开关 · 音色 · 音量）' }}</button>
    <div v-if="open">
      <label class="field row check">
        <span class="label">音效开关</span>
        <input type="checkbox" :checked="cfg.soundOn" @change="emit('patch', { soundOn: ($event.target as HTMLInputElement).checked })" />
      </label>
      <label class="field row">
        <span class="label">音色</span>
        <select :value="cfg.soundSet" :disabled="!cfg.soundOn" @change="emit('patch', { soundSet: ($event.target as HTMLSelectElement).value })">
          <option value="duck">小黄鸭</option>
          <option value="fx1">音效 1</option>
          <option value="custom">自定义</option>
        </select>
      </label>
      <!-- 内置音色的试听：原先寄生在「资源」页的「内置资源与下载源」卡里（那张卡已拆掉），
           而音色是在本卡选的 —— 试听跟着选择走，用户不必为了听一耳朵跳去「资源」页。
           每组一对「按压 / 释放」；自定义音色的试听在「资源 → 导入的音效」里（那是用户自己的文件） -->
      <div class="builtin-sound-try" v-for="g in builtinSoundSets" :key="g.key">
        <span class="label">{{ g.label }}</span>
        <button class="export-btn utils-btn utils-outline" type="button" @click="emit('preview-builtin-sound', g.press)">试听按压</button>
        <button class="export-btn utils-btn utils-outline" type="button" @click="emit('preview-builtin-sound', g.release)">试听释放</button>
      </div>
      <label class="field row">
        <span class="label">音量</span>
        <input class="range" type="range" min="0" max="1" step="0.05" :value="volDraft"
               :disabled="!cfg.soundOn" @input="onVolInput" />
        <span class="num-text">{{ Math.round(volDraft * 100) }}%</span>
      </label>
      <p v-if="cfg.soundSet === 'custom' && !soundsMeta.press.length" class="hint">
        还没导入按压音，当前回退「小黄鸭」；去「资源」页加一个后「自定义」才可用。
      </p>
      <p v-else-if="soundUnused" class="hint">
        已导入但没在用：「音效开关」没开，或「音色」选的不是「自定义」。
      </p>
      <p v-else-if="soundsMeta.press.length" class="hint">
        自定义音色：按压音 {{ soundLabel('press') }}<template v-if="soundsMeta.release.length"> · 释放音 {{ soundLabel('release') }}</template><template v-else> · 释放音未导入（松开时静音）</template>。
      </p>
      <p class="hint">
        四类提醒音（低余额 / 预算 / 峰谷 / 穿透）留空时用内置提醒音，导入后换成你自己的，
        只在对应提醒真的弹出时响一次（系统通知不受影响）。各类提醒音的独立音量在「用量」页的「提醒与通知」里调。
      </p>
    </div>
  </div>
</template>

<style scoped>
/* 内置音色的试听行：左侧音色名、右侧一对试听按钮，与 .field.row 同骨架。
   每组一对（按压 / 释放）各占一行，音色名用 .label 左推，按钮靠右排齐 */
.builtin-sound-try {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-top: 8px;
}
.builtin-sound-try .label {
  margin-right: auto;
}
.range {
  flex: 1;
  accent-color: var(--accent);
}
/* 随机按钮：补 hover 提亮（尺寸与描边档配色来自 main.css 的 utils 基类） */
.export-btn {
  cursor: pointer;
}
.export-btn:hover:not(:disabled) {
  color: var(--fg);
  border-color: var(--accent);
}
</style>

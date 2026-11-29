<script lang="ts" setup>
import { ref, watch } from 'vue'
import { useFold } from '../composables/useFold'

// 「挂件菜单」整卡（从「挂件外观」卡拆出）：管挂件上那个菜单本身，不管挂件长什么样。
//
// 为什么独立成卡（2026-11-29）：
//   - 频次错配：菜单按钮是高频开关（原在外观卡折叠外的高频区），而「对话页」地址是设一次
//     不再动的低频配置，两者都被塞进了外观卡，把高频区越拉越长；
//   - 语义错配：这张卡管的是「菜单里那只按钮打开什么」，与形象 / 大小 / 深浅色无关；
//   - 体积：外观卡已 486 行（常规卡里第二长），这块以后还会长（参数、搜索行为都能再加）。
// 归拢后「菜单相关」第一次有了自己的位置（穿透仍在「挂件窗口」卡、快捷键仍在「使用帮助」卡，
// 那两处是窗口属性与全局绑定，不属于菜单本身）。
//
// 卡内分层与本项目其它卡同规矩：高频（菜单按钮）在折叠外，低频（对话页地址与参数）进卡内折叠。
const props = defineProps<{
  // 挂件配置整体传入：本卡只读写菜单相关字段，落盘统一走 emit('patch')
  cfg: any
}>()
const emit = defineEmits<{ (e: 'patch', p: Record<string, any>): void }>()

// 整卡折叠：菜单按钮是高频项，默认展开
const cardFold = useFold('menu', true)
// 「对话页」地址与参数：设一次不再动，默认收起（收起态靠折叠钮标题说明里面有什么）
const chatFold = useFold('menuChat', false)

// 「对话页」地址与预设问题：本地草稿 + watch 回填（不直接改 cfg prop，见项目规则）
const chatUrlDraft = ref(props.cfg.dsChatUrl || '')
const chatPromptDraft = ref(props.cfg.dsChatPrompt || '')
watch(() => props.cfg.dsChatUrl, (v) => { chatUrlDraft.value = v || '' })
watch(() => props.cfg.dsChatPrompt, (v) => { chatPromptDraft.value = v || '' })
// 参数模板：点一下把整条地址写进草稿并落库（用户可再手改）。
// ⚠️ 这些参数名（search / thinking / m / autosend）来自社区逆向与实测总结，**不是官方公开 API**，
// 网页版改版就可能失效 —— 所以只当「填给用户看的模板」，不在代码里把它们当契约常量消费，
// 也不设默认值（留空 = 内置裸地址，行为与加这功能前完全一致）。
const CHAT_TEMPLATES = [
  { label: '联网搜索', url: 'https://chat.deepseek.com/?search=1' },
  { label: '深度思考', url: 'https://chat.deepseek.com/?thinking=1' },
  { label: '搜索 + 思考', url: 'https://chat.deepseek.com/?search=1&thinking=1' },
  { label: '专家模型', url: 'https://chat.deepseek.com/?m=expert' },
  { label: '搜索 + 思考 + 自动发送', url: 'https://chat.deepseek.com/?search=1&thinking=1&autosend=1' }
]
function applyChatTemplate(url: string) {
  chatUrlDraft.value = url
  emit('patch', { dsChatUrl: url })
}
</script>

<template>
  <!-- [窗口] 挂件菜单：右上角菜单按钮 + 菜单里「对话页」那只按钮打开什么。
       与「挂件窗口」同属窗口行为域：那边管窗口本身怎么摆、怎么响应鼠标，这边管菜单的内容与入口 -->
  <section class="card" data-search="menu">
    <div class="card-head">
      <h2 class="card-toggle" @click="cardFold.open = !cardFold.open">
        <span class="caret">{{ cardFold.open ? '▾' : '▸' }}</span>挂件菜单
        <span v-if="!cardFold.open" class="card-sum">菜单按钮 · 对话页地址</span>
      </h2>
    </div>
    <template v-if="cardFold.open">
      <template v-if="!cfg.liteMode">
        <label class="field row check">
          <span class="label">挂件右上角菜单按钮 <em>（关掉后悬停不出现；右键点鲸鱼仍可唤出）</em></span>
          <input type="checkbox" :checked="cfg.menuBtn" @change="emit('patch', { menuBtn: ($event.target as HTMLInputElement).checked })" />
        </label>
        <p class="hint">菜单里可以：改这一轮的计时 / 勾待办看专注 / 切主显示模型 / 开关鼠标穿透与金额遮蔽 / 看最近计时；底部是「打开设置」「对话页」「隐藏挂件」。菜单按钮关掉后，右键点鲸鱼同样能打开。</p>

        <div class="fold">
          <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="chatFold.open" @click="chatFold.open = !chatFold.open">{{ chatFold.open ? '收起「对话页」地址与参数' : '「对话页」地址与参数（打开哪个页面 · 带什么参数 · 预填什么）' }}</button>
          <div v-if="chatFold.open">
            <!-- 菜单里「对话页」按钮打开的就是这条地址：可带参数，也可留空用内置裸地址。
                 ⚠️ 参数（q / autosend / search / thinking / m）来自社区逆向与实测，非官方 API，改版可能失效 -->
            <label class="field row">
              <span class="label">地址 <em>（留空＝chat.deepseek.com，可带参数）</em></span>
              <input v-model="chatUrlDraft" @change="emit('patch', { dsChatUrl: chatUrlDraft })" placeholder="https://chat.deepseek.com/" />
            </label>
            <div class="btn-row">
              <button v-for="t in CHAT_TEMPLATES" :key="t.label" class="secondary utils-btn utils-secondary" @click="applyChatTemplate(t.url)">{{ t.label }}</button>
            </div>
            <label class="field row">
              <span class="label">预设问题 <em>（非空时以 q 参数带过去；配合 autosend=1 可直达回答）</em></span>
              <input v-model="chatPromptDraft" @change="emit('patch', { dsChatPrompt: chatPromptDraft })" placeholder="留空＝不预填" />
            </label>
            <p class="hint">这些参数是社区逆向总结、非官方接口，网页版改版可能失效；失效就把地址清空，回到默认裸地址。<code>q=%s</code> 里的 <code>%s</code> 是浏览器地址栏占位符，本插件没有「地址栏输入」那一环，要预填文字请用上面的「预设问题」。<br />同一个地址也给「搜索选中文字」用：选中文字 → 超级面板「用 DeepSeek 搜索」，或在 uTools 搜索框粘贴文本时点它（详见「帮助 → 使用帮助」）。</p>
          </div>
        </div>
      </template>
      <p v-else class="hint">极简模式下菜单按钮已被关闭（右键鲸鱼仍能打开菜单，只剩余额与「打开设置 / 隐藏挂件」），「对话页」也不可用。关掉极简即可在这里调设置 —— 不会改你原来的开关。</p>
    </template>
  </section>
</template>

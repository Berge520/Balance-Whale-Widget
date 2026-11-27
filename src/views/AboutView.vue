<script lang="ts" setup>
import { reactive } from 'vue'
import type { WhaleServices } from '../types/services'
import { useFold } from '../composables/useFold'

// 「关于与更新」整卡：模板 + 反馈折叠 + 插件市场 / 项目主页跳转。
// 从设置页 App.vue 抽出。**更新检查的状态与 doCheckUpdate 保留在父级**——
// 父级 onMounted 里有一处「开关开启则启动时自动检查一次」，它不随卡片是否可见而跑
// （卡片是 v-if，只在「帮助」Tab 渲染），所以状态不能跟着搬进来，这里按 props 收、
// 用 emit('check-update') 触发，保证行为与抽出前一致。
const props = defineProps<{
  // 挂件配置整体传入：本卡只读 updateCheckOn，落盘统一走 emit('patch')
  cfg: any
  // 主窗 preload 注入的宿主 API：按依赖注入传入，避免子组件去读全局
  services: Partial<WhaleServices>
  // 更新检查与版本号状态由父级持有（见上），这里只负责显示
  appVersion: string
  updateChecking: boolean
  updateMsg: string
  hasUpdate: boolean
  // 结果行成功（绿）/ 失败（红）由本次检查结果决定
  updateOk: boolean
}>()
const emit = defineEmits<{
  (e: 'patch', p: Record<string, any>): void
  // 外链统一交回父级用 services.openExternal 打开（openDoc 为全页共享工具）
  (e: 'doc', url: string): void
  (e: 'check-update', force: boolean): void
}>()

// 卡级折叠：与提醒 / 隐私 / 备份三卡统一为「默认收起、可展开」。本卡正文含版本信息 / 更新按钮 /
// 结果行 / 反馈折叠，日常只在「查更新」时才展开，收起后只留标题与版本摘要
// 使用 useFold 持久化折叠状态到 localStorage，避免用户每次打开都要重新展开
const cardFold = useFold('about', false)
// 反馈入口是软性内容，与版本信息不同性质，收进折叠。默认折叠（展开态为 false）
const aboutFolds = reactive({ feedback: false })

function openHomepage() {
  props.services.openExternal?.('https://github.com/Berge520/Balance-Whale-Widget')
}
// 跳 uTools 插件应用市场并搜索本插件（走「管理中心 → 插件应用市场 → 搜一搜」那条路径）。
// 原理：utools.redirect(label) 在已装插件里查不到该指令名时，底座会提示「未找到功能…已为您跳转
// 插件市场搜索」并自动打开市场搜索页 —— 这是官方文档写明的降级行为，正好用来做「去市场搜索」。
// 坑：redirect 按前缀匹配指令名，本插件 cmds 含「小鲸鱼」「小鲸鱼余额」「余额挂件」等，
// 所以「小鲸鱼余额挂件」会被「小鲸鱼余额」吃掉、直接打开本插件。必须用不撞任何 cmd 前缀的词：
// 这里传「鲸鱼余额挂件」（以「鲸」开头），实测能稳定落到市场搜索分支并搜到本插件。
// 若底座版本过旧不支持（返回 false），兜底用系统浏览器打开市场搜索页。
const MARKET_SEARCH_KEYWORD = '鲸鱼余额挂件'
function marketSearch() {
  const ok = props.services.redirectToMarket?.(MARKET_SEARCH_KEYWORD)
  if (!ok) props.services.openExternal?.('https://www.u-tools.cn/plugins/?keyword=' + encodeURIComponent(MARKET_SEARCH_KEYWORD))
}
</script>

<template>
  <section class="card" data-search="about">
    <div class="card-head">
      <h2 class="card-toggle" @click="cardFold.open = !cardFold.open">
        <span class="caret">{{ cardFold.open ? '▾' : '▸' }}</span>关于与更新
        <span v-if="!cardFold.open" class="card-sum">v{{ appVersion }}</span>
      </h2>
    </div>
    <template v-if="cardFold.open">
    <label class="field row check">
      <span class="label">自动检查更新</span>
      <input type="checkbox" :checked="cfg.updateCheckOn" @change="emit('patch', { updateCheckOn: ($event.target as HTMLInputElement).checked })" />
    </label>
    <label class="field row">
      <span class="label">当前版本</span>
      <span class="ver">v{{ appVersion }}</span>
    </label>
    <div class="btn-row">
      <button class="secondary utils-btn utils-secondary" :disabled="updateChecking" @click="emit('check-update', true)">
        {{ updateChecking ? '检查中…' : '立即检查更新' }}
      </button>
      <button class="secondary utils-btn utils-secondary" @click="marketSearch">插件市场</button>
      <button class="secondary utils-btn utils-secondary" @click="openHomepage">项目主页</button>
    </div>
    <p v-if="updateMsg" class="msg" :class="[updateOk ? 'ok' : 'err', hasUpdate ? 'clickable' : '']"
       :title="hasUpdate ? '点击前往插件市场更新' : ''"
       @click="hasUpdate && marketSearch()">{{ updateMsg }}</p>
    <p class="hint">开启后每次呼出自动检查（12 小时内最多一次），有新版本发系统通知。检查会<strong>先直连</strong> <code>raw.githubusercontent.com</code> 取一次版本号，直连不通时再经 <code>ghfast.top</code> 代理（只读 <code>package.json</code>，不上传任何本机数据）。</p>

    <!-- 上游要求衍生版必须标注「个人衍生版」：既避免被误认成官方版，也说明售后归属。
         属一次性免责声明，压在版本信息与更新按钮之前会挡路，故下移并收进折叠 -->
    <p class="hint">本插件是<strong>个人衍生版</strong>，移植自 <a href="#" @click.prevent="emit('doc', 'https://github.com/MeteorNOX/DeepSeek-Balance-Whale-Widget')">MeteorNOX/DeepSeek-Balance-Whale-Widget</a>（MIT License）。<strong>非官方版本，与 DeepSeek、uTools 官方均无关联</strong>，无官方支持；问题走下方反馈。</p>

    <div class="fold">
      <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="aboutFolds.feedback" @click="aboutFolds.feedback = !aboutFolds.feedback">
        {{ aboutFolds.feedback ? '收起反馈与建议' : '反馈与建议' }}
      </button>
      <div v-show="aboutFolds.feedback" class="guide">
        <p class="hint">提新功能、报 bug 或吐槽，可去<a href="#" @click.prevent="emit('doc', 'https://www.u-tools.cn/plugins/detail/%E5%B0%8F%E9%B2%B8%E9%B1%BC%E4%BD%99%E9%A2%9D%E6%8C%82%E4%BB%B6/')">插件市场留言区</a>或 <a href="#" @click.prevent="emit('doc', 'https://github.com/Berge520/Balance-Whale-Widget/issues')">GitHub Issues</a>，每条都会看。</p>
      </div>
    </div>
    </template>
  </section>
</template>

<style scoped>
/* 设计令牌（--fg / --accent / --line / --ok / --err 等）全部来自 main.css 的 :root。
   通用控件样式（.card / .field / .label / .msg / .hint / .guide 等）已由 main.css
   统一提供（全局唯一来源），本组件只留自身特有的控件样式（如 .ver）。
   .btn-row 骨架与 utils 档位配色也已在 main.css，此处不再留副本。
   .guide 一并上提 main.css。
   通用复选框尺寸与配色亦已上提 main.css（全局唯一来源）。 */

.ver {
  font-size: 13px;
  color: var(--fg-dim);
  min-width: 0;
  word-break: break-all;
}

/* 有新版本时结果行可点，直接去插件市场更新 */
.msg.clickable {
  cursor: pointer;
  text-decoration: underline;
}
</style>
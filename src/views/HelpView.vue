<script lang="ts" setup>
import { computed, reactive } from 'vue'
import { msgCls, useFlash, type Flash } from '../composables/useFlash'
import { useFold } from '../composables/useFold'
import { useHotkey } from '../composables/useHotkey'
// 指令名唯一副本：全局快捷键绑的是 plugin.json 的 cmds 文本，构建期交叉校验
import { CMD_TOGGLE, CMD_PASSTHROUGH, CMD_SEARCH } from '../constants/commands'
import type { WhaleServices } from '../types/services'

// 整卡折叠：说明类内容低频，默认收起（收起态摘要提示里面有什么）
const cardFold = useFold('help', false)

// 「使用帮助」整卡：全局快捷键说明 / 新手引导重开入口 / 使用说明折叠 / 挂件故障排查
// （复制诊断日志、打开日志文件） / 挂件窗口创建错误详情。从设置页 App.vue 抽出。
// 仍留在父级、不能跟着搬的：
//   - widgetFlash：本卡的「复制指令名 / 新增快捷键」与「挂件窗口」卡共用同一消息槽，
//     状态由父级持有，这里用 emit 触发父级函数，保证抽出前后行为一致。
//   - onGuideReopen / 引导层：引导浮层渲染在父级模板末尾（依赖 guideFlash / showGuide 等），
//     本卡只负责给入口，emit('guide-reopen') 交父级执行。
//   - errDetail / errFlash / checkWidgetError：父级 onMounted 与 showWidget 里都会自动调
//     checkWidgetError(true)（不随本卡可见性而跑），故状态与函数留在父级，这里按 props 收、
//     用 emit 触发，避免来回改写两份状态。
const props = defineProps<{
  // 主窗 preload 注入的宿主 API：按依赖注入传入，避免子组件去读全局
  services: Partial<WhaleServices>
  // 挂件配置整体传入：本卡只读写设置页手感类字段（目前只有 tabScrollKeep）
  cfg: any
  // 宿主记录的最后一条挂件创建/加载错误（空串＝无错误），由父级 checkWidgetError 写入
  errDetail: string
  // 挂件错误查看的反馈槽（父级写入，本卡只显示）
  errFlash: Flash
}>()
const emit = defineEmits<{
  (e: 'patch', p: Record<string, any>): void
  (e: 'copy-cmd'): void
  (e: 'add-hotkey'): void
  (e: 'guide-reopen'): void
  (e: 'check-widget-error'): void
  (e: 'copy-widget-error'): void
}>()

// 统一的消息态（Flash）：定义收口在 composables/useFlash.ts，各卡不再各持一份。

// 当前实际绑定的全局快捷键（uTools 8.0 的 getCmdHotKey；旧版本回空串 → 显示「未绑定」）
const { hotkey } = useHotkey(props.services, CMD_TOGGLE)

// 使用说明 / 故障排查的折叠态（默认收起，点标题才展开）
const widgetFolds = reactive({ help: false, trouble: false, displayManager: false })
// 诊断日志：开启后同步落盘到插件本地数据目录 logs/whale-debug.log，插件进程被 uTools
// 结束也不丢。**正式安装版默认关闭**（v1.19.0 起，uTools 审核建议）：日志必然带绝对路径
// 与 dsh / pnpm 的命令输出，没有理由在所有用户机器上长期留存；需要报问题时在这里打开、
// 复现一次、再复制日志即可。开发版恒开
const diagReady = true
const diagFlash: Flash = useFlash()
const diagOn = computed(() => props.cfg?.debugLogOn === true)

// 复制诊断日志：uTools 结束插件进程会连带清空控制台，日志已同步落盘，可从文件取回
function copyDebugLog() {
  try {
    const r = props.services.getDebugLog?.()
    const text = (r && r.text) || ''
    if (!text) {
      diagFlash.err = true
      diagFlash.msg = diagOn.value
        ? '暂无可复制的日志：文件尚未产生，复现一次故障再试。'
        : '诊断日志未开启：先在下面打开「记录诊断日志」，复现一次故障再复制。'
      return
    }
    const ok = props.services.copyText?.(text)
    diagFlash.err = !ok
    diagFlash.msg = ok
      ? `已复制诊断日志末尾 ${text.split('\n').length} 行。文件：${(r && r.path) || ''}`
      : '复制失败，可点「打开日志文件」手动查看。'
  } catch (err: any) {
    diagFlash.err = true
    diagFlash.msg = '读取失败：' + String(err?.message || err)
  }
}
// 用系统默认程序打开日志文件，便于人工查看或另存
function openLogFile() {
  try {
    const r = props.services.openLogFile?.()
    diagFlash.err = !(r && r.ok)
    diagFlash.msg = r && r.ok
      ? '已用系统默认程序打开日志文件：' + (r.path || '')
      : '打开失败：' + ((r && r.path) ? r.path : '日志文件尚未产生（先开启诊断日志并复现一次故障）。')
  } catch (err: any) {
    diagFlash.err = true
    diagFlash.msg = '打开失败：' + String(err?.message || err)
  }
}
</script>

<template>
  <!-- [帮助] 使用帮助：使用说明 / 快捷键绑定 / 挂件故障排查。
       这些原先都堆在「挂件窗口」卡尾（一次性配置 + 排查 + 说明），日常要调的窗口项被埋在一堆说明下面。
       这里叫「挂件故障排查」以区别 dsh 卡里的「dsh 故障排查」—— 前者是插件自身日志，后者是 dsh 子进程日志 -->
  <section class="card" data-search="help">
    <div class="card-head">
      <h2 class="card-toggle" @click="cardFold.open = !cardFold.open">
        <span class="caret">{{ cardFold.open ? '▾' : '▸' }}</span>使用帮助
        <span v-if="!cardFold.open" class="card-sum">快捷键 · 使用说明 · 故障排查</span>
      </h2>
    </div>
    <template v-if="cardFold.open">
    <p class="hint">给「{{ CMD_TOGGLE }}」绑一个全局快捷键；「鼠标穿透」的绑法见「外观」组「挂件窗口」卡。</p>
    <div class="btn-row">
      <button class="secondary utils-btn utils-secondary" @click="emit('copy-cmd')">复制指令名</button>
      <button class="secondary utils-btn utils-secondary" @click="emit('add-hotkey')">新增快捷键</button>
    </div>
    <!-- 绑定状态：告诉用户「到底绑没绑、绑的是什么键」，省得自己去 uTools 设置里翻 -->
    <p class="hint">
      当前绑定：<strong>{{ hotkey || '未检测到' }}</strong>
      <span v-if="!hotkey">（点「新增快捷键」后按组合键）</span>
    </p>
    <!-- 设置页手感：切分组是否恢复上次的滚动位置。默认关 —— 老行为一律回顶，
         关着时不会有人觉得「怎么滚到奇怪的地方」 -->
    <label class="field row check">
      <span class="label">切分组时记住滚动位置</span>
      <input type="checkbox" :checked="cfg.tabScrollKeep === true"
             @change="emit('patch', { tabScrollKeep: ($event.target as HTMLInputElement).checked })" />
    </label>
    <p class="hint">
      {{ cfg.tabScrollKeep ? '切回该组时回到上次的位置；点当前分组仍回到顶部。' : '每次切分组都回到顶部。' }}
    </p>
    <!-- 新手引导入口：首次引导只弹一次（guideDone），之后从帮助 Tab 重开。
         与「使用说明」「故障排查」同为折叠块、同一视觉语言，不额外占版面 -->
    <div class="fold">
      <button class="link-btn utils-btn utils-secondary" @click="emit('guide-reopen')">新手引导（填 DeepSeek 凭据）</button>
    </div>
    <div class="fold">
      <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="widgetFolds.help" @click="widgetFolds.help = !widgetFolds.help">{{ widgetFolds.help ? '收起使用说明' : '使用说明' }}</button>
      <div v-if="widgetFolds.help" class="guide">
        <p class="guide-use"><strong>进入插件时：</strong>挂件出现会抢焦点，设置窗自动收起；改设置点挂件右上角菜单（或右键）→「打开设置」。</p>
        <p class="guide-use"><strong>挂件操作：</strong>可拖到四边吸附（吸附区见「挂件窗口」卡），鲸鱼始终朝屏幕内侧；点鲸鱼刷新余额，悬停点右上角菜单调设置。</p>
        <p class="guide-use"><strong>设置页导航：</strong>Ctrl+1~7 切分组、Ctrl+K 搜索、Alt+←/→ 切相邻分组；记住上次停留的分组（弹层打开时快捷键让位）。</p>
        <p class="guide-use"><strong>快捷键：</strong>Ctrl+, 打开 uTools 设置 → 全局功能 → 新增 → 指令填「{{ CMD_TOGGLE }}」→ 按组合键。鼠标穿透填「{{ CMD_PASSTHROUGH }}」。</p>
        <p class="guide-use"><strong>搜索选中文字：</strong>在任意应用选中文字 → 从 <strong>超级面板</strong> 点「用 DeepSeek 搜索」；或在 uTools 搜索框<strong>粘贴一段文本</strong>，候选里会出现同一条（点它即搜）。也可以先复制、再按「{{ CMD_SEARCH }}」绑的快捷键。<em>uTools 没有「读当前选中文字」的接口（只能写剪贴板），所以快捷键那条路必须先复制；漏了这步会收到一条提示。</em>地址与参数（联网搜索 / 深度思考 / 自动发送等）在「外观 → 挂件外观」卡的「对话页」地址里设。</p>
        <p class="guide-use"><strong>常驻：</strong>退出到后台挂件保留。分离设置窗用顶部 ⋮ 的「分离为独立窗口」，分离后最小化收起；点 X 或 Alt+F4 会结束插件、挂件同关，重开即可，配置不丢。</p>
      </div>
    </div>
    <!-- 自定义显示：如何恢复隐藏的卡片 -->
    <div class="fold">
      <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="widgetFolds.displayManager" @click="widgetFolds.displayManager = !widgetFolds.displayManager">{{ widgetFolds.displayManager ? '收起' : '如何恢复隐藏的卡片？' }}</button>
      <div v-if="widgetFolds.displayManager" class="guide">
        <p class="guide-use">隐藏了 Tab 或卡片时：点 Tab 栏右侧 <strong>⚙ 显示管理</strong> → 勾选要显示的项；「恢复默认」一键还原（同时清空置顶与自定义顺序）。</p>
        <p class="guide-use">DeepSeek 凭据、挂件窗口、挂件外观三张核心卡不可隐藏，所在 Tab 也不能整组隐藏。</p>
      </div>
    </div>
    <div v-if="diagReady" class="fold">
      <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="widgetFolds.trouble" @click="widgetFolds.trouble = !widgetFolds.trouble">{{ widgetFolds.trouble ? '收起挂件故障排查' : '挂件故障排查' }}</button>
      <div v-if="widgetFolds.trouble" class="guide">
        <!-- 标题与日志按钮都带「挂件」前缀：dsh 卡里另有一块「dsh 故障排查」讲 dsh 子进程日志，
             两块都叫「故障排查」时用户会把两处的日志当成同一份 -->
        <p class="guide-use">挂件消失或显示异常时，可复制诊断日志或用系统程序打开。<strong>只含挂件与插件日志</strong>；dsh 日志见「开发者 → dsh」卡。</p>
        <!-- 审核建议整改：正式版默认不落盘，必须让用户看到「现在开没开」「日志落在哪」 -->
        <label class="field row check">
          <span class="label">记录诊断日志
            <em>（默认关；开启后写入插件数据目录 logs/whale-debug.log，只保留最近 7 天 / 最多 1MB，
              家目录路径已折叠为 ~、常见凭据已打码）</em></span>
          <input type="checkbox" :checked="diagOn"
                 @change="emit('patch', { debugLogOn: ($event.target as HTMLInputElement).checked })" />
        </label>
        <div class="btn-row">
          <button class="secondary utils-btn utils-secondary" @click="copyDebugLog">复制挂件日志</button>
          <button class="secondary utils-btn utils-secondary" @click="openLogFile">打开挂件日志文件</button>
        </div>
        <p v-if="diagFlash.msg" class="msg" :class="msgCls(diagFlash)">{{ diagFlash.msg }}</p>
      </div>
    </div>
    <div v-if="errDetail" class="err-block">
      <p class="err-title">挂件窗口创建失败</p>
      <pre class="err-box">{{ errDetail }}</pre>
      <div class="btn-row">
        <button class="secondary utils-btn utils-secondary" @click="emit('copy-widget-error')">复制错误信息</button>
        <button class="secondary utils-btn utils-secondary" @click="emit('check-widget-error')">重新检查</button>
      </div>
    </div>
    <button v-else class="link-btn utils-btn utils-secondary" @click="emit('check-widget-error')">挂件异常？查看错误详情</button>
    <p v-if="errFlash.msg" class="msg" :class="msgCls(errFlash)">{{ errFlash.msg }}</p>
    </template>
  </section>
</template>

<style scoped>
/* 设计令牌（--fg / --accent / --line / --ok / --err 等）全部来自 main.css 的 :root。
   通用控件样式已由 main.css 统一提供（全局唯一来源），本组件只留自身特有的控件样式。
   .btn-row 骨架、.link-btn 与 utils 档位配色也已在 main.css，此处不再留副本。
   .guide / .guide-use / .guide > .link-btn:first-child 一并上提 main.css（全局唯一来源）。 */

.err-block {
  margin-top: 10px;
}
.err-title {
  margin: 0;
  color: var(--err);
  font-size: 12px;
}
.err-box {
  margin: 6px 0 0;
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--err);
  background: rgba(224, 67, 63, 0.08);
  color: var(--fg);
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  line-height: 1.5;
  white-space: pre-wrap;
  word-break: break-all;
  max-height: 160px;
  overflow: auto;
  user-select: text;
}

</style>

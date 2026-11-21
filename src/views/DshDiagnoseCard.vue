<script lang="ts" setup>
/*
 * 「开发者」Tab → dsh 只读诊断卡（P2 第二刀第一张，从 App.vue 原位搬出）。
 *
 * 为什么先搬这张：它是最小的 dsh 卡（约 84 行模板）、零跨卡状态 —— 用来验证
 * 「dsh 卡按 views/ 既有模式下沉」这条路是否走得通，再决定后面几张怎么分批。
 *
 * 为什么不连状态一起搬：诊断结果（diagnose*）由 composables/useDsh 的扁平返回表持有，
 * 而父级有两处非模板的调用点必须继续能拿到同一个 refresh 函数 —— 展开卡时
 * toggleDevCard 末尾的 diagnoseRefresh()，以及回到窗口时 refreshStaleDevCards 的过期重读。
 * 状态跟着搬会变成两份、两处各刷一份，反而更难核。故本组件只渲染，动作以 props 下传。
 */
import { ref } from 'vue'
import { msgCls, type Flash } from '../composables/useFlash'
import type { DshDiagnoseFinding, DshDiagnoseItem, DshDiagnoseResult } from '../types/services'

defineProps<{
  // 卡片显隐 / 置顶样式：cardOn / cardCls 是父级唯一来源（置顶靠 DOM 上的 card-pinned 类）
  cardOn: (tab: string, key: string) => boolean
  cardCls: (key: string) => Record<string, boolean>
  // 折叠态与「本会话是否已展开跑过」：父级 useFold 与过期判定共用这两份，不搬
  open: boolean
  loaded: boolean
  // 折叠切换：父级 toggleDevCard 里带「首次展开才跑诊断」的分支，故不在此直接改 open
  toggle: () => void
  diagnose: DshDiagnoseResult | null
  diagnoseBusy: boolean
  diagnoseFlash: Flash
  diagnoseSummary: string
  diagnoseRefresh: (force?: boolean) => void
  diagnoseCopy: () => void
  diagnoseEnvText: () => string
  diagnoseMark: (item: DshDiagnoseItem) => string
  diagnoseMarkCls: (item: DshDiagnoseItem) => string
  diagnoseLevelCls: (f: DshDiagnoseFinding) => string
  diagnoseShown: (item: DshDiagnoseItem) => DshDiagnoseFinding[]
  diagnoseRestCount: (item: DshDiagnoseItem) => number
}>()

// 说明折叠态是这张卡自己的展示状态，不参与任何跨卡判定，故随卡下沉 ——
// 它原先在 useDshDiagnose 里，卡下沉后已无第二个读者，那份 state 一并删掉（不留双份）
const helpOpen = ref(false)
</script>

<template>
  <!-- [dsh] dsh 只读诊断：五项本地检查，纯只读、不改任何配置、不联网 -->
  <section v-if="cardOn('dev', 'dshDiagnose')" class="card dsh-card" :class="cardCls('dshDiagnose')" data-search="dshDiagnose">
    <div class="card-head">
      <h2 class="card-toggle" @click="toggle()">
        <span class="caret">{{ open ? '▾' : '▸' }}</span>dsh 环境诊断
        <!-- 收起态摘要：只在「本会话已展开跑过」后才显示，否则不预读、直接提示点开 -->
        <span v-if="!open" class="card-sum">
          <template v-if="loaded">{{ diagnoseSummary }}</template>
          <template v-else>点击展开诊断</template>
        </span>
      </h2>
    </div>
    <template v-if="open">
    <p class="hint">
      逐项检查 dsh 起不来 / preset 挂不上的常见原因（重复模块、patch 条目与语法、<code>settings.yaml</code>、端口归属）。
      <strong>只读本地文件，不改配置、不联网</strong>。标记：<code>[✓]</code> 正常 ·
      <code>[!]</code> 有隐患或未查出 · <code>[✗]</code> 确有问题。
    </p>
    <div class="btn-row">
      <button class="utils-btn utils-primary" :disabled="diagnoseBusy" @click="diagnoseRefresh()">{{ diagnoseBusy ? '诊断中…' : '重新诊断' }}</button>
      <button class="secondary utils-btn utils-secondary" :disabled="diagnoseBusy" @click="diagnoseRefresh(true)">强制重跑</button>
      <!-- 判据是「有结果**且没有整轮失败**」：只判 diagnose 存在的话，整轮失败时也有值
           （results 为空、env 为 null），点了会复制出一份「0 项通过 · 0 项异常」的空报告 ——
           比不给按钮更误导。转储卡那边判的是 !r.ok，这里对齐 -->
      <button v-if="diagnose && !diagnose.error" class="secondary utils-btn utils-secondary" :disabled="diagnoseBusy" @click="diagnoseCopy()">复制诊断信息</button>
    </div>
    <p v-if="diagnoseFlash.msg" class="msg" :class="msgCls(diagnoseFlash)">{{ diagnoseFlash.msg }}</p>

    <!-- 整轮失败（环境信息都没读出来，env 为 null）：必须单独收尾。
         否则下面两道分支（未安装 / 已安装）都不命中 —— 前者要 env 为真且 installed 假，
         后者要 installed 真 —— 页面只剩一行 flash 红字与一张空卡，是最需要指引的时候反而没指引 -->
    <template v-if="diagnose && !diagnose.env">
      <p class="hint">
        本轮未读到 dsh 环境信息（<code>profile</code> / <code>node_modules</code> 读取失败、宿主异常等），
        五项检查均未运行。<strong>红字为具体原因</strong>，修复后点「强制重跑」。
      </p>
    </template>

    <!-- dsh 未安装：给明确文案，不报错、不列检查项（D11） -->
    <template v-else-if="diagnose && !diagnose.env?.installed">
      <p class="hint">未检测到已安装的 dsh，无需诊断。先在「dsh」卡片启动一次（会自动下载安装），再回来点「重新诊断」。</p>
    </template>

    <!-- 用 v-else-if 而非 v-if：三道分支各自收尾，否则会多出一个无主的 </template> -->
    <template v-else-if="diagnose && diagnose.env?.installed">
      <div v-for="item in diagnose.results" :key="item.id" class="diag-item">
        <p class="diag-head">
          <span class="diag-mark" :class="diagnoseMarkCls(item)">{{ diagnoseMark(item) }}</span>
          <strong>{{ item.title }}</strong>
          <span v-if="item.summary" class="diag-sum">{{ item.summary }}</span>
        </p>
        <!-- 明细截断到 5 行（D12）：超出部分由「复制诊断信息」兜底给出全量 -->
        <div v-if="item.findings.length" class="diag-detail">
          <p v-for="(f, i) in diagnoseShown(item)" :key="i" class="diag-line" :class="diagnoseLevelCls(f)">
            <span class="diag-line-text">{{ f.text }}</span>
            <span v-if="f.hint" class="diag-hint">→ {{ f.hint }}</span>
          </p>
          <p v-if="diagnoseRestCount(item)" class="diag-more">还有 {{ diagnoseRestCount(item) }} 项，点上方「复制诊断信息」看完整明细</p>
        </div>
      </div>

      <label class="field row">
        <span class="label">环境</span>
        <span class="ver">{{ diagnoseEnvText() }}</span>
      </label>

    </template>

    <!-- 说明放在三道分支之外：未安装 / 整轮失败时也能看到本卡在做什么 -->
    <div class="fold">
      <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="helpOpen" @click="helpOpen = !helpOpen">{{ helpOpen ? '收起说明' : '说明' }}</button>
      <div v-if="helpOpen" class="guide">
        <!-- 与「配置转储」「插件开关」两张卡分工：这张只回答「哪里坏了」，
             转储卡回答「这个条目是谁改的」，插件开关卡负责动手改。
             判据与改进办法在各自卡里只讲一遍，这里只留指引，避免三处说法随时间漂移。 -->
        <p class="guide-use"><strong>本卡只诊断，不动手：</strong>回答「哪里坏了」，不改任何文件。查条目被谁改的用「dsh 配置转储」，要禁用插件用「dsh 插件开关」。</p>
        <p class="guide-use"><strong>重复模块：</strong>profile 的 <code>node_modules</code> 里出现与全局 dsh 树<strong>同版本</strong>的 <code>@deepseek-ai/*</code>（按包名 + 版本号判定，不看路径），cordis 会认成两份包，报 <code>prompt section "deployment:persona" is already registered</code>，所有 preset 挂载失败。每次升级全局 dsh 都可能复现。</p>
        <p class="guide-use"><strong>patch 条目：</strong><code>cordis.patch.yml</code> 里 <code>- id: X</code> 必须存在于组装树，否则报 <code>patch: entry "X" not found</code>。报错<strong>不一定是拼错</strong>：该 id 常由某个 bundle 内部 insert 出来，bundle 没装（或条目改名 / 被上游移除）也会报。先到「dsh 配置转储」的用户层列表确认它是否还在，再决定改 id 还是删 patch；未读转储时本项显示 <code>[!]</code>「无法判定」。</p>
        <p class="guide-use"><strong>dsh 端口：</strong>被非 dsh 进程占用时 dsh 起不来；已有 dsh 在跑则不必再启。个别系统查不出进程归属时显示 <code>[!]</code> 并附原因，属「未查出」，不是「有问题」。</p>
        <p class="guide-use"><strong>只读与缓存：</strong>不修改任何东西，也不写 dsh 文件。结果缓存 60 秒，「重新诊断」复用缓存；要抹掉缓存重跑点「强制重跑」。</p>
      </div>
    </div>
    </template>
  </section>
</template>

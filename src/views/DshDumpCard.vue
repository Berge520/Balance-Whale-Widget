<script lang="ts" setup>
/*
 * 「开发者」Tab → dsh 配置转储卡（P2 第二刀第二张，从 App.vue 原位搬出）。
 *
 * 只搬模板、不搬状态：状态（dshDump*）由 composables/useDsh 的扁平返回表持有，
 * 父级 refreshStaleDevCards 的过期重读也要同一个 dshDumpRefresh —— 同诊断卡的理由。
 * 层卡片的配色 / 差异文案 / 条目名等派生函数一并按 props 下传，组件内不留第二份口径。
 */
import { ref } from 'vue'
import { msgCls, type Flash } from '../composables/useFlash'
import type { DshDumpResult } from '../types/services'

// 差异条目 / 层条目的结构在宿主 types 里是嵌套的匿名对象，这里按函数签名里实际用到的形状声明，
// 只约束被读的字段（不需要完整镜像宿主类型，props 传的是同一批对象）
type DiffEntry = { id: string; name: string; before: { disabled: boolean; hasConfig: boolean; configKeys: string[] }; after: { disabled: boolean; hasConfig: boolean; configKeys: string[] } }

defineProps<{
  cardOn: (tab: string, key: string) => boolean
  cardCls: (key: string) => Record<string, boolean>
  open: boolean
  loaded: boolean
  toggle: () => void
  dshDump: DshDumpResult | null
  dshDumpBusy: boolean
  dshDumpFlash: Flash
  dshDumpSummary: string
  dshDumpRefresh: (force?: boolean) => void
  dshDumpCopy: () => void
  layerCls: (l: { kind: string }) => string
  layerKindText: (l: { kind: string }) => string
  diffText: (kind: 'changed' | 'added' | 'removed') => string
  entryLabel: (e: { id: string; name: string }) => string
  changedNote: (e: DiffEntry) => string
  // 概览行「profile ...」在未读到结果时也要显示默认 profile 名，与宿主侧同一个常量
  profile: string
}>()

// 三块折叠态（分层 / 差异 / 说明）放在组件内：
// 它们没有任何父级读者，直接改父级 reactive 对象还会被 vue/no-mutating-props 拦下。
// 诊断卡的 helpOpen 也是这么处理的。默认值沿用原 useDshDump 的 dshDumpFolds（分层/差异默认展开）。
const helpOpen = ref(false)
const layersOpen = ref(true)
const diffOpen = ref(true)
</script>

<template>
  <!-- [dsh] dsh 配置转储：一次 CLI 读取，摊开 patch 分层与生效/默认树差异，纯只读、不改配置、不联网 -->
  <section v-if="cardOn('dev', 'dshDump')" class="card dsh-card" :class="cardCls('dshDump')" data-search="dshDump">
    <div class="card-head">
      <h2 class="card-toggle" @click="toggle()">
        <span class="caret">{{ open ? '▾' : '▸' }}</span>dsh 配置转储
        <span v-if="!open" class="card-sum">
          <template v-if="loaded">{{ dshDumpSummary }}</template>
          <template v-else>点击展开读取</template>
        </span>
      </h2>
    </div>
    <template v-if="open">
    <p class="hint">
      读出 dsh 实际组装用的配置树，分为<strong>分层</strong>（哪一层、改了几条）与<strong>生效树 vs 默认树差异</strong>，
      回答「条目是谁改的、默认长什么样」。一次 CLI 读取（<code>--dump-config</code> / <code>--dump-default-config</code>），
      <strong>只读、不改配置、不联网</strong>。
    </p>
    <div class="btn-row">
      <button class="utils-btn utils-primary" :disabled="dshDumpBusy" @click="dshDumpRefresh()">{{ dshDumpBusy ? '读取中…' : '重新读取' }}</button>
      <button class="secondary utils-btn utils-secondary" :disabled="dshDumpBusy" @click="dshDumpRefresh(true)">强制重跑</button>
      <button v-if="dshDump && dshDump.ok" class="secondary utils-btn utils-secondary" :disabled="dshDumpBusy" @click="dshDumpCopy">复制转储信息</button>
    </div>
    <p v-if="dshDumpFlash.msg" class="msg" :class="msgCls(dshDumpFlash)">{{ dshDumpFlash.msg }}</p>

    <!-- dsh 未安装 / 读取失败：只给文案，不摊空列表。
         两种情况分开说 —— 没装要去「dsh」卡片装一次，失败才是重试 -->
    <template v-if="dshDump && !dshDump.ok && dshDump.notInstalled">
      <p class="hint">{{ dshDump.error || '未检测到可用的 dsh，先在「dsh」卡片里启动一次再回来读取。' }}</p>
    </template>

    <template v-else-if="dshDump && !dshDump.ok">
      <p class="hint">{{ dshDump.error || '读取失败，请稍后重试。' }}</p>
    </template>

    <template v-else-if="dshDump && dshDump.ok">
      <label class="field row">
        <span class="label">概览</span>
        <span class="ver">profile {{ dshDump.profile || profile }} · {{ dshDump.entries?.length || 0 }} 条目 · {{ dshDump.sections || 0 }} 分节{{ dshDump.unparsed ? ` · ${dshDump.unparsed} 行未识别` : '' }}</span>
      </label>

      <!-- D1：patch 分层。层数等于 dump 里的来源数，不固定为五，避免硬套模型失真 -->
      <div class="fold">
        <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="layersOpen" @click="layersOpen = !layersOpen">{{ layersOpen ? '收起分层' : '展开分层' }}（{{ dshDump.layers?.length || 0 }} 层）</button>
        <div v-if="layersOpen" class="layer-list">
          <div v-for="l in dshDump.layers" :key="l.order" class="layer-item" :class="layerCls(l)">
            <p class="layer-head">
              <span class="layer-kind">{{ layerKindText(l) }}</span>
              <strong class="layer-name" :title="l.source || l.name">{{ l.name }}</strong>
              <span class="layer-count">{{ l.itemCount }} 条目 / {{ l.sectionCount }} 分节{{ l.repeat ? ' · 分节有重复列举' : '' }}</span>
            </p>
            <!-- 层里到底有哪些条目：ID 本身就短，直接列出来比只给个数字有用得多 -->
            <p class="layer-items" :title="l.items.join('\n')">
              <span v-for="id in l.preview" :key="id" class="layer-id">{{ id }}</span>
              <span v-if="l.items.length > l.preview.length" class="layer-more">…还有 {{ l.items.length - l.preview.length }} 个</span>
            </p>
          </div>
        </div>
      </div>

      <!-- D2：生效树 vs 默认树差异。默认树读失败时降级为只展示分层，不整卡失败 -->
      <div class="fold">
        <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="diffOpen" @click="diffOpen = !diffOpen">{{ diffOpen ? '收起差异' : '展开差异' }}</button>
        <div v-if="diffOpen">
          <p v-if="dshDump.diffError" class="hint">默认树读取失败，未能比对：{{ dshDump.diffError }}</p>
          <p v-else-if="dshDump.diff && !dshDump.diff.changedTotal && !dshDump.diff.addedTotal && !dshDump.diff.removedTotal" class="hint">生效树与默认树一致，无额外改动。</p>
          <template v-else-if="dshDump.diff">
            <p class="hint">改动 {{ dshDump.diff.changedTotal }} · 新增 {{ dshDump.diff.addedTotal }} · 移除 {{ dshDump.diff.removedTotal }}<template v-if="dshDump.diff.changed.length > 5">（下面列出前 5 条）</template></p>
            <p v-for="(e, i) in dshDump.diff.changed.slice(0, 5)" :key="'c' + i" class="diag-line diag-warn">
              <span class="diag-line-text">[{{ diffText('changed') }}] {{ entryLabel(e) }}</span>
              <span class="diag-hint">→ {{ changedNote(e) }}</span>
            </p>
            <template v-if="!dshDump.diff.changedTotal">
              <p class="hint">没有条目被用户层改过。</p>
            </template>
            <p v-for="(e, i) in dshDump.diff.added.slice(0, 5)" :key="'a' + i" class="diag-line diag-ok">
              <span class="diag-line-text">[{{ diffText('added') }}] {{ entryLabel(e) }}</span>
            </p>
            <p v-for="(e, i) in dshDump.diff.removed.slice(0, 5)" :key="'r' + i" class="diag-line diag-bad">
              <span class="diag-line-text">[{{ diffText('removed') }}] {{ entryLabel(e) }}</span>
            </p>
          </template>
        </div>
      </div>

      <div class="fold">
        <button class="link-btn utils-btn utils-secondary fold-toggle" :aria-expanded="helpOpen" @click="helpOpen = !helpOpen">{{ helpOpen ? '收起说明' : '说明' }}</button>
        <div v-if="helpOpen" class="guide">
          <!-- 与「环境诊断」卡的分工：这张解释「谁改的 / 默认长什么样」，
               诊断卡负责判「坏了没」。读一次转储同时给诊断卡提供 patch 判据，
               这点在两边都要说清，否则用户不知道「诊断说无法判定」时该去哪。 -->
          <p class="guide-use"><strong>本卡解释「为什么」，不诊断也不改配置：</strong>回答「条目是谁改的、默认长什么样」。判断配置是否损坏用「dsh 环境诊断」，改插件开关用「dsh 插件开关」。</p>
          <p class="guide-use"><strong>为诊断卡提供判据：</strong>dsh 解析 patch 时会打印 <code>patch: entry "X" not found</code>。诊断卡的「patch 条目指向不存在的 id」读这里的缓存判定，未读转储时显示「无法判定」。先读转储再跑诊断，结果最准。</p>
          <p class="guide-use"><strong>分层怎么来的：</strong>每个分节头写明配置来自哪个包、被谁 patch 过。包名来源为<strong>包内层</strong>（bundle 自带 patch），<code>cordis.patch.yml</code> 的绝对路径为<strong>用户层</strong>（你自己写的），无来源为<strong>基线</strong>。用户层按「是否绝对路径」判定，改过 <code>$DSH_HOME</code> 也能认出。</p>
          <p class="guide-use"><strong>差异怎么比：</strong>生效树（<code>--dump-config</code>）与默认树（<code>--dump-default-config</code>）按条目 id 对齐，比包名、是否禁用、config 的<strong>字段名</strong>。patch 整条替换，同 id 后出现的分节覆盖先出现的，这里按同规则合并。</p>
          <p class="guide-use"><strong>看不到 config 的值：</strong>config 可能带密钥，转储与「复制」都只留字段名、不留值。</p>
          <p class="guide-use"><strong><code>!!js</code> 表达式：</strong>形如 <code>disabled: !!js '...'</code> 的条目需 cordis 上下文求值，静态解析不到，一律标注「已禁用」，不代表真的禁用。</p>
          <p class="guide-use"><strong>只读与缓存：</strong>只跑 <code>bin.js</code> 的 dump 子命令，不写 dsh 文件；子进程 8 秒超时，结果缓存 60 秒，「重新读取」复用缓存；要重跑点「强制重跑」。</p>
        </div>
      </div>
    </template>
    </template>
  </section>
</template>
